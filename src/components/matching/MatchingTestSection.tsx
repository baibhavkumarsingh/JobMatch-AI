import { useCallback, useEffect, useState } from 'react';
import { evaluateJobMatch } from '../../core/matching/evaluate-job';
import type {
  EmploymentTypeOption,
  JobDescriptionInput,
  JobMatchEvaluation,
} from '../../core/matching/types/matching';
import type { CandidateProfileBundle } from '../../core/types/resume';
import { loadSavedProfileBundle } from '../../storage/resume-repository';

function splitListInput(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function MatchingTestSection() {
  const [profileBundle, setProfileBundle] = useState<CandidateProfileBundle | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [country, setCountry] = useState('');
  const [employmentType, setEmploymentType] = useState<EmploymentTypeOption>('unknown');
  const [requiredSkillsRaw, setRequiredSkillsRaw] = useState('');
  const [preferredSkillsRaw, setPreferredSkillsRaw] = useState('');
  const [experienceText, setExperienceText] = useState('');
  const [educationText, setEducationText] = useState('');
  const [graduationYearText, setGraduationYearText] = useState('');
  const [cgpaText, setCgpaText] = useState('');
  const [workAuthText, setWorkAuthText] = useState('');
  const [responsibilitiesRaw, setResponsibilitiesRaw] = useState('');
  const [rawText, setRawText] = useState('');

  const [evaluation, setEvaluation] = useState<JobMatchEvaluation | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);

  const refreshProfile = useCallback(async () => {
    setProfileError(null);
    try {
      const loaded = await loadSavedProfileBundle();
      setProfileBundle(loaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProfileError(`Could not load saved profile: ${msg}`);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const loadSampleInput = (preset: 'junior' | 'senior') => {
    setMatchError(null);
    setEvaluation(null);
    if (preset === 'junior') {
      setTitle('Junior Backend Developer');
      setCompany('Sample Tech Co');
      setCountry('India');
      setEmploymentType('full-time');
      setRequiredSkillsRaw('Python, SQL, Database Fundamentals');
      setPreferredSkillsRaw('FastAPI, Docker');
      setExperienceText('0-1 years; accepts fresh graduates');
      setEducationText('B.Tech or Bachelor degree in Computer Science or equivalent');
      setGraduationYearText('2026');
      setCgpaText('7.5/10');
      setWorkAuthText('');
      setResponsibilitiesRaw(
        'Build REST APIs, optimize SQLite/PostgreSQL database queries and indexing',
      );
      setRawText('');
    } else {
      setTitle('Senior Backend Developer');
      setCompany('Sample Tech Co');
      setCountry('India');
      setEmploymentType('full-time');
      setRequiredSkillsRaw('Python, SQL, PostgreSQL, Kubernetes');
      setPreferredSkillsRaw('FastAPI, Docker');
      setExperienceText('5+ years of professional backend experience');
      setEducationText('B.Tech in Computer Science');
      setGraduationYearText('');
      setCgpaText('');
      setWorkAuthText('');
      setResponsibilitiesRaw('Architect distributed backend services and optimize database queries');
      setRawText('');
    }
  };

  const handleRunMatch = () => {
    setMatchError(null);
    if (!profileBundle) {
      setMatchError(
        'No locally stored candidate profile found. Save a resume profile above or refresh after saving.',
      );
      return;
    }
    if (!title.trim() && !rawText.trim() && !requiredSkillsRaw.trim()) {
      setMatchError('Enter a job title, required skills, or job description text to evaluate.');
      return;
    }

    const jd: JobDescriptionInput = {
      title: title.trim() || 'Untitled Sample Role',
      company: company.trim() || undefined,
      country: country.trim() || undefined,
      employmentType,
      requiredSkills: splitListInput(requiredSkillsRaw),
      preferredSkills: splitListInput(preferredSkillsRaw),
      requiredExperienceText: experienceText.trim() || undefined,
      educationText: educationText.trim() || undefined,
      graduationYearText: graduationYearText.trim() || undefined,
      cgpaText: cgpaText.trim() || undefined,
      workAuthorizationText: workAuthText.trim() || undefined,
      responsibilities: splitListInput(responsibilitiesRaw),
      rawText: rawText.trim() || undefined,
    };

    const result = evaluateJobMatch(profileBundle, jd);
    setEvaluation(result);
  };

  return (
    <section className="resume-card" aria-label="Matching Test Workbench">
      <div className="field-top-row">
        <div>
          <h2 className="section-title">Matching Test Workbench</h2>
          <p className="section-subtitle">
            Test deterministic technical scoring and independent eligibility against your saved
            local profile.
          </p>
        </div>
        <button type="button" className="mini-button" onClick={() => void refreshProfile()}>
          Refresh Profile
        </button>
      </div>

      {profileError && (
        <div className="banner banner-error" role="alert">
          {profileError}
        </div>
      )}

      <div className="sub-card">
        <div className="field-top-row">
          <span className="field-label">Selected Local Profile</span>
          <span className={`pill ${profileBundle ? 'pill-found' : 'pill-unknown'}`}>
            {profileBundle
              ? profileBundle.profile.fields.name.value ?? profileBundle.document.fileName
              : 'None Saved'}
          </span>
        </div>
        {profileBundle && (
          <p className="muted-note">
            Source: {profileBundle.document.fileName} · {profileBundle.skillEvidence.length} ledger
            skill(s)
          </p>
        )}
      </div>

      <div className="dropzone-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => loadSampleInput('junior')}
        >
          Load Sample: Junior Backend
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => loadSampleInput('senior')}
        >
          Load Sample: Senior (5+ yrs)
        </button>
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="jd-title">
            Job Title
          </label>
          <input
            id="jd-title"
            type="text"
            placeholder="e.g. Junior Backend Developer"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="jd-company">
            Company
          </label>
          <input
            id="jd-company"
            type="text"
            placeholder="Optional company name"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          />
        </div>
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="jd-country">
            Country / Location
          </label>
          <input
            id="jd-country"
            type="text"
            placeholder="e.g. India"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="jd-emp-type">
            Employment Type
          </label>
          <select
            id="jd-emp-type"
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value as EmploymentTypeOption)}
          >
            <option value="unknown">Unknown / Unspecified</option>
            <option value="full-time">Full-time</option>
            <option value="internship">Internship</option>
            <option value="contract">Contract</option>
            <option value="part-time">Part-time</option>
          </select>
        </div>
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="jd-req-skills">
          Required Skills (comma-separated)
        </label>
        <input
          id="jd-req-skills"
          type="text"
          placeholder="e.g. Python, SQL, Database Indexing"
          value={requiredSkillsRaw}
          onChange={(e) => setRequiredSkillsRaw(e.target.value)}
        />
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="jd-pref-skills">
          Preferred Skills (comma-separated)
        </label>
        <input
          id="jd-pref-skills"
          type="text"
          placeholder="e.g. FastAPI, Docker"
          value={preferredSkillsRaw}
          onChange={(e) => setPreferredSkillsRaw(e.target.value)}
        />
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="jd-exp">
            Required Experience
          </label>
          <input
            id="jd-exp"
            type="text"
            placeholder="e.g. 0-2 years or 5+ years"
            value={experienceText}
            onChange={(e) => setExperienceText(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="jd-edu">
            Education Requirement
          </label>
          <input
            id="jd-edu"
            type="text"
            placeholder="e.g. B.Tech Computer Science"
            value={educationText}
            onChange={(e) => setEducationText(e.target.value)}
          />
        </div>
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="jd-grad">
            Graduation Year Restriction
          </label>
          <input
            id="jd-grad"
            type="text"
            placeholder="e.g. 2026"
            value={graduationYearText}
            onChange={(e) => setGraduationYearText(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="jd-cgpa">
            Minimum CGPA / %
          </label>
          <input
            id="jd-cgpa"
            type="text"
            placeholder="e.g. 7.5/10"
            value={cgpaText}
            onChange={(e) => setCgpaText(e.target.value)}
          />
        </div>
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="jd-work-auth">
          Work Authorization Requirement
        </label>
        <input
          id="jd-work-auth"
          type="text"
          placeholder="e.g. Must be authorized to work in US without sponsorship"
          value={workAuthText}
          onChange={(e) => setWorkAuthText(e.target.value)}
        />
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="jd-resp">
          Responsibilities / Technical Context
        </label>
        <textarea
          id="jd-resp"
          rows={2}
          placeholder="e.g. Build REST APIs, optimize SQLite database queries"
          value={responsibilitiesRaw}
          onChange={(e) => setResponsibilitiesRaw(e.target.value)}
        />
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="jd-raw">
          Or Paste Raw Job Description Text (Optional)
        </label>
        <textarea
          id="jd-raw"
          rows={3}
          placeholder="Paste full JD text with Requirements / Preferred / Responsibilities sections"
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
        />
      </div>

      <button type="button" className="primary-button" onClick={handleRunMatch}>
        Run Match Evaluation
      </button>

      {matchError && (
        <div className="banner banner-error" role="alert">
          {matchError}
        </div>
      )}

      {evaluation && (
        <div className="match-results-box" data-testid="match-results">
          <div className="sub-card">
            <div className="field-top-row">
              <strong>
                {evaluation.jobTitle}
                {evaluation.company ? ` · ${evaluation.company}` : ''}
              </strong>
              <span
                className={`pill ${
                  evaluation.category === 'Strong Match'
                    ? 'pill-found'
                    : evaluation.category === 'Insufficient Data' ||
                        evaluation.category === 'Potential Match'
                      ? 'pill-unknown'
                      : 'pill-fail'
                }`}
                data-testid="result-category"
              >
                {evaluation.category}
              </span>
            </div>

            <div className="two-col-inputs">
              <div>
                <span className="muted-inline">Technical Match Score</span>
                <div className="match-big-metric" data-testid="technical-score">
                  {evaluation.technicalMatch.status === 'computed' &&
                  evaluation.technicalMatch.score !== null
                    ? `${evaluation.technicalMatch.score}%`
                    : 'Insufficient Data'}
                </div>
              </div>

              <div>
                <span className="muted-inline">Eligibility Status</span>
                <div className="match-big-metric" data-testid="eligibility-status">
                  {evaluation.eligibility.status}
                </div>
              </div>
            </div>

            {evaluation.technicalMatch.status === 'insufficient_data' ? (
              <div className="banner banner-warn" role="alert">
                {evaluation.technicalMatch.insufficientDataReason}
              </div>
            ) : (
              <p className="muted-note">
                Required: {evaluation.technicalMatch.sReq}% · Preferred:{' '}
                {evaluation.technicalMatch.usedNoPreferredFormula
                  ? 'N/A (65/35 formula)'
                  : `${evaluation.technicalMatch.sPref}%`}{' '}
                · Project BM25: {evaluation.technicalMatch.projectScore}%
              </p>
            )}
            <p className="muted-inline">
              Match percentage reflects resume-to-requirement overlap, not hiring probability.
            </p>
          </div>

          <div className="sub-card">
            <strong className="subsection-title">Eligibility Checks (6 Gates)</strong>
            {evaluation.eligibility.checks.map((check) => (
              <div key={check.gate} className="eligibility-row">
                <div className="field-top-row">
                  <span className="field-label">{check.label}</span>
                  <span
                    className={`pill ${
                      check.status === 'pass'
                        ? 'pill-found'
                        : check.status === 'fail'
                          ? 'pill-fail'
                          : check.status === 'needs_review'
                            ? 'pill-unknown'
                            : 'pill-review'
                    }`}
                  >
                    {check.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="muted-note">{check.reason}</p>
              </div>
            ))}
          </div>

          {evaluation.technicalMatch.requirementExplanations.length > 0 && (
            <div className="sub-card">
              <strong className="subsection-title">Requirement Evidence Breakdown</strong>
              {evaluation.technicalMatch.requirementExplanations.map((item) => (
                <details key={item.requirementId} className="evidence-details">
                  <summary className="field-top-row">
                    <span>
                      <strong>{item.normalizedSkill ?? item.originalRequirement}</strong>{' '}
                      <span className="muted-inline">({item.classification})</span>
                    </span>
                    <span className={`pill ${item.matched ? 'pill-found' : 'pill-fail'}`}>
                      {item.matched ? `Weight ${item.evidenceWeight.toFixed(2)}` : 'Missing (0.00)'}
                    </span>
                  </summary>
                  <div className="evidence-body">
                    <p className="muted-note">{item.explanation}</p>
                    {item.supportingExcerpt && (
                      <p className="provenance-excerpt">“{item.supportingExcerpt}”</p>
                    )}
                    {item.sourceSection && (
                      <p className="muted-inline">
                        Source: {item.sourceSection}
                        {item.pageNumber !== null ? ` · Page ${item.pageNumber}` : ''}
                      </p>
                    )}
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
