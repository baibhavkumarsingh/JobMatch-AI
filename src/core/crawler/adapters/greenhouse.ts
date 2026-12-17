import { normalizeDiscoveredJob } from '../normalization/normalize-job';
import type { AdapterPageRequest, AdapterPageResponse, AtsAdapter } from '../types/adapter';
import { fetchJsonWithSafety } from './http-helper';

interface GreenhouseJobPayload {
  id?: number | string;
  title?: string;
  updated_at?: string;
  location?: { name?: string };
  absolute_url?: string;
  content?: string;
  departments?: Array<{ name?: string }>;
  offices?: Array<{ name?: string; location?: string }>;
  metadata?: Array<{ name?: string; value?: unknown }>;
}

interface GreenhouseResponse {
  jobs?: GreenhouseJobPayload[];
  meta?: { total?: number };
}

export const greenhouseAdapter: AtsAdapter = {
  id: 'greenhouse',
  displayName: 'Greenhouse Job Board API',
  verificationTier: 'documented_public_api',

  supports(detection) {
    return detection.platform === 'greenhouse' && Boolean(detection.boardToken);
  },

  async fetchPage(request: AdapterPageRequest, scanId: string, nowIso: string): Promise<AdapterPageResponse> {
    const token = request.detection.boardToken;
    if (!token) {
      throw new Error('Greenhouse board token is missing.');
    }

    const isEu = request.portalUrl.toLowerCase().includes('.eu.greenhouse.io');
    const apiHost = isEu ? 'https://boards-api.eu.greenhouse.io' : 'https://boards-api.greenhouse.io';
    const endpoint = `${apiHost}/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;

    const data = await fetchJsonWithSafety<GreenhouseResponse>(endpoint, request.fetchFn);
    if (!data || !Array.isArray(data.jobs)) {
      throw new Error('Malformed Greenhouse API response: missing jobs array.');
    }

    const jobs = data.jobs
      .filter((item) => item && item.title && item.absolute_url)
      .map((item) => {
        const empMeta = item.metadata?.find(
          (m) => typeof m.name === 'string' && /employment\s*type/i.test(m.name),
        );
        const empVal = typeof empMeta?.value === 'string' ? empMeta.value : null;

        return normalizeDiscoveredJob({
          scanId,
          companyName: token,
          title: item.title ?? '',
          originalUrl: item.absolute_url ?? '',
          location: item.location?.name ?? item.offices?.[0]?.location ?? null,
          country: item.offices?.[0]?.location ?? null,
          employmentType: empVal,
          department: item.departments?.[0]?.name ?? null,
          descriptionHtmlOrText: item.content ?? null,
          publishedAt: item.updated_at ?? null,
          sourceAts: 'greenhouse',
          sourceRecordId: item.id !== undefined ? String(item.id) : null,
          sourceMetadata: {
            boardToken: token,
            apiEndpoint: endpoint,
          },
          nowIso,
        });
      });

    return {
      jobs,
      hasMore: false,
      nextCursor: {
        nextOffset: jobs.length,
        pageIndex: request.cursor.pageIndex + 1,
        knownTotal: data.meta?.total ?? jobs.length,
      },
      sourceLabel: `Greenhouse (${token})`,
      warnings: [],
    };
  },
};
