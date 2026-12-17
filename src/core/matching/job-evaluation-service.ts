import {
  extractedDetailsToPhase3Input,
  extractStructuredJobDetails,
} from '../crawler/generic/jd-extractor';
import type { ExtractedJobDetails } from '../crawler/types/generic';
import type { DiscoveredJobRecord } from '../crawler/types/job';
import type {
  ApplicationRecord,
  EvaluatedJobItem,
  SavedJobRecord,
  StoredJobEvaluationRecord,
} from '../results/types';
import type { CandidateProfileBundle } from '../types/resume';
import { evaluateJobMatchWithContext } from './evaluate-job';
import { evaluateCandidatePreferences } from './preferences/preference-matching';
import { rankJobEvaluations } from './ranking/job-ranking';
import {
  prepareCandidateMatchContext,
  type PreparedCandidateMatchContext,
} from './scoring/technical-match';
import type {
  CandidatePreferencesRecord,
  JobDescriptionInput,
  JobMatchEvaluation,
} from './types/matching';

/**
 * Resolves 26-field structured details and Phase 3 JobDescriptionInput
 * from any stored DiscoveredJobRecord (whether from a Phase 4 ATS adapter
 * or Phase 5 generic discovery).
 */
export function resolveJobDetailsAndInput(job: DiscoveredJobRecord): {
  extractedDetails: ExtractedJobDetails | null;
  jdInput: JobDescriptionInput;
} {
  if (job.extractedDetails) {
    return {
      extractedDetails: job.extractedDetails,
      jdInput: extractedDetailsToPhase3Input(job, job.extractedDetails),
    };
  }

  if (job.description && job.description.trim().length > 0) {
    const details = extractStructuredJobDetails({
      pageTitle: job.title,
      companyName: job.companyName,
      rawHtmlOrText: job.description,
      jsonLd: null,
    });
    return {
      extractedDetails: details,
      jdInput: extractedDetailsToPhase3Input(job, details),
    };
  }

  return {
    extractedDetails: null,
    jdInput: {
      id: job.id,
      title: job.title,
      company: job.companyName ?? undefined,
      url: job.originalUrl,
      location: job.location ?? undefined,
      country: job.country ?? undefined,
      isRemote: job.workArrangement === 'remote',
      employmentType: job.employmentType,
    },
  };
}

function collectRelevantProjects(
  evaluation: JobMatchEvaluation,
  profile: CandidateProfileBundle,
): EvaluatedJobItem['relevantProjects'] {
  const projectDescs = profile.profile.fields.projectDescriptions.value ?? [];
  const projectTechs = profile.profile.fields.projectTechnologies.value ?? [];
  if (projectDescs.length === 0) {
    return [];
  }

  const projectMap = new Map<
    string,
    { projectTitle: string; excerpt: string; skills: Set<string> }
  >();

  const matchedWithExcerpts = evaluation.technicalMatch.requirementExplanations.filter(
    (e) =>
      e.matched &&
      (e.evidenceCategory === 'project_demonstrated' || e.sourceSection === 'Projects') &&
      e.supportingExcerpt,
  );

  for (const expl of matchedWithExcerpts) {
    const skillLabel = expl.normalizedSkill ?? expl.originalRequirement;
    const excerptNorm = (expl.supportingExcerpt ?? '').toLowerCase();

    for (const proj of projectDescs) {
      const projTextNorm = `${proj.title} ${proj.description} ${proj.excerpt}`.toLowerCase();
      const techEntry = projectTechs.find((t) => t.projectId === proj.projectId);
      const hasTech =
        techEntry?.technologies.some(
          (tech) => tech.toLowerCase() === skillLabel.toLowerCase(),
        ) ?? false;

      if (
        (excerptNorm.length >= 8 && projTextNorm.includes(excerptNorm.slice(0, 32))) ||
        projTextNorm.includes(skillLabel.toLowerCase()) ||
        hasTech
      ) {
        const current = projectMap.get(proj.projectId) ?? {
          projectTitle: proj.title,
          excerpt: proj.excerpt || proj.description,
          skills: new Set<string>(),
        };
        current.skills.add(skillLabel);
        projectMap.set(proj.projectId, current);
      }
    }
  }

  return Array.from(projectMap.values()).map((entry) => ({
    projectTitle: entry.projectTitle,
    excerpt: entry.excerpt,
    skills: Array.from(entry.skills),
  }));
}

export function evaluateSingleJobWithContext(
  context: PreparedCandidateMatchContext,
  job: DiscoveredJobRecord,
  extractedDetails: ExtractedJobDetails | null,
  jdInput: JobDescriptionInput,
  profile: CandidateProfileBundle,
): {
  evaluation: JobMatchEvaluation;
  matchedSkills: string[];
  missingSkills: string[];
  relevantProjects: EvaluatedJobItem['relevantProjects'];
  experienceRequirementText: string | null;
} {
  const evaluation = evaluateJobMatchWithContext(context, jdInput);
  const matchedSkills = Array.from(
    new Set(
      evaluation.technicalMatch.requirementExplanations
        .filter((e) => e.matched)
        .map((e) => e.normalizedSkill ?? e.originalRequirement),
    ),
  );
  const missingSkills = Array.from(
    new Set(
      evaluation.technicalMatch.requirementExplanations
        .filter((e) => !e.matched)
        .map((e) => e.normalizedSkill ?? e.originalRequirement),
    ),
  );

  return {
    evaluation,
    matchedSkills,
    missingSkills,
    relevantProjects: collectRelevantProjects(evaluation, profile),
    experienceRequirementText: extractedDetails?.experienceRequirement.value ?? null,
  };
}

/**
 * Evaluates and deterministically ranks all discovered jobs against the saved candidate profile
 * and optional candidate preferences using the single Phase 3 scoring & eligibility engine.
 * When `storedEvaluations` are supplied and marked stale, preserves stale flags so old scores
 * are never silently shown as current.
 */
export function evaluateAndRankDiscoveredJobs(
  jobs: readonly DiscoveredJobRecord[],
  profile: CandidateProfileBundle | null,
  savedJobs: readonly SavedJobRecord[] = [],
  applicationRecords: readonly ApplicationRecord[] = [],
  preferences: CandidatePreferencesRecord | null = null,
  storedEvaluations: readonly StoredJobEvaluationRecord[] = [],
  currentRevisions?: { profileRevision: string; preferencesRevision: string },
): EvaluatedJobItem[] {
  const savedMap = new Map<string, SavedJobRecord>();
  for (const saved of savedJobs) {
    savedMap.set(saved.jobId, saved);
    savedMap.set(saved.canonicalUrl, saved);
  }

  const appMap = new Map<string, ApplicationRecord>();
  for (const app of applicationRecords) {
    appMap.set(app.jobId, app);
    appMap.set(app.canonicalUrl, app);
  }

  const storedEvalMap = new Map<string, StoredJobEvaluationRecord>();
  for (const rec of storedEvaluations) {
    storedEvalMap.set(rec.jobId, rec);
  }

  const context = profile ? prepareCandidateMatchContext(profile) : null;
  const itemsByJobId = new Map<string, EvaluatedJobItem>();
  const evaluations: JobMatchEvaluation[] = [];

  for (const job of jobs) {
    const { extractedDetails, jdInput } = resolveJobDetailsAndInput(job);
    const savedRecord = savedMap.get(job.id) ?? savedMap.get(job.canonicalUrl) ?? null;
    const applicationRecord = appMap.get(job.id) ?? appMap.get(job.canonicalUrl) ?? null;
    const stored = storedEvalMap.get(job.id);

    // If a stored evaluation exists and is marked stale or matches an older profile/preference revision,
    // surface the stored evaluation honestly with isStale = true instead of silently overwriting it!
    if (stored) {
      const revMismatch =
        currentRevisions !== undefined &&
        (stored.profileRevision !== currentRevisions.profileRevision ||
          stored.preferencesRevision !== currentRevisions.preferencesRevision);
      const isStale = stored.stale || revMismatch || !profile;
      if (isStale) {
        evaluations.push(stored.evaluation);
        itemsByJobId.set(job.id, {
          job,
          extractedDetails,
          evaluation: stored.evaluation,
          preferenceAlignment: stored.preferenceAlignment,
          isStale: true,
          staleReason:
            stored.staleReason ??
            (!profile
              ? 'Candidate profile was removed.'
              : 'Candidate profile or preferences changed since this job was scored.'),
          evaluatedProfileRevision: stored.profileRevision,
          savedRecord,
          applicationRecord,
          matchedSkills: stored.matchedSkills,
          missingSkills: stored.missingSkills,
          relevantProjects: stored.relevantProjects,
          experienceRequirementText:
            stored.experienceRequirementText ??
            extractedDetails?.experienceRequirement.value ??
            null,
        });
        continue;
      }

      evaluations.push(stored.evaluation);
      itemsByJobId.set(job.id, {
        job,
        extractedDetails,
        evaluation: stored.evaluation,
        preferenceAlignment: stored.preferenceAlignment,
        isStale: false,
        staleReason: null,
        evaluatedProfileRevision: stored.profileRevision,
        savedRecord,
        applicationRecord,
        matchedSkills: stored.matchedSkills,
        missingSkills: stored.missingSkills,
        relevantProjects: stored.relevantProjects,
        experienceRequirementText:
          stored.experienceRequirementText ??
          extractedDetails?.experienceRequirement.value ??
          null,
      });
      continue;
    }

    const preferenceAlignment = evaluateCandidatePreferences(
      job,
      extractedDetails,
      preferences,
    );

    if (!context || !profile) {
      itemsByJobId.set(job.id, {
        job,
        extractedDetails,
        evaluation: null,
        preferenceAlignment,
        isStale: false,
        staleReason: null,
        evaluatedProfileRevision: null,
        savedRecord,
        applicationRecord,
        matchedSkills: [],
        missingSkills: [
          ...(extractedDetails?.requiredTechnicalSkills.value ?? []),
          ...(extractedDetails?.preferredTechnicalSkills.value ?? []),
        ],
        relevantProjects: [],
        experienceRequirementText: extractedDetails?.experienceRequirement.value ?? null,
      });
      continue;
    }

    const computed = evaluateSingleJobWithContext(
      context,
      job,
      extractedDetails,
      jdInput,
      profile,
    );
    evaluations.push(computed.evaluation);

    itemsByJobId.set(job.id, {
      job,
      extractedDetails,
      evaluation: computed.evaluation,
      preferenceAlignment,
      isStale: false,
      staleReason: null,
      evaluatedProfileRevision: currentRevisions?.profileRevision ?? null,
      savedRecord,
      applicationRecord,
      matchedSkills: computed.matchedSkills,
      missingSkills: computed.missingSkills,
      relevantProjects: computed.relevantProjects,
      experienceRequirementText: computed.experienceRequirementText,
    });
  }

  if (evaluations.length === 0) {
    return Array.from(itemsByJobId.values()).sort((a, b) =>
      a.job.title.localeCompare(b.job.title),
    );
  }

  const ranked = rankJobEvaluations(evaluations);
  const rankedItems = ranked
    .map((evalItem) => itemsByJobId.get(evalItem.jobId))
    .filter((item): item is EvaluatedJobItem => item !== undefined);

  // Append any unscored items at the end if mixed
  for (const item of itemsByJobId.values()) {
    if (!item.evaluation) {
      rankedItems.push(item);
    }
  }
  return rankedItems;
}
