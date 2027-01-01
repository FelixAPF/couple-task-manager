import type { Recipe } from '../model/recipes';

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

// Link-only entries from V3.77 have the same shape. Keep their IDs when filling in the recipe.
export function isRecipeBookmark(recipe: Recipe): boolean {
  return !!recipe.sourceUrl && !recipe.ingredients?.length && !recipe.description?.trim()
    && !recipe.imageUrl && !recipe.basePortionRatio;
}

export function bookmarkTitle(url: URL): string {
  const site = url.hostname.replace(/^www\./, '');
  if (isVideoSource(site)) {
    const code = url.searchParams.get('v') || url.pathname.split('/').filter(Boolean).pop();
    if (code && /^[a-zA-Z0-9_-]{6,}$/.test(code) && code !== 'shorts') {
      return site + ' · ' + code.slice(-6);
    }
  } else {
    const slug = url.pathname.split('/').filter(Boolean).pop();
    if (slug && /^[\p{L}\d]+(?:[-_][\p{L}\d]+)+$/u.test(slug)) {
      const title = slug.replace(/[-_]/g, ' ');
      return (title.charAt(0).toUpperCase() + title.slice(1)).slice(0, 180);
    }
  }
  return site;
}
