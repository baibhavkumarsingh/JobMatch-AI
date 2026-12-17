import { browser } from 'wxt/browser';

export interface PermissionsApiAdapter {
  contains(origins: string[]): Promise<boolean>;
  request(origins: string[]): Promise<boolean>;
}

function getDefaultPermissionsAdapter(): PermissionsApiAdapter | null {
  if (!browser?.permissions) {
    return null;
  }
  return {
    contains: (origins) => browser.permissions.contains({ origins }),
    request: (origins) => browser.permissions.request({ origins }),
  };
}

export function normalizeOriginPatterns(origins: readonly string[]): string[] {
  const patterns = new Set<string>();
  for (const raw of origins) {
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        patterns.add(`${url.origin}/*`);
      }
    } catch {
      // Ignore malformed origin strings
    }
  }
  return Array.from(patterns);
}

export interface PermissionCheckOutcome {
  allGranted: boolean;
  requiredPatterns: string[];
  missingPatterns: string[];
}

export async function checkRequiredOriginPermissions(
  origins: readonly string[],
  adapter: PermissionsApiAdapter | null = getDefaultPermissionsAdapter(),
): Promise<PermissionCheckOutcome> {
  const requiredPatterns = normalizeOriginPatterns(origins);
  if (requiredPatterns.length === 0) {
    return { allGranted: true, requiredPatterns: [], missingPatterns: [] };
  }

  if (!adapter) {
    return {
      allGranted: false,
      requiredPatterns,
      missingPatterns: requiredPatterns,
    };
  }

  const missingPatterns: string[] = [];
  for (const pattern of requiredPatterns) {
    const has = await adapter.contains([pattern]).catch(() => false);
    if (!has) {
      missingPatterns.push(pattern);
    }
  }

  return {
    allGranted: missingPatterns.length === 0,
    requiredPatterns,
    missingPatterns,
  };
}

/**
 * Requests optional host permissions ONLY for the specified portal and verified API origins.
 * Must be invoked from a direct user gesture inside an extension page (Side Panel).
 */
export async function requestPortalPermissions(
  origins: readonly string[],
  adapter: PermissionsApiAdapter | null = getDefaultPermissionsAdapter(),
): Promise<{ granted: boolean; requestedPatterns: string[]; errorMessage?: string }> {
  const check = await checkRequiredOriginPermissions(origins, adapter);
  if (check.allGranted) {
    return { granted: true, requestedPatterns: [] };
  }

  if (!adapter) {
    return {
      granted: false,
      requestedPatterns: check.missingPatterns,
      errorMessage: 'Browser permissions API is unavailable in this context.',
    };
  }

  try {
    const granted = await adapter.request(check.missingPatterns);
    return {
      granted,
      requestedPatterns: check.missingPatterns,
      ...(granted
        ? {}
        : {
            errorMessage:
              'Permission was denied by the user. Grant access to this portal origin to scan public listings.',
          }),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      granted: false,
      requestedPatterns: check.missingPatterns,
      errorMessage: `Permission request failed: ${msg}`,
    };
  }
}
