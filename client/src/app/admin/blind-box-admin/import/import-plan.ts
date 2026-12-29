import type { BlindBoxCollection, BlindBoxRarity } from '../../../model/blind-box.model';
import type { Candidate, ImportCard } from './import.models';

export function defaultMapping(rarities: BlindBoxRarity[]): number[] {
  // Reserve the top two slots of a large rarity ladder for explicit assignment.
  const top = Math.min(6, rarities.length - (rarities.length >= 7 ? 3 : 1));
  return [0, 1, 2, 3, 4].map(i => rarities[Math.round(top * i / 4)]?.id ?? 0);
}

export function newCard(c: Candidate, arc: string, itemNumber: number, ranks: number[], variant: boolean): ImportCard {
  return {
    sourceId:c.id, arc, itemNumber, name:c.name, subtitle:c.subtitle || arc,
    description:c.description || '', rarityId:ranks[c.importance - 1] || ranks[0], variant,
    images:c.images, imageIndex:c.images.length ? 0 : -1, imageUrl:'', zoom:1, offsetX:50, offsetY:0,
    overrideEffectType:null, combineEffects:false
  };
}

export function conflicts(cards: ImportCard[], collection: BlindBoxCollection, ranks: BlindBoxRarity[]) {
  const counts = new Map<number,number>();
  for (const card of [...(collection.items ?? []), ...cards])
    counts.set(card.itemNumber, (counts.get(card.itemNumber) ?? 0) + 1);
  const errors = new Map<string,string>();
  for (const c of cards) {
    let error = '';
    if (!c.name.trim() || c.name.length > 255) error = 'Nom requis (255 caractères max.)';
    else if (!Number.isInteger(c.itemNumber) || c.itemNumber < 1 || c.itemNumber > 2147483647) error = 'Numéro invalide';
    else if (counts.get(c.itemNumber)! > 1) error = 'Numéro déjà utilisé';
    else if (!ranks.some(r => r.id === c.rarityId)) error = 'Rareté manquante';
    else if (c.subtitle.length > 255 || c.description.length > 16000) error = 'Texte trop long';
    if (error) errors.set(c.sourceId,error);
  }
  return errors;
}

export function distribution(cards: ImportCard[], collection: BlindBoxCollection, ranks: BlindBoxRarity[]) {
  const rows = ranks.map(r => {
    const before = collection.items?.filter(i => (i.rarity?.id ?? i.rarityId) === r.id).length ?? 0;
    const added = cards.filter(i => i.rarityId === r.id).length;
    const weight = collection.rateOverrides?.find(o => o.rarity.id === r.id)?.customDropRate ?? r.defaultDropRate;
    return {rank:r, before, added, weight:Math.max(0,weight)};
  }).filter(row => row.before + row.added > 0);
  const total = rows.reduce((sum,row) => sum + row.weight,0);
  return rows.map(row => ({...row, odds:total ? 100 * row.weight / total : 0}));
}

export function toPayload(card: ImportCard) {
  const {sourceId,arc,variant,itemNumber,name,subtitle,description,rarityId,imageUrl,overrideEffectType,combineEffects} = card;
  // Previously uploaded draft portraits already have a baked-in crop.
  const crop = card.originalUploaded && imageUrl
    ? { zoom: card.zoom, offsetX: card.offsetX, offsetY: card.offsetY, fit: !!card.fit }
    : null;
  return {sourceId,arc,variant,itemNumber,name,subtitle,description,rarityId,imageUrl,overrideEffectType,combineEffects,crop};
}
