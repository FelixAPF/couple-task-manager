export type CardEffectType =
  | 'STANDARD'
  | 'FOIL'
  | 'HOLOGRAPHIC'
  | 'RAINBOW_SHIMMER'
  | 'LIGHTNING'
  | 'FLAMES'
  | 'FROST_ICE'
  | 'COSMIC_VOID'
  | 'CHERRY_BLOSSOM'
  | 'GOLDEN_LUXURY'
  | 'SHADOW_SMOKE'
  | 'BLOOD_MOON'
  | 'NEON_CYBERPUNK'
  | 'POISON_TOXIC'
  | 'DIVINE_AURA'
  | 'EARTH_QUAKE'
  | 'WIND_VORTEX'
  | 'BUBBLE_OCEAN'
  | 'AMETHYST_CRYSTAL'
  | 'MATRIX_GLITCH';

export interface BlindBoxRarity {
  id?: number;
  name: string;
  borderColor: string;
  badgeColor: string;
  effectType: CardEffectType;
  revealSound?: string | null;
  defaultDropRate: number;
  displayOrder: number;
}

export interface BlindBoxCollection {
  id?: number;
  name: string;
  description?: string;
  bannerUrl?: string;
  active?: boolean;
  displayOrder?: number;
  items?: BlindBoxItem[];
  rateOverrides?: { rarity: BlindBoxRarity; customDropRate: number }[];
  boxes?: BlindBox[];
}

export interface CardCrop {
  fit?: boolean | null;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface BlindBoxItem {
  crop?: CardCrop | null;
  id?: number;
  collectionId?: number;
  collection?: BlindBoxCollection;
  rarityId?: number;
  rarity?: BlindBoxRarity;
  itemNumber: number;
  name: string;
  subtitle?: string;
  description?: string;
  imageUrl?: string;
  overrideEffectType?: CardEffectType | null;
  combineEffects?: boolean;
}

export interface BlindBoxItemSave extends Pick<BlindBoxItem,
  'id' | 'name' | 'itemNumber' | 'subtitle' | 'description' | 'imageUrl' | 'crop'> {
  collection: { id: number };
  rarity: { id: number };
  overrideEffectType: CardEffectType | null;
  combineEffects: boolean;
}

export interface BlindBox {
  id?: number;
  name: string;
  description?: string;
  imageUrl?: string;
  collectionId?: number;
  collection?: BlindBoxCollection;
}

export interface BlindBoxKey {
  id?: number;
  name: string;
  description?: string;
  activated?: boolean;
  icon?: string;
  color?: string;
  blindBox: BlindBox;
}

export interface UserKeyInventory {
  key: BlindBoxKey;
  quantity: number;
}

export interface PokedexCard {
  crop?: CardCrop | null;
  id: number;
  itemNumber: number;
  name: string;
  subtitle: string;
  description: string;
  imageUrl: string;
  rarity: BlindBoxRarity;
  overrideEffectType?: CardEffectType | null;
  combineEffects?: boolean;
  unlocked: boolean;
  count: number;
  firstObtainedDate?: string;
}

export interface RarityOdds {
  chancePercent: number;
  mostCommonPercent: number;
}

export interface UnboxResult {
  rarityOdds?: RarityOdds | null;
  item: BlindBoxItem;
  isNew: boolean;
  count: number;
  remainingKeys: number;
}

export interface CollectionProgress {
  id: number;
  name: string;
  description: string;
  bannerUrl: string;
  ownedItemsCount: number;
  totalItemsCount: number;
}