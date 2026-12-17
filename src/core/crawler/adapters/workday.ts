import { normalizeDiscoveredJob } from '../normalization/normalize-job';
import type { AdapterPageRequest, AdapterPageResponse, AtsAdapter } from '../types/adapter';
import { fetchJsonWithSafety } from './http-helper';

interface WorkdayJobPostingPayload {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
  remoteType?: string;
}

interface WorkdayCxsResponse {
  total?: number;
  jobPostings?: WorkdayJobPostingPayload[];
}

const WORKDAY_PAGE_LIMIT = 20;

export const workdayAdapter: AtsAdapter = {
  id: 'workday',
  displayName: 'Workday CXS Portal Endpoint',
  verificationTier: 'site_cxs_endpoint',

  supports(detection) {
    return (
      detection.platform === 'workday' &&
      Boolean(detection.workdayMeta?.tenant) &&
      Boolean(detection.workdayMeta?.instance) &&
      Boolean(detection.workdayMeta?.site)
    );
  },

  async fetchPage(request: AdapterPageRequest, scanId: string, nowIso: string): Promise<AdapterPageResponse> {
    const meta = request.detection.workdayMeta;
    if (!meta) {
      throw new Error('Workday tenant metadata is unavailable; cannot construct CXS endpoint.');
    }

    const portalOrigin = `https://${meta.tenant}.${meta.instance}.myworkdayjobs.com`;
    const endpoint = `${portalOrigin}/wday/cxs/${encodeURIComponent(meta.tenant)}/${encodeURIComponent(meta.site)}/jobs`;
    const offset = request.cursor.nextOffset;

    const data = await fetchJsonWithSafety<WorkdayCxsResponse>(endpoint, request.fetchFn, {
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          appliedFacets: {},
          limit: WORKDAY_PAGE_LIMIT,
          offset,
          searchText: '',
        }),
      },
    });

    if (!data || !Array.isArray(data.jobPostings)) {
      throw new Error('Malformed Workday CXS response: missing jobPostings array.');
    }

    const jobs = data.jobPostings
      .filter((item) => item && item.title && item.externalPath)
      .map((item) => {
        const cleanPath = item.externalPath!.startsWith('/')
          ? item.externalPath!
          : `/${item.externalPath!}`;
        const fullUrl = `${portalOrigin}/${encodeURIComponent(meta.site)}${cleanPath}`;
        const reqId = item.bulletFields?.[0] ?? null;

        return normalizeDiscoveredJob({
          scanId,
          companyName: meta.tenant,
          title: item.title ?? '',
          originalUrl: fullUrl,
          location: item.locationsText ?? null,
          workArrangement: item.remoteType ?? null,
          employmentType: null,
          department: null,
          descriptionHtmlOrText: null,
          publishedAt: item.postedOn ?? null,
          sourceAts: 'workday',
          sourceRecordId: reqId,
          sourceMetadata: {
            tenant: meta.tenant,
            instance: meta.instance,
            site: meta.site,
            postedOnRaw: item.postedOn ?? null,
          },
          nowIso,
        });
      });

    // Workday often returns total: 0 on offset > 0, so preserve initial knownTotal.
    const knownTotal =
      offset === 0 && typeof data.total === 'number' && data.total > 0
        ? data.total
        : request.cursor.knownTotal;

    const nextOffset = offset + data.jobPostings.length;
    const hasMore =
      data.jobPostings.length > 0 &&
      (knownTotal !== null ? nextOffset < knownTotal : data.jobPostings.length === WORKDAY_PAGE_LIMIT);

    return {
      jobs,
      hasMore,
      nextCursor: {
        nextOffset,
        pageIndex: request.cursor.pageIndex + 1,
        knownTotal,
      },
      sourceLabel: `Workday CXS (${meta.tenant}/${meta.site})`,
      warnings: [],
    };
  },
};
