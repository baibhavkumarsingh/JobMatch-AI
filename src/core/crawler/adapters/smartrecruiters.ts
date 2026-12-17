import { normalizeDiscoveredJob } from '../normalization/normalize-job';
import type { AdapterPageRequest, AdapterPageResponse, AtsAdapter } from '../types/adapter';
import { fetchJsonWithSafety } from './http-helper';

interface SmartRecruitersPostingPayload {
  id?: string;
  uuid?: string;
  name?: string;
  refNumber?: string;
  releasedDate?: string;
  company?: { identifier?: string; name?: string };
  location?: {
    city?: string;
    region?: string;
    country?: string;
    remote?: boolean;
  };
  department?: { label?: string };
  typeOfEmployment?: { id?: string; label?: string };
  experienceLevel?: { id?: string; label?: string };
  ref?: string;
}

interface SmartRecruitersResponse {
  limit?: number;
  offset?: number;
  totalFound?: number;
  content?: SmartRecruitersPostingPayload[];
}

const SR_PAGE_LIMIT = 100;

export const smartRecruitersAdapter: AtsAdapter = {
  id: 'smartrecruiters',
  displayName: 'SmartRecruiters Posting API',
  verificationTier: 'documented_public_api',

  supports(detection) {
    return detection.platform === 'smartrecruiters' && Boolean(detection.boardToken);
  },

  async fetchPage(request: AdapterPageRequest, scanId: string, nowIso: string): Promise<AdapterPageResponse> {
    const companyId = request.detection.boardToken;
    if (!companyId) {
      throw new Error('SmartRecruiters company identifier is missing.');
    }

    const offset = request.cursor.nextOffset;
    const endpoint = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings?limit=${SR_PAGE_LIMIT}&offset=${offset}`;

    const data = await fetchJsonWithSafety<SmartRecruitersResponse>(endpoint, request.fetchFn);
    if (!data || !Array.isArray(data.content)) {
      throw new Error('Malformed SmartRecruiters API response: missing content array.');
    }

    const jobs = data.content
      .filter((item) => item && item.name && item.id)
      .map((item) => {
        const locParts = [item.location?.city, item.location?.region, item.location?.country]
          .filter((v): v is string => Boolean(v?.trim()));
        const locationText = locParts.length > 0 ? locParts.join(', ') : null;
        const publicUrl = `https://careers.smartrecruiters.com/${encodeURIComponent(companyId)}/${encodeURIComponent(item.id!)}`;

        return normalizeDiscoveredJob({
          scanId,
          companyName: item.company?.name ?? companyId,
          title: item.name ?? '',
          originalUrl: publicUrl,
          location: locationText,
          country: item.location?.country ?? null,
          isRemoteFlag: item.location?.remote ?? null,
          employmentType: item.typeOfEmployment?.label ?? item.typeOfEmployment?.id ?? null,
          department: item.department?.label ?? null,
          descriptionHtmlOrText: null,
          publishedAt: item.releasedDate ?? null,
          sourceAts: 'smartrecruiters',
          sourceRecordId: item.id ?? null,
          sourceMetadata: {
            companyIdentifier: companyId,
            experienceLevel: item.experienceLevel?.label ?? null,
            refNumber: item.refNumber ?? null,
          },
          nowIso,
        });
      });

    const totalFound = typeof data.totalFound === 'number' ? data.totalFound : offset + data.content.length;
    const nextOffset = offset + data.content.length;
    const hasMore = data.content.length > 0 && nextOffset < totalFound;

    return {
      jobs,
      hasMore,
      nextCursor: {
        nextOffset,
        pageIndex: request.cursor.pageIndex + 1,
        knownTotal: totalFound,
      },
      sourceLabel: `SmartRecruiters (${companyId})`,
      warnings: [],
    };
  },
};
