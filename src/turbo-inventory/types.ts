export type Product = {
  barcode: string;
  name: string;
  updatedAt: string;
  /** TCGPlayer CDN thumbnail, when we could match the name. */
  imageUrl?: string | null;
  /** User set or cleared the picture; skip automatic TCG guesses. */
  imageManual?: boolean;
  /** Internal SKU for no-barcode packs/promos, e.g. SKU-A1B2C3. */
  sku?: string;
};

export type Lot = {
  id: string;
  barcode: string;
  quantity: number;
  remaining: number;
  totalCostCents: number;
  createdAt: string;
  /** Shortage lots can go negative when a break consumes more than on hand. */
  shortage?: boolean;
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
  kind?: "show" | "break" | "remove";
  streamId?: string;
  roundId?: string;
  breakLabel?: string;
  presetName?: string;
  /** Why units left stock outside a show/break (sold elsewhere, gave away, …). */
  note?: string;
  /** Groups a multi-unit removal so Undo can put the whole pull back. */
  batchId?: string;
};

export type ShortageEvent = {
  id: string;
  productName: string;
  barcode: string;
  presetName: string;
  qtyShort: number;
  streamName: string;
  breakLabel: string;
  onHandBefore: number;
  onHandAfter: number;
  at: string;
};

export type InventoryDatabase = {
  products: Product[];
  lots: Lot[];
  sales: Sale[];
  channels: string[];
  shortages: ShortageEvent[];
};

export const emptyDatabase = (): InventoryDatabase => ({
  products: [],
  lots: [],
  sales: [],
  channels: [],
  shortages: [],
});
