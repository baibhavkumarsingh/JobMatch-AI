import { normalizeDiscoveredJob } from '../normalization/normalize-job';
import type { AdapterPageRequest, AdapterPageResponse, AtsAdapter } from '../types/adapter';
import { fetchJsonWithSafety } from './http-helper';

interface AshbyJobPayload {
  id?: string;
  title?: string;
  department?: string;
  team?: string;
  location?: string;
  address?: {
    postalAddress?: {
      addressLocality?: string;
      addressRegion?: string;
      addressCountry?: string;
    };
  };
  employmentType?: string;
  isRemote?: boolean;
  publishedAt?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
  applyUrl?: string;
  jobUrl?: string;
}

interface AshbyResponse {
  apiVersion?: string;
  jobs?: AshbyJobPayload[];
}

export const ashbyAdapter: AtsAdapter = {
  id: 'ashby',
  displayName: 'Ashby Public Job Board API',
  verificationTier: 'documented_public_api',

  supports(detection) {
    return detection.platform === 'ashby' && Boolean(detection.boardToken);
  },

  async fetchPage(request: AdapterPageRequest, scanId: string, nowIso: string): Promise<AdapterPageResponse> {
    const org = request.detection.boardToken;
    if (!org) {
      throw new Error('Ashby organization slug is missing.');
    }

    const endpoint = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}?includeCompensation=true`;
    const data = await fetchJsonWithSafety<AshbyResponse>(endpoint, request.fetchFn);
    if (!data || !Array.isArray(data.jobs)) {
      throw new Error('Malformed Ashby API response: missing jobs array.');
    }

    const jobs = data.jobs
      .filter((item) => item && item.title && (item.jobUrl || item.applyUrl))
      .map((item) =>
        normalizeDiscoveredJob({
          scanId,
          companyName: org,
          title: item.title ?? '',
          originalUrl: item.jobUrl ?? item.applyUrl ?? '',
          location: item.location ?? item.address?.postalAddress?.addressLocality ?? null,
          country: item.address?.postalAddress?.addressCountry ?? null,
          isRemoteFlag: item.isRemote ?? null,
          employmentType: item.employmentType ?? null,
          department: item.department ?? item.team ?? null,
          descriptionHtmlOrText: item.descriptionPlain ?? item.descriptionHtml ?? null,
          publishedAt: item.publishedAt ?? null,
          sourceAts: 'ashby',
          sourceRecordId: item.id ?? null,
          sourceMetadata: {
            organization: org,
            apiVersion: data.apiVersion ?? null,
          },
          nowIso,
        }),
      );

    return {
      jobs,
      hasMore: false,
      nextCursor: {
        nextOffset: jobs.length,
        pageIndex: request.cursor.pageIndex + 1,
        knownTotal: jobs.length,
      },
      sourceLabel: `Ashby (${org})`,
      warnings: [],
    };
  },
};
