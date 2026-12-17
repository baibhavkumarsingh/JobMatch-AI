import { ashbyAdapter } from '../adapters/ashby';
import { greenhouseAdapter } from '../adapters/greenhouse';
import { leverAdapter } from '../adapters/lever';
import { smartRecruitersAdapter } from '../adapters/smartrecruiters';
import { workdayAdapter } from '../adapters/workday';
import type { AtsAdapter, AtsDetectionResult } from '../types/adapter';

const REGISTERED_ADAPTERS: readonly AtsAdapter[] = [
  greenhouseAdapter,
  leverAdapter,
  smartRecruitersAdapter,
  ashbyAdapter,
  workdayAdapter,
];

export function selectAtsAdapter(detection: AtsDetectionResult): AtsAdapter | null {
  for (const adapter of REGISTERED_ADAPTERS) {
    if (adapter.supports(detection)) {
      return adapter;
    }
  }
  return null;
}

export function listSupportedAtsAdapters(): readonly AtsAdapter[] {
  return REGISTERED_ADAPTERS;
}
