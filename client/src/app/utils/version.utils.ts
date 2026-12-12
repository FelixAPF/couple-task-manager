/**
 * Returns true when serverVersion is strictly greater than clientVersion
 * using numeric dot-separated segment comparison (e.g. "3.16" > "3.15",
 * "3.10" > "3.9", "3.15.1" > "3.15").
 */
export function isNewerVersion(
  serverVersion: string | null | undefined,
  clientVersion: string | null | undefined
): boolean {
  const serverParts = parseVersionParts(serverVersion);
  const clientParts = parseVersionParts(clientVersion);
  if (!serverParts || !clientParts) {
    return false;
  }

  const maxLen = Math.max(serverParts.length, clientParts.length);
  for (let i = 0; i < maxLen; i++) {
    const s = serverParts[i] ?? 0;
    const c = clientParts[i] ?? 0;
    if (s > c) return true;
    if (s < c) return false;
  }
  return false;
}

function parseVersionParts(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  const normalized = String(raw).trim().replace(/^v/i, '');
  if (!normalized || !/^\d+(\.\d+)*$/.test(normalized)) {
    return null;
  }
  return normalized.split('.').map((part) => Number.parseInt(part, 10));
}
