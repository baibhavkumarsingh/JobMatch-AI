import { useEffect, useMemo, useState } from 'react';
import type { JobEmploymentType, JobWorkArrangement } from '../../core/crawler/types/job';
import type { ScanSessionRecord } from '../../core/crawler/types/scan';
import type { OverallEligibilityStatus } from '../../core/matching/types/matching';
import {
  APPLICATION_STATUS_LABELS,
  type EvaluatedJobItem,
  type ExperienceFilterOption,
  type ResultsBuckets,
  type ResultsFilterCriteria,
} from '../../core/results/types';

import { sanitizeExternalHttpUrl } from '../../core/utils/url-safety';

const DEFAULT_BUCKET_PAGE_SIZE = 50;

interface JobResultCardProps {
  item: EvaluatedJobItem;
  isCompared: boolean;
  onToggleSave: (item: EvaluatedJobItem) => void;
  onStartTracking: (item: EvaluatedJobItem) => void;
  onOpenDetail: (jobId: string) => void;
  onToggleCompare: (jobId: string) => void;
}

function JobResultCard({
  item,
  isCompared,
  onToggleSave,
  onStartTracking,
  onOpenDetail,
  onToggleCompare,
}: JobResultCardProps) {
  const {
    job,
    evaluation,
    preferenceAlignment,
    isStale,
    savedRecord,
    applicationRecord,
    matchedSkills,
    missingSkills,
    relevantProjects,
  } = item;
  const safeHref = sanitizeExternalHttpUrl(job.originalUrl);

  const matchLabel = !evaluation
    ? 'Profile required'
    : evaluation.technicalMatch.status === 'insufficient_data'
      ? 'Insufficient JD data'
      : `${evaluation.technicalMatch.score ?? 0}% match`;

  const eligStatus = evaluation?.eligibility.status ?? null;
  const eligPillClass =
    eligStatus === 'Eligible'
      ? 'pill-found'
      : eligStatus === 'Needs Review'
        ? 'pill-unknown'
        : eligStatus === 'Not Eligible'
          ? 'pill-fail'
          : 'pill-review';

  return (
    <article className="sub-card" data-testid={`job-card-${job.id}`}>
      <div className="field-top-row">
        <div>
          <strong className="ledger-skill-name">{job.title}</strong>
          <div className="muted-inline">
            {job.companyName ?? 'Unknown company'} •{' '}
            {job.location ?? job.country ?? 'Location unknown'}
          </div>
        </div>
        <div className="badge-stack">
          <span className="pill pill-review" data-testid="card-match-score">
            {matchLabel}
          </span>
          {eligStatus && (
            <span className={`pill ${eligPillClass}`} data-testid="card-eligibility-status">
              {eligStatus}
            </span>
          )}
          {preferenceAlignment && preferenceAlignment.status !== 'no_preferences_configured' && (
            <span
              className={`pill ${
                preferenceAlignment.avoidedSkillConflicts.length > 0
                  ? 'pill-fail'
                  : preferenceAlignment.status === 'computed'
                    ? 'pill-found'
                    : 'pill-review'
              }`}
              data-testid="card-preference-alignment"
            >
              {preferenceAlignment.status === 'computed'
                ? `Pref: ${preferenceAlignment.score}%`
                : 'Pref: Unknown'}
            </span>
          )}
          {isStale && (
            <span className="pill pill-unknown" data-testid="card-stale-badge">
              Stale
            </span>
          )}
        </div>
      </div>

      <div className="chip-row">
        <span className="chip">{job.workArrangement}</span>
        <span className="chip">{job.employmentType}</span>
        <span className="chip">
          Exp: {item.experienceRequirementText ?? 'Unknown / Not stated'}
        </span>
        <span className="chip">Source: {job.sourceAts}</span>
        <span className="chip">Desc: {job.completenessStatus}</span>
      </div>

      {matchedSkills.length > 0 && (
        <div className="muted-inline">
          <strong>Matching skills:</strong> {matchedSkills.join(', ')}
        </div>
      )}
      {missingSkills.length > 0 && (
        <div className="muted-inline">
          <strong>Missing / unverified:</strong> {missingSkills.join(', ')}
        </div>
      )}
      {relevantProjects.length > 0 && (
        <div className="muted-inline">
          <strong>Relevant resume projects:</strong>{' '}
          {relevantProjects.map((p) => `${p.projectTitle} [${p.skills.join(', ')}]`).join('; ')}
        </div>
      )}
      {preferenceAlignment && preferenceAlignment.avoidedSkillConflicts.length > 0 && (
        <div className="muted-inline">
          <strong>Avoided skill notice:</strong> Requires/prefers{' '}
          {preferenceAlignment.avoidedSkillConflicts.join(', ')}
        </div>
      )}

      {evaluation && (
        <details className="evidence-details">
          <summary className="muted-inline">
            Why this score &amp; eligibility breakdown
          </summary>
          <div className="evidence-body">
            {evaluation.technicalMatch.insufficientDataReason && (
              <p className="muted-note">{evaluation.technicalMatch.insufficientDataReason}</p>
            )}
            {evaluation.eligibility.checks.map((chk) => (
              <div key={chk.gate} className="muted-inline">
                <strong>{chk.label}</strong> ({chk.status}): {chk.reason}
              </div>
            ))}
            {evaluation.technicalMatch.requirementExplanations.slice(0, 6).map((expl) => (
              <div key={expl.requirementId} className="muted-inline">
                • {expl.normalizedSkill ?? expl.originalRequirement}: {expl.explanation} (weight{' '}
                {expl.evidenceWeight.toFixed(2)})
                {expl.supportingExcerpt ? ` — "${expl.supportingExcerpt}"` : ''}
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="dropzone-actions">
        <button
          type="button"
          className="mini-button"
          onClick={() => onOpenDetail(job.id)}
        >
          View Details
        </button>
        <button
          type="button"
          className="mini-button"
          onClick={() => onToggleSave(item)}
        >
          {savedRecord ? 'Unsave' : 'Save Job'}
        </button>
        <button
          type="button"
          className="mini-button"
          onClick={() => onStartTracking(item)}
        >
          {applicationRecord
            ? `App: ${APPLICATION_STATUS_LABELS[applicationRecord.status]}`
            : 'Track Application'}
        </button>
        <button
          type="button"
          className="mini-button"
          aria-pressed={isCompared}
          onClick={() => onToggleCompare(job.id)}
        >
          {isCompared ? 'Selected for Compare' : 'Compare'}
        </button>
        {safeHref ? (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="mini-button link-button"
          >
            Open Original Link
          </a>
        ) : (
          <span className="muted-inline">Invalid job link</span>
        )}
      </div>
    </article>
  );
}

interface JobResultsDashboardProps {
  allJobs: EvaluatedJobItem[];
  filteredJobs: EvaluatedJobItem[];
  buckets: ResultsBuckets;
  scans: ScanSessionRecord[];
  filters: ResultsFilterCriteria;
  compareIds: string[];
  compareNotice: string | null;
  pageSize?: number;
  onChangeFilters: (next: ResultsFilterCriteria) => void;
  onResetFilters: () => void;
  onToggleSave: (item: EvaluatedJobItem) => void;
  onStartTracking: (item: EvaluatedJobItem) => void;
  onOpenDetail: (jobId: string) => void;
  onToggleCompare: (jobId: string) => void;
  onOpenCompareView?: () => void;
}

export function JobResultsDashboard({
  allJobs,
  filteredJobs,
  buckets,
  scans,
  filters,
  compareIds,
  compareNotice,
  pageSize = DEFAULT_BUCKET_PAGE_SIZE,
  onChangeFilters,
  onResetFilters,
  onToggleSave,
  onStartTracking,
  onOpenDetail,
  onToggleCompare,
  onOpenCompareView,
}: JobResultsDashboardProps) {
  const [visibleLimit, setVisibleLimit] = useState(pageSize);

  useEffect(() => {
    setVisibleLimit(pageSize);
  }, [filters, pageSize]);

  const availableCountries = useMemo(() => {
    const set = new Set<string>();
    for (const item of allJobs) {
      if (item.job.country) set.add(item.job.country);
    }
    return ['All', ...Array.from(set).sort()];
  }, [allJobs]);

  const renderBucket = (
    title: string,
    testId: string,
    items: EvaluatedJobItem[],
    emptyText: string,
  ) => {
    const sliced = items.slice(0, visibleLimit);
    const remaining = Math.max(0, items.length - sliced.length);

    return (
      <div className="ledger-group" data-testid={testId}>
        <div className="field-top-row">
          <strong className="ledger-group-title">
            {title} ({items.length})
          </strong>
          {remaining > 0 && (
            <button
              type="button"
              className="mini-button"
              onClick={() => setVisibleLimit((prev) => prev + pageSize)}
            >
              Show Next {Math.min(pageSize, remaining)} ({remaining} remaining)
            </button>
          )}
        </div>
        {items.length === 0 ? (
          <p className="muted-inline">{emptyText}</p>
        ) : (
          sliced.map((item) => (
            <JobResultCard
              key={item.job.id}
              item={item}
              isCompared={compareIds.includes(item.job.id)}
              onToggleSave={onToggleSave}
              onStartTracking={onStartTracking}
              onOpenDetail={onOpenDetail}
              onToggleCompare={onToggleCompare}
            />
          ))
        )}
      </div>
    );
  };

  return (
    <section className="resume-card" aria-label="Ranked Job Results">
      <div className="field-top-row">
        <div>
          <h2 className="section-title">
            Ranked Job Results ({filteredJobs.length} / {allJobs.length})
          </h2>
          <p className="section-subtitle">
            5 independent dimensions: Technical Match %, Eligibility Gate, Evidence Quality,
            Preference Alignment, and JD Completeness.
          </p>
        </div>
        <div className="dropzone-actions">
          {compareIds.length >= 2 && onOpenCompareView && (
            <button
              type="button"
              className="mini-button nav-pill-active"
              onClick={onOpenCompareView}
            >
              Open Compare ({compareIds.length})
            </button>
          )}
          <button type="button" className="mini-button" onClick={onResetFilters}>
            Reset Filters
          </button>
        </div>
      </div>

      {compareNotice && (
        <div className="banner banner-warn" role="note">
          {compareNotice}
        </div>
      )}

      <div className="sub-card" aria-label="Job Results Filters">
        <div className="two-col-inputs">
          <div className="field-group">
            <label className="field-label" htmlFor="results-search">
              Role, Company, or Skill
            </label>
            <input
              id="results-search"
              type="search"
              placeholder="e.g. Backend, Python, Acme"
              value={filters.searchQuery}
              onChange={(e) =>
                onChangeFilters({ ...filters, searchQuery: e.target.value })
              }
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-country">
              Country
            </label>
            <select
              id="results-country"
              value={filters.country}
              onChange={(e) => onChangeFilters({ ...filters, country: e.target.value })}
            >
              {availableCountries.map((country) => (
                <option key={country} value={country}>
                  {country}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-job-type">
              Job Type
            </label>
            <select
              id="results-job-type"
              value={filters.employmentType}
              onChange={(e) =>
                onChangeFilters({
                  ...filters,
                  employmentType: e.target.value as 'all' | JobEmploymentType,
                })
              }
            >
              <option value="all">All Types</option>
              <option value="full-time">Full-time</option>
              <option value="internship">Internship</option>
              <option value="contract">Contract</option>
              <option value="part-time">Part-time</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-arrangement">
              Work Arrangement
            </label>
            <select
              id="results-arrangement"
              value={filters.workArrangement}
              onChange={(e) =>
                onChangeFilters({
                  ...filters,
                  workArrangement: e.target.value as 'all' | JobWorkArrangement,
                })
              }
            >
              <option value="all">All Arrangements</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">On-site</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-experience">
              Experience
            </label>
            <select
              id="results-experience"
              value={filters.experienceFilter}
              onChange={(e) =>
                onChangeFilters({
                  ...filters,
                  experienceFilter: e.target.value as ExperienceFilterOption,
                })
              }
            >
              <option value="all">All Experience Levels</option>
              <option value="fresher_0_2">Fresher / 0–2 Years / Unlabelled</option>
              <option value="mid_3_plus">3+ Years</option>
              <option value="unspecified">Unspecified Only</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-eligibility">
              Eligibility Status
            </label>
            <select
              id="results-eligibility"
              value={filters.eligibilityFilter}
              onChange={(e) =>
                onChangeFilters({
                  ...filters,
                  eligibilityFilter: e.target.value as 'all' | OverallEligibilityStatus,
                })
              }
            >
              <option value="all">All Statuses</option>
              <option value="Eligible">Eligible</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Not Eligible">Not Eligible</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-min-match">
              Min Match % ({filters.minMatchScore}%)
            </label>
            <input
              id="results-min-match"
              type="range"
              min={0}
              max={90}
              step={5}
              value={filters.minMatchScore}
              onChange={(e) =>
                onChangeFilters({
                  ...filters,
                  minMatchScore: Number(e.target.value),
                })
              }
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="results-scan-history">
              Scan Session
            </label>
            <select
              id="results-scan-history"
              value={filters.scanIdFilter}
              onChange={(e) =>
                onChangeFilters({ ...filters, scanIdFilter: e.target.value })
              }
            >
              <option value="all">All Scans ({scans.length})</option>
              {scans.map((scan) => (
                <option key={scan.scanId} value={scan.scanId}>
                  {scan.portalOrigin} ({scan.jobsRetained} jobs, {scan.state})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {allJobs.length === 0 ? (
        <p className="muted-note">
          No jobs stored yet. Scan a company career portal above to populate ranked matches.
        </p>
      ) : (
        <div className="match-results-box">
          {renderBucket(
            'Strong Matches',
            'bucket-strong',
            buckets.strongMatches,
            'No Strong Matches match the current filters.',
          )}
          {renderBucket(
            'Potential Opportunities',
            'bucket-potential',
            buckets.potentialMatches,
            'No Potential Opportunities match the current filters.',
          )}
          {renderBucket(
            'Not Eligible or Poor Matches',
            'bucket-not-eligible',
            buckets.notEligibleOrPoor,
            'No Not Eligible or Poor Matches under current filters.',
          )}
          {(buckets.insufficientData.length > 0 || buckets.unscored.length > 0) &&
            renderBucket(
              'Insufficient Data / Awaiting Profile',
              'bucket-other',
              [...buckets.insufficientData, ...buckets.unscored],
              '',
            )}
        </div>
      )}
    </section>
  );
}
