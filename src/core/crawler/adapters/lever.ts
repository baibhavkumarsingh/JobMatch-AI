import { normalizeDiscoveredJob } from '../normalization/normalize-job';
import type { AdapterPageRequest, AdapterPageResponse, AtsAdapter } from '../types/adapter';
import { fetchJsonWithSafety } from './http-helper';

interface LeverPostingPayload {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  createdAt?: number;
  commitment?: string;
  workplaceType?: string;
  descriptionPlain?: string;
  description?: string;
  categories?: {
    location?: string;
    commitment?: string;
    team?: string;
    department?: string;
    allLocations?: string[];
  };
}

const LEVER_PAGE_LIMIT = 100;

export const leverAdapter: AtsAdapter = {
  id: 'lever',
  displayName: 'Lever Postings API',
  verificationTier: 'documented_public_api',

  supports(detection) {
    return detection.platform === 'lever' && Boolean(detection.boardToken);
  },

  async fetchPage(request: AdapterPageRequest, scanId: string, nowIso: string): Promise<AdapterPageResponse> {
    const client = request.detection.boardToken;
    if (!client) {
      throw new Error('Lever client identifier is missing.');
    }

    const isEu = request.portalUrl.toLowerCase().includes('.eu.lever.co');
    const apiHost = isEu ? 'https://api.eu.lever.co' : 'https://api.lever.co';
    const skip = request.cursor.nextOffset;
    const endpoint = `${apiHost}/v0/postings/${encodeURIComponent(client)}?mode=json&skip=${skip}&limit=${LEVER_PAGE_LIMIT}`;

    const data = await fetchJsonWithSafety<LeverPostingPayload[]>(endpoint, request.fetchFn);
    if (!Array.isArray(data)) {
      throw new Error('Malformed Lever API response: expected a JSON array.');
    }

    const jobs = data
      .filter((item) => item && item.text && (item.hostedUrl || item.applyUrl))
      .map((item) =>
        normalizeDiscoveredJob({
          scanId,
          companyName: client,
          title: item.text ?? '',
          originalUrl: item.hostedUrl ?? item.applyUrl ?? '',
          location: item.categories?.location ?? item.categories?.allLocations?.[0] ?? null,
          workArrangement: item.workplaceType ?? null,
          employmentType: item.categories?.commitment ?? item.commitment ?? null,
          department: item.categories?.department ?? item.categories?.team ?? null,
          descriptionHtmlOrText: item.descriptionPlain ?? item.description ?? null,
          publishedAt:
            typeof item.createdAt === 'number' ? new Date(item.createdAt).toISOString() : null,
          sourceAts: 'lever',
          sourceRecordId: item.id ?? null,
          sourceMetadata: {
            clientSlug: client,
            skip,
          },
          nowIso,
        }),
      );

    const hasMore = data.length === LEVER_PAGE_LIMIT;
    const nextOffset = skip + data.length;

    return {
      jobs,
      hasMore,
      nextCursor: {
        nextOffset,
        pageIndex: request.cursor.pageIndex + 1,
        knownTotal: hasMore ? null : nextOffset,
      },
      sourceLabel: `Lever (${client})`,
      warnings: [],
    };
  },
};
