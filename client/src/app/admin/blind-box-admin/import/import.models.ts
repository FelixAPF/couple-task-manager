import type { CardEffectType } from '../../../model/blind-box.model';

export interface Arc {
  id: string; name: string; group: string; start: number; end: number;
}
export interface Candidate {
  appearances?: Record<string,number>; canon?: boolean | null; id: string; name: string; aliases: string[]; images: string[]; arcIds: string[];
  debutArcId: string | null; episode: number | null;
  subtitle: string; description: string; importance: number; reason: string;
}
export interface Catalog { arcs: Arc[]; characters: Candidate[] }
export interface Series { id: string; name: string; catalog?: Catalog }
export interface ImportCard {
  sourceId: string; arc: string; variant: boolean; itemNumber: number; name: string;
  subtitle: string; description: string; rarityId: number; imageUrl: string;
  overrideEffectType: CardEffectType | null; combineEffects: boolean;
  images: string[]; imageIndex: number; zoom: number; offsetX: number; offsetY: number;
  fit?: boolean;
  originalUploaded?: boolean;
  customImage?: string;
}
export interface Batch {
  batchId: string; createdAt: string; series: string;
  items: {id: number; sourceId: string; name: string; itemNumber: number; arc: string}[];
}
export interface Draft {
  series: string; arcs: string[]; cards: ImportCard[]; batchId: string;
}
