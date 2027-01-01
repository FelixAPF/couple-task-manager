// Parse locally. Merely saving or viewing a recipe must never fetch the site.
export function recipeSource(value?: string | null): URL | null {
  let text = value?.trim();
  if (!text || /[\s\\]/u.test(text) || text.length > 4096) return null;
  if (/^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+([/?#]|$)/u.test(text)) {
    text = 'https://' + text;
  }
  if (!/^https?:\/\/[^/?#]+/i.test(text) || /^https?:\/\/[^/?#]*@/i.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.port === '0' || url.hostname.includes('_') || url.href.length > 4096) return null;
    return url;
  } catch {
    return null;
  }
}

export function isVideoSource(host: string): boolean {
  return ['youtu.be', 'youtube.com', 'tiktok.com', 'instagram.com', 'vimeo.com',
    'facebook.com', 'fb.watch', 'dailymotion.com'].some(
    domain => host === domain || host.endsWith('.' + domain)
  );
}
