/**
 * Validates and normalizes an external URL, rejecting dangerous protocols
 * such as `javascript:`, `data:`, `vbscript:`, or `file:`.
 */
export function sanitizeExternalHttpUrl(
  rawUrl: string | null | undefined,
  baseUrl?: string,
): string | null {
  if (!rawUrl || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = baseUrl ? new URL(rawUrl.trim(), baseUrl) : new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strips path traversal segments, null bytes, and ASCII control characters
 * from user-selected file names before persistence or UI rendering.
 */
export function sanitizeDisplayFileName(rawName: string): string {
  const baseName = rawName.split(/[\\/]/).pop() ?? rawName;
  return baseName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}
