export enum Store {
    COSTCO = "COSTCO",
    SUPER_C = "SUPER_C",
    MAXI = "MAXI",
    IGA = "IGA",
    METRO = "METRO",
    SAQ = "SAQ",
    CINQ_SAVEUR = "CINQ_SAVEUR",
    TERRE_ET_OCEAN = "TERRE_ET_OCEAN",
    PROVIGO = "PROVIGO",
    MAYRAND = "MAYRAND",
    RESTAURANT = "RESTAURANT",
    WALMART = "WALMART",
    DOLLARAMA = "DOLLARAMA",
    AMAZON = "AMAZON",
    MUNCHIZ = "MUNCHIZ",
    POTAGER = "POTAGER",
    AUTRE = "AUTRE"
}

export enum ItemType {
    GROCERY = "GROCERY",
    HOME = "HOME",
    OTHER = "OTHER",
}

export enum ShoppingPeriod {
    CURRENT = "CURRENT",
    UPCOMING = "UPCOMING",
}

export interface GrocerySuggestion {
    id: number | null;
    name: string;
    defaultStore?: Store | null;
    defaultUnit?: string | null;
    usageCount?: number;
}

export class ShoppingItem {
    id: number;
    name: string;
    bought: boolean;
    store: Store;
    type: ItemType;
    quantity?: number;
    period?: ShoppingPeriod;
    note?: string;
}
