export type Product = {
  barcode: string;
  name: string;
  updatedAt: string;
  /** TCGPlayer CDN thumbnail, when we could match the name. */
  imageUrl?: string | null;
};

export type Lot = {
  id: string;
  barcode: string;
  quantity: number;
  remaining: number;
  totalCostCents: number;
  createdAt: string;
};

export type Sale = {
  id: string;
  barcode: string;
  lotId: string;
  unitCostCents: number;
  stream: string;
  showDate?: string;
  channel?: string;
  soldAt: string;
};

export type InventoryDatabase = {
  products: Product[];
  lots: Lot[];
  sales: Sale[];
  channels: string[];
};

export const emptyDatabase = (): InventoryDatabase => ({
  products: [],
  lots: [],
  sales: [],
  channels: [],
});
