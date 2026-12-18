import {
  APPLICATION_STATUS_LABELS,
  type EvaluatedJobItem,
} from '../../core/results/types';

import { sanitizeExternalHttpUrl } from '../../core/utils/url-safety';

function matchMechanismBadge(expl: NonNullable<EvaluatedJobItem['evaluation']>['technicalMatch']['requirementExplanations'][number]): string {
  switch (expl.matchMechanism) {
    case 'exact':
      return 'Exact Match';
    case 'alias':
      return 'Taxonomy Alias';
    case 'parent_inference':
      return expl.viaChildSkill
        ? `Parent Inference (via ${expl.viaChildSkill})`
        : 'Parent Inference';
    case 'unverified':
      return 'Unverified Claim';
    case 'missing':
      return 'Missing Skill';
    default:
      return expl.matched ? 'Matched' : 'Missing';
  }
}

interface JobDetailViewProps {
  item: EvaluatedJobItem;
  isCompared: boolean;
  onBack: () => void;
  onRecalculate?: () => void;
  onToggleSave: (item: EvaluatedJobItem) => void;
  onStartTracking: (item: EvaluatedJobItem) => void;
  onToggleCompare: (jobId: string) => void;
}

export function JobDetailView({
  item,
  isCompared,
  onBack,
  onRecalculate,
  onToggleSave,
  onStartTracking,
  onToggleCompare,
}: JobDetailViewProps) {
  const {
    job,
    extractedDetails,
    evaluation,
    preferenceAlignment,
    isStale,
    staleReason,
    savedRecord,
    applicationRecord,
    relevantProjects,
  } = item;
  const safeUrl = sanitizeExternalHttpUrl(job.originalUrl);

  const reqExplanations =
    evaluation?.technicalMatch.requirementExplanations.filter(
      (e) => e.classification === 'required',
    ) ?? [];
  const prefExplanations =
    evaluation?.technicalMatch.requirementExplanations.filter(
      (e) => e.classification === 'preferred',
    ) ?? [];

  const matchedReq = reqExplanations.filter((e) => e.matched);
  const missingReq = reqExplanations.filter((e) => !e.matched);
  const matchedPref = prefExplanations.filter((e) => e.matched);
  const missingPref = prefExplanations.filter((e) => !e.matched);

  const missingMetadataFields: string[] = [];
  if (!job.location) missingMetadataFields.push('Location');
  if (!job.country) missingMetadataFields.push('Country');
  if (job.employmentType === 'unknown') missingMetadataFields.push('Employment Type');
  if (job.workArrangement === 'unknown') missingMetadataFields.push('Work Arrangement');
  if (!item.experienceRequirementText) missingMetadataFields.push('Experience Requirement');
  if (!extractedDetails?.degreeRequirement.value) missingMetadataFields.push('Degree');
  if (!extractedDetails?.cgpaOrPercentageRequirement.value) missingMetadataFields.push('CGPA');
  if (!extractedDetails?.salary.value) missingMetadataFields.push('Salary');
  if (!extractedDetails?.applicationDeadline.value) missingMetadataFields.push('Deadline');

  return (
    <section className="resume-card" aria-label="Job Detail View" data-testid="job-detail-view">
      <div className="field-top-row">
        <div>
          <button type="button" className="mini-button" onClick={onBack}>
            ← Back
          </button>
          <h2 className="section-title">{job.title}</h2>
          <p className="section-subtitle">
            {job.companyName ?? 'Unknown company'} •{' '}
            {job.location ?? job.country ?? 'Location unknown'} ({job.workArrangement},{' '}
            {job.employmentType})
          </p>
        </div>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mini-button link-button"
          >
            {job.urlKind === 'listing_page_fallback'
              ? 'Open Listing Page ↗'
              : 'Original Posting ↗'}
          </a>
        )}
      </div>

      {job.urlKind === 'listing_page_fallback' && (
        <div className="banner banner-warn" role="note" data-testid="detail-listing-url-notice">
          Direct job-detail URL was not exposed in static card markup; link opens the portal listing page.
        </div>
      )}

      {isStale && (
        <div className="banner banner-warn field-top-row" role="note" data-testid="detail-stale-banner">
          <span>
            Stale Evaluation: {staleReason ?? 'Profile or preferences changed since scoring.'}
          </span>
          {onRecalculate && (
            <button type="button" className="mini-button" onClick={onRecalculate}>
              Recalculate Locally
            </button>
          )}
        </div>
      )}

      <div className="dropzone-actions">
        <button type="button" className="mini-button" onClick={() => onToggleSave(item)}>
          {savedRecord ? 'Saved Bookmark (Click to Unsave)' : 'Save Bookmark'}
        </button>
        <button type="button" className="mini-button" onClick={() => onStartTracking(item)}>
          {applicationRecord
            ? `Tracked: ${APPLICATION_STATUS_LABELS[applicationRecord.status]}`
            : 'Track Application'}
        </button>
        <button type="button" className="mini-button" onClick={() => onToggleCompare(job.id)}>
          {isCompared ? 'Selected for Compare' : 'Compare'}
        </button>
      </div>

      {/* Completeness & Metadata */}
      <div className="sub-card" data-testid="detail-completeness">
        <div className="field-top-row">
          <span className="field-label">Description Completeness</span>
          <span
            className={`pill ${
              job.completenessStatus === 'complete' ? 'pill-found' : 'pill-unknown'
            }`}
          >
            {job.completenessStatus}
          </span>
        </div>
        <div className="muted-inline">
          Source: <strong>{job.sourceAts}</strong> | Discovery:{' '}
          <strong>{job.discoveryMethod ?? 'ats_api'}</strong> | Salary:{' '}
          {extractedDetails?.salary.value ?? 'Unknown'} | Deadline:{' '}
          {extractedDetails?.applicationDeadline.value ?? 'Unknown'}
        </div>
        {missingMetadataFields.length > 0 && (
          <div className="muted-inline">
            <strong>Missing / Unknown Fields:</strong> {missingMetadataFields.join(', ')}
          </div>
        )}
      </div>

      {/* Technical Match Summary (from Phase 3 without recalculating in UI) */}
      <div className="sub-card" data-testid="detail-technical-match">
        <div className="field-top-row">
          <strong className="subsection-title">Technical Match Explanation</strong>
          <span className="pill pill-review">
            {!evaluation
              ? 'Save profile to score'
              : evaluation.technicalMatch.status === 'insufficient_data'
                ? 'Insufficient JD data'
                : `${evaluation.technicalMatch.score ?? 0}% (${evaluation.category})`}
          </span>
        </div>

        {evaluation ? (
          <>
            {evaluation.technicalMatch.scoreFormulaSummary && (
              <div className="muted-inline" data-testid="detail-formula-summary">
                <strong>Score Formula:</strong> {evaluation.technicalMatch.scoreFormulaSummary}
              </div>
            )}
            {evaluation.technicalMatch.insufficientDataReason && (
              <p className="banner banner-warn">
                {evaluation.technicalMatch.insufficientDataReason}
              </p>
            )}
            <div className="muted-inline">
              Required Score (Sreq):{' '}
              <strong>
                {evaluation.technicalMatch.sReq !== null
                  ? `${evaluation.technicalMatch.sReq.toFixed(1)}%`
                  : 'N/A'}
              </strong>{' '}
              | Preferred Score (Spref):{' '}
              <strong>
                {evaluation.technicalMatch.sPref !== null
                  ? `${evaluation.technicalMatch.sPref.toFixed(1)}%`
                  : 'N/A (used no-preferred formula)'}
              </strong>{' '}
              | Project BM25 Score:{' '}
              <strong>
                {evaluation.technicalMatch.projectScore !== null
                  ? `${evaluation.technicalMatch.projectScore.toFixed(1)}%`
                  : 'N/A'}
              </strong>{' '}
              | Evidence Quality: <strong>{evaluation.evidenceQualityScore.toFixed(2)}</strong>
            </div>

            <div className="two-col-inputs">
              <div className="ledger-group">
                <strong className="ledger-group-title">Required Skills</strong>
                <div className="muted-inline">
                  <strong>Matched ({matchedReq.length}):</strong>{' '}
                  {matchedReq.length > 0
                    ? matchedReq.map((e) => e.normalizedSkill ?? e.originalRequirement).join(', ')
                    : 'None'}
                </div>
                <div className="muted-inline">
                  <strong>Missing ({missingReq.length}):</strong>{' '}
                  {missingReq.length > 0
                    ? missingReq.map((e) => e.normalizedSkill ?? e.originalRequirement).join(', ')
                    : 'None'}
                </div>
              </div>

              <div className="ledger-group">
                <strong className="ledger-group-title">Preferred Skills</strong>
                <div className="muted-inline">
                  <strong>Matched ({matchedPref.length}):</strong>{' '}
                  {matchedPref.length > 0
                    ? matchedPref.map((e) => e.normalizedSkill ?? e.originalRequirement).join(', ')
                    : 'None'}
                </div>
                <div className="muted-inline">
                  <strong>Missing ({missingPref.length}):</strong>{' '}
                  {missingPref.length > 0
                    ? missingPref.map((e) => e.normalizedSkill ?? e.originalRequirement).join(', ')
                    : 'None'}
                </div>
              </div>
            </div>
          </>
        ) : (
          <p className="muted-inline">
            Upload and save a candidate profile to view deterministic skill and project matching.
          </p>
        )}
      </div>

      {/* Project Relevance & Actual Evidence Excerpts */}
      {evaluation && (
        <div className="sub-card" data-testid="detail-evidence-excerpts">
          <strong className="subsection-title">
            Project Relevance &amp; Evidence Excerpts
          </strong>
          {relevantProjects.length > 0 ? (
            relevantProjects.map((proj) => (
              <div key={proj.projectTitle} className="provenance-box">
                <div className="provenance-meta">
                  <span>{proj.projectTitle}</span>
                  <span>Skills: {proj.skills.join(', ')}</span>
                </div>
                <p className="provenance-excerpt">&ldquo;{proj.excerpt}&rdquo;</p>
              </div>
            ))
          ) : (
            <p className="muted-inline">No resume projects linked to this job&apos;s skills.</p>
          )}

          {evaluation.technicalMatch.requirementExplanations.map((expl) => (
            <div key={expl.requirementId} className="provenance-box">
              <div className="provenance-meta">
                <span>
                  {expl.normalizedSkill ?? expl.originalRequirement} ({expl.classification})
                </span>
                <span>
                  {matchMechanismBadge(expl)} • {expl.evidenceCategory} • weight{' '}
                  {expl.evidenceWeight.toFixed(2)}
                </span>
              </div>
              <div className="muted-inline">
                {expl.explanation}
                {expl.requirementReviewStatus === 'needs_review' && ' [Needs Classification Review]'}
              </div>
              {expl.supportingExcerpt && (
                <p className="provenance-excerpt">
                  [{expl.sourceSection ?? 'Resume'}
                  {expl.pageNumber ? ` p.${expl.pageNumber}` : ''}] &ldquo;
                  {expl.supportingExcerpt}&rdquo;
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Candidate Preference Alignment (Independent from Eligibility & Technical Score) */}
      {preferenceAlignment && (
        <div className="sub-card" data-testid="detail-preference-alignment">
          <div className="field-top-row">
            <strong className="subsection-title">
              Candidate Preference Alignment (Non-Mandatory)
            </strong>
            <span className="pill pill-review">
              {preferenceAlignment.status === 'no_preferences_configured'
                ? 'No preferences set'
                : preferenceAlignment.status === 'insufficient_job_data'
                  ? 'Unknown job fields'
                  : `${preferenceAlignment.score}% aligned`}
            </span>
          </div>
          <div className="muted-inline">{preferenceAlignment.formulaNote}</div>
          {preferenceAlignment.checks.map((chk) => (
            <div key={chk.dimension} className="eligibility-row">
              <div className="field-top-row">
                <strong>{chk.label}</strong>
                <span className="pill pill-review">{chk.status}</span>
              </div>
              <div className="muted-inline">
                Preference: {chk.preferenceValue} | Job: {chk.jobValue} — {chk.reason}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Independent 6 Eligibility Gates */}
      {evaluation && (
        <div className="sub-card" data-testid="detail-eligibility-gates">
          <div className="field-top-row">
            <strong className="subsection-title">Independent Eligibility Gates</strong>
            <span
              className={`pill ${
                evaluation.eligibility.status === 'Eligible'
                  ? 'pill-found'
                  : evaluation.eligibility.status === 'Not Eligible'
                    ? 'pill-fail'
                    : 'pill-unknown'
              }`}
            >
              {evaluation.eligibility.status}
            </span>
          </div>
          {evaluation.eligibility.checks.map((chk) => (
            <div key={chk.gate} className="eligibility-row">
              <div className="field-top-row">
                <strong>{chk.label}</strong>
                <span className="pill pill-review">{chk.status}</span>
              </div>
              <div className="muted-inline">{chk.reason}</div>
              {chk.jdExcerpt && (
                <div className="muted-inline">JD: &ldquo;{chk.jdExcerpt}&rdquo;</div>
              )}
              {chk.candidateExcerpt && (
                <div className="muted-inline">Resume: &ldquo;{chk.candidateExcerpt}&rdquo;</div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Full Extracted Description */}
      <div className="sub-card" data-testid="detail-full-description">
        <strong className="subsection-title">Full Extracted Job Description</strong>
        <pre className="raw-description-pre">
          {job.description ??
            extractedDetails?.descriptionText.value ??
            'No readable job description was extracted from this portal.'}
        </pre>
      </div>
    </section>
  );
}
