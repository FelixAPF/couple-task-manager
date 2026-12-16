export interface Offer {
  name: string;
  store: string;
  size: string;
  price: number | null;
  link: string;
  observedAt: string | null;
  validTo: string | null;
  terms: string;
  region: string;
  product?: {
    brand: string; image: string; upc: string; branchId: string; regularPrice: number | null;
  } | null;
}

export interface PriceResult { reefStatus?: string; offers: Offer[]; unavailable: boolean }

export const stores: Record<string, string> = {
  maxi: 'Maxi', metro: 'Metro', iga: 'IGA', superc: 'Super C', provigo: 'Provigo', walmart: 'Walmart',
};

export function retailerSearches(name: string) {
  const q = encodeURIComponent(name.trim());
  return [
    { store: 'Maxi', link: 'https://www.maxi.ca/fr/search?search-bar=' + q },
    { store: 'Super C', link: 'https://www.superc.ca/recherche?filter=' + q },
    { store: 'Metro', link: 'https://www.metro.ca/epicerie-en-ligne/recherche?filter=' + q },
    { store: 'IGA', link: 'https://www.iga.net/fr/epicerie_en_ligne/recherche?k=' + q },
    { store: 'Provigo', link: 'https://www.provigo.ca/fr/search?search-bar=' + q },
    { store: 'Walmart', link: 'https://www.walmart.ca/fr/search?q=' + q },
  ];
}

function comparable(offer: Offer) {
  if (!offer.price || offer.price <= 0) return null;
  const terms = offer.terms.trim();
  if (/(?:\d\s*[x×]\s*\d|\d\s*(?:pour|for)\b|membre|carte|points|fidélité|achat|minimum|coupon)/i.test(offer.name + ' ' + terms)) return null;
  if (terms && !/^\s*(?:\$?\s*\d+(?:[.,]\d+)?\s*\$?\s*)?\/\s*(kg|lb|100\s*g|100\s*ml|l)$/i.test(terms)) return null;
  const basis = terms.split('/')[1]?.trim().toLowerCase();
  if (basis === 'lb') return { unit: '100 g', cost: offer.price * 100 / 453.59237 };
  const packageSize = offer.size.trim() || offer.name.match(/\b(\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l))$/i)?.[1] || '';
  const size = basis ? (/^\d/.test(basis) ? basis : '1 ' + basis) : packageSize;
  // No guessing for multipacks, unit ranges, loyalty conditions or variable weight.
  const match = /^(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)$/i.exec(size);
  if (!match) return null;
  const unit = match[2].toLowerCase();
  const amount = Number(match[1].replace(',', '.')) * (unit === 'kg' || unit === 'l' ? 1000 : 1);
  if (!amount) return null;
  return { unit: unit.endsWith('l') ? '100 ml' : '100 g', cost: offer.price * 100 / amount };
}

export function priceGroups(offers: Offer[], now = Date.now()) {
  const groups = new Map<string, { offer: Offer; cost: number | null }[]>();
  for (const offer of offers) {
    if (offer.validTo && !(Date.parse(offer.validTo) > now)) continue;
    const elapsed = now - Date.parse(offer.observedAt ?? '');
    const recent = elapsed >= 0 && elapsed <= (offer.product ? 1 : 7) * 86400000;
    const priced = offer.price != null && offer.price > 0 && (recent || (!offer.product && !!offer.validTo));
    const metric = priced ? comparable(offer) : null;
    const label = !priced ? 'Prix à vérifier' : metric ? 'Prix par ' + metric.unit :
      offer.validTo && !offer.product ? 'Circulaires en vigueur' : 'Autres formats';
    const rows = groups.get(label) ?? [];
    rows.push({ offer: priced ? offer : { ...offer, price: null }, cost: metric?.cost ?? null });
    groups.set(label, rows);
  }
  return ['Circulaires en vigueur', 'Prix par 100 g', 'Prix par 100 ml', 'Autres formats', 'Prix à vérifier']
    .filter(label => groups.has(label))
    .map(label => {
      const rows = groups.get(label)!;
      rows.sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0));
      return { label, unit: label.replace('Prix par ', ''), rows, compare: rows.length > 1 && rows[0].cost !== null };
    });
}

// An exact match means the same packaged item across stores, not an inferred brand for a generic list entry.
export function comparisonSections(offers: Offer[], now: number) {
  return priceGroups(offers, now).flatMap(group => {
    if (group.rows[0].cost === null) return [group];
    const byCode = new Map<string, typeof group.rows>();
    for (const row of group.rows) {
      const code = row.offer.product?.upc;
      if (!code || !/^\d{12,14}$/.test(code) || row.offer.terms) continue;
      const key = code.padStart(14, '0');
      const rows = byCode.get(key) ?? [];
      rows.push(row);
      byCode.set(key, rows);
    }
    const identical = [...byCode].filter(([, rows]) =>
      new Set(rows.map(r => r.offer.store)).size > 1 &&
      new Set(rows.map(r => Math.round(r.offer.price! * 100 / r.cost! * 1000))).size === 1);
    if (!identical.length) return [group];
    const matched = new Set(identical.flatMap(([, rows]) => rows));
    const best = Math.min(...identical.map(([, rows]) => rows[0].cost!));
    const other = group.rows.filter(r => !matched.has(r));
    const sections = identical.map(([code, rows]) => ({
      ...group, rows, label: 'Même produit · ' + code + ' · ' + group.unit,
    }));
    for (const cheaper of [true, false]) {
      const rows = other.filter(row => (row.cost! < best) === cheaper);
      const label = (cheaper ? 'Alternatives moins chères par ' : 'Autres choix par ') + group.unit;
      if (rows.length) sections.push({ ...group, rows, label, compare: false });
    }
    return sections;
  });
}
