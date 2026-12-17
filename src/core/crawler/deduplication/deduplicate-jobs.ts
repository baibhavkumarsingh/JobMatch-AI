import type { DiscoveredJobRecord } from '../types/job';

export interface DuplicateDetail {
  droppedJobId: string;
  keptJobId: string;
  reason: 'source_record_id' | 'canonical_url' | 'company_title_location_fallback';
}

export interface DeduplicationResult {
  uniqueJobs: DiscoveredJobRecord[];
  duplicateCount: number;
  duplicateDetails: DuplicateDetail[];
}

function normalizeFallbackPart(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deduplicates discovered jobs using three ordered tiers:
 * 1. (sourceAts + sourceRecordId) when sourceRecordId is present.
 * 2. canonicalUrl.
 * 3. Normalized (company + title + location) fallback ONLY when sourceRecordId is missing
 *    and location is non-empty, preventing merging distinct jobs with similar titles.
 */
export function deduplicateDiscoveredJobs(
  jobs: readonly DiscoveredJobRecord[],
): DeduplicationResult {
  const bySourceId = new Map<string, DiscoveredJobRecord>();
  const byCanonicalUrl = new Map<string, DiscoveredJobRecord>();
  const byFallbackKey = new Map<string, DiscoveredJobRecord>();

  const uniqueJobs: DiscoveredJobRecord[] = [];
  const duplicateDetails: DuplicateDetail[] = [];

  for (const job of jobs) {
    const sourceKey = job.sourceRecordId ? `${job.sourceAts}:${job.sourceRecordId}` : null;
    if (sourceKey && bySourceId.has(sourceKey)) {
      const kept = bySourceId.get(sourceKey)!;
      duplicateDetails.push({
        droppedJobId: job.id,
        keptJobId: kept.id,
        reason: 'source_record_id',
      });
      continue;
    }

    if (job.canonicalUrl && byCanonicalUrl.has(job.canonicalUrl)) {
      const kept = byCanonicalUrl.get(job.canonicalUrl)!;
      duplicateDetails.push({
        droppedJobId: job.id,
        keptJobId: kept.id,
        reason: 'canonical_url',
      });
      continue;
    }

    // Fallback key is ONLY used when sourceRecordId is absent AND location is known,
    // so two distinct jobs with different IDs or different locations are never merged.
    let fallbackKey: string | null = null;
    if (!job.sourceRecordId && job.location) {
      fallbackKey = [
        normalizeFallbackPart(job.companyName),
        normalizeFallbackPart(job.title),
        normalizeFallbackPart(job.location),
      ].join('|');

      if (byFallbackKey.has(fallbackKey)) {
        const kept = byFallbackKey.get(fallbackKey)!;
        duplicateDetails.push({
          droppedJobId: job.id,
          keptJobId: kept.id,
          reason: 'company_title_location_fallback',
        });
        continue;
      }
    }

    uniqueJobs.push(job);
    if (sourceKey) bySourceId.set(sourceKey, job);
    if (job.canonicalUrl) byCanonicalUrl.set(job.canonicalUrl, job);
    if (fallbackKey) byFallbackKey.set(fallbackKey, job);
  }

  return {
    uniqueJobs,
    duplicateCount: duplicateDetails.length,
    duplicateDetails,
  };
}
