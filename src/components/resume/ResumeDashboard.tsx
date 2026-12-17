import { useCallback, useEffect, useRef, useState } from 'react';
import type { EnsureOffscreenAck } from '../../core/background/router';
import { sendExtensionMessage } from '../../core/messaging/transport';
import { createRequestId } from '../../core/messaging/validator';
import { validateResumeFileSelection } from '../../core/resume/file-validator';
import type {
  CandidateProfileBundle,
  CandidateProfileFields,
  ResumeParsePayload,
  SkillEvidenceEntry,
} from '../../core/types/resume';
import {
  deleteSavedProfileBundle,
  deleteStagedResume,
  loadSavedProfileBundle,
  saveParsedProfileBundle,
  stageUploadedResume,
  updateSavedProfileBundle,
} from '../../storage/resume-repository';
import { ProfileEditorSection } from './ProfileEditorSection';
import { ResumeUploadZone } from './ResumeUploadZone';
import { SkillEvidenceLedgerView } from './SkillEvidenceLedgerView';

interface DraftState {
  mode: 'draft' | 'saved';
  fileName: string;
  fileType: 'pdf' | 'docx';
  pageCount: number;
  extractedCharCount: number;
  isLikelyScanned: boolean;
  warnings: string[];
  fields: CandidateProfileFields;
  skillEvidence: SkillEvidenceEntry[];
  pendingPayload?: ResumeParsePayload;
  savedAt?: string;
}

function bundleToState(bundle: CandidateProfileBundle): DraftState {
  return {
    mode: 'saved',
    fileName: bundle.document.fileName,
    fileType: bundle.document.fileType,
    pageCount: bundle.document.pageCount,
    extractedCharCount: bundle.document.extractedCharCount,
    isLikelyScanned: bundle.document.isLikelyScanned,
    warnings: bundle.extraction.warnings,
    fields: bundle.profile.fields,
    skillEvidence: bundle.skillEvidence,
    savedAt: bundle.profile.updatedAt,
  };
}

export function ResumeDashboard() {
  const [isBusy, setIsBusy] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [state, setState] = useState<DraftState | null>(null);

  const activeRequestIdRef = useRef<string | null>(null);

  const loadExistingProfile = useCallback(async () => {
    try {
      const existing = await loadSavedProfileBundle();
      if (existing) {
        setState(bundleToState(existing));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Could not load stored profile: ${msg}`);
    }
  }, []);

  useEffect(() => {
    void loadExistingProfile();
  }, [loadExistingProfile]);

  const handleFileSelected = async (file: File) => {
    setErrorMessage(null);
    setSaveFeedback(null);

    const validation = validateResumeFileSelection(file);
    if (!validation.ok) {
      setErrorMessage(validation.errorMessage);
      return;
    }

    const requestId = createRequestId();
    activeRequestIdRef.current = requestId;
    setIsBusy(true);
    setProgressText(`Validating and staging "${validation.meta.fileName}" locally...`);

    let stagingId: string | null = null;

    try {
      const buffer = await file.arrayBuffer();
      if (activeRequestIdRef.current !== requestId) return;

      stagingId = await stageUploadedResume({
        ...validation.meta,
        buffer,
      });

      setProgressText('Ensuring Offscreen Document parser is ready...');
      const ensureRes = await sendExtensionMessage<EnsureOffscreenAck>(
        {
          type: 'ENSURE_OFFSCREEN',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
        },
        { timeoutMs: 5000, targetContext: 'background' },
      );

      if (activeRequestIdRef.current !== requestId) return;

      if (!ensureRes.ok) {
        throw new Error(`[${ensureRes.error.code}] ${ensureRes.error.message}`);
      }

      setProgressText(
        `Parsing ${validation.meta.fileType.toUpperCase()} locally in Offscreen Document...`,
      );

      const parseRes = await sendExtensionMessage<ResumeParsePayload>(
        {
          type: 'PARSE_RESUME',
          requestId,
          sentAt: new Date().toISOString(),
          stagingId,
          fileName: validation.meta.fileName,
          fileType: validation.meta.fileType,
          mimeType: validation.meta.mimeType,
          fileSizeBytes: validation.meta.fileSizeBytes,
        },
        { timeoutMs: 20000, targetContext: 'offscreen' },
      );

      if (activeRequestIdRef.current !== requestId) return;

      if (!parseRes.ok) {
        throw new Error(`[${parseRes.error.code}] ${parseRes.error.message}`);
      }

      const payload = parseRes.data;
      const now = new Date().toISOString();
      const draftEvidence: SkillEvidenceEntry[] = payload.skillEvidence.map((item) => ({
        ...item,
        profileId: 'draft',
        updatedAt: now,
      }));

      setState({
        mode: 'draft',
        fileName: payload.documentMeta.fileName,
        fileType: payload.documentMeta.fileType,
        pageCount: payload.documentMeta.pageCount,
        extractedCharCount: payload.documentMeta.extractedCharCount,
        isLikelyScanned: payload.documentMeta.isLikelyScanned,
        warnings: payload.warnings,
        fields: payload.fields,
        skillEvidence: draftEvidence,
        pendingPayload: payload,
      });

      setProgressText(
        payload.documentMeta.isLikelyScanned
          ? 'Parsing finished with scanned-PDF warning. Review details below before saving.'
          : 'Parsed locally. Review and edit fields below, then confirm to save.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setProgressText(null);
    } finally {
      if (stagingId) {
        await deleteStagedResume(stagingId).catch(() => {});
      }
      if (activeRequestIdRef.current === requestId) {
        activeRequestIdRef.current = null;
        setIsBusy(false);
      }
    }
  };

  const handleCancelOrReset = () => {
    activeRequestIdRef.current = null;
    setIsBusy(false);
    setProgressText(null);
    setErrorMessage(null);
    setSaveFeedback(null);
    void loadExistingProfile();
  };

  const handleConfirmSave = async () => {
    if (!state) return;
    setErrorMessage(null);
    setSaveFeedback(null);

    try {
      if (state.mode === 'draft' && state.pendingPayload) {
        const saved = await saveParsedProfileBundle({
          ...state.pendingPayload,
          fields: state.fields,
          skillEvidence: state.skillEvidence.map(({ profileId: _p, updatedAt: _u, ...rest }) => rest),
        });
        setState(bundleToState(saved));
        setProgressText(null);
        setSaveFeedback('Candidate profile and Skill Evidence Ledger saved locally in IndexedDB.');
      } else {
        const updated = await updateSavedProfileBundle({
          fields: state.fields,
          skillEvidence: state.skillEvidence,
        });
        setState(bundleToState(updated));
        setSaveFeedback('Profile changes saved locally in IndexedDB.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Failed to save profile: ${msg}`);
    }
  };

  const handleDeleteProfile = async () => {
    setErrorMessage(null);
    setSaveFeedback(null);
    setProgressText(null);

    try {
      await deleteSavedProfileBundle();
      setState(null);
      setSaveFeedback('Stored candidate profile and resume data deleted locally.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Failed to delete profile: ${msg}`);
    }
  };

  return (
    <div className="resume-dashboard">
      <ResumeUploadZone
        isBusy={isBusy}
        progressText={progressText}
        errorMessage={errorMessage}
        hasDraftOrSaved={state !== null}
        onFileSelected={(file) => void handleFileSelected(file)}
        onCancelOrReset={handleCancelOrReset}
      />

      {saveFeedback && (
        <div className="banner banner-ok" role="status">
          {saveFeedback}
        </div>
      )}

      {state && (
        <>
          <section className="resume-card" aria-label="Resume Review Summary">
            <div className="field-top-row">
              <div>
                <h2 className="section-title">
                  {state.mode === 'draft' ? 'Review Extracted Profile (Unsaved Draft)' : 'Saved Candidate Profile'}
                </h2>
                <p className="section-subtitle">
                  {state.fileName} ({state.fileType.toUpperCase()}) · {state.pageCount} page(s) ·{' '}
                  {state.extractedCharCount} chars
                  {state.savedAt ? ` · Saved ${new Date(state.savedAt).toLocaleTimeString()}` : ''}
                </p>
              </div>
              <span className={`pill ${state.mode === 'draft' ? 'pill-unknown' : 'pill-found'}`}>
                {state.mode === 'draft' ? 'Needs Confirmation' : 'Saved Locally'}
              </span>
            </div>

            {state.warnings.map((warn, i) => (
              <div key={i} className="banner banner-warn" role="alert">
                {warn}
              </div>
            ))}

            <div className="review-actions-row">
              <button
                type="button"
                className="primary-button"
                onClick={() => void handleConfirmSave()}
              >
                {state.mode === 'draft' ? 'Confirm & Save Profile' : 'Save Changes'}
              </button>
              <button
                type="button"
                className="danger-button"
                onClick={() => void handleDeleteProfile()}
              >
                Delete Profile
              </button>
            </div>
          </section>

          <ProfileEditorSection
            fields={state.fields}
            onChange={(nextFields) => setState({ ...state, fields: nextFields })}
          />

          <SkillEvidenceLedgerView
            entries={state.skillEvidence}
            onChange={(nextEntries) => setState({ ...state, skillEvidence: nextEntries })}
          />
        </>
      )}
    </div>
  );
}
