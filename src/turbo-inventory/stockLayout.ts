import { parseDatabase } from "./parse";
import {
  emptyDatabase,
  type InventoryDatabase,
  type Product,
  type Sale,
} from "./types";

/** Stay under Firestore's 1 MiB document cap with room for encoding overhead. */
export const SALES_CHUNK_JSON_LIMIT = 700_000;

export const STOCK_DOC_ID = "stock";
export const IMAGES_DOC_ID = "images";

export function salesChunkDocId(index: number) {
  return `sales-${index}`;
}

export function isDataImage(url: string | null | undefined) {
  return typeof url === "string" && url.startsWith("data:");
}

export function salesChunkCount(stock: unknown) {
  if (!stock || typeof stock !== "object") return 0;
  const count = Number((stock as { salesChunks?: unknown }).salesChunks);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

export function chunkSales(sales: Sale[]): Sale[][] {
  const chunks: Sale[][] = [];
  let current: Sale[] = [];
  let size = 2;
  for (const sale of sales) {
    const piece = JSON.stringify(sale).length + 1;
    if (current.length > 0 && size + piece > SALES_CHUNK_JSON_LIMIT) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    current.push(sale);
    size += piece;
  }
  if (current.length > 0 || chunks.length === 0) chunks.push(current);
  return chunks;
}

export function localImagesFromProducts(products: Product[]) {
  const images: Record<string, string> = {};
  for (const product of products) {
    if (isDataImage(product.imageUrl)) {
      images[product.barcode] = product.imageUrl as string;
    }
  }
  return images;
}

function productsForStock(products: Product[]): Product[] {
  return products.map((product) => {
    if (!isDataImage(product.imageUrl)) return product;
    return { ...product, imageUrl: null };
  });
}

function applyLocalImages(
  products: Product[],
  images: Record<string, string> | undefined,
) {
  if (!images) return products;
  return products.map((product) => {
    const local = images[product.barcode];
    return local ? { ...product, imageUrl: local } : product;
  });
}

/** Stock doc keeps lots/products; sales and camera photos live in sibling docs. */
export function stockDocumentPayload(
  database: InventoryDatabase,
  salesChunks: number,
) {
  const parsed = parseDatabase(database);
  return {
    products: productsForStock(parsed.products),
    lots: parsed.lots,
    channels: parsed.channels,
    shortages: parsed.shortages,
    moves: parsed.moves,
    locationsReady: parsed.locationsReady === true,
    salesChunks,
  };
}

export function imagesDocumentPayload(database: InventoryDatabase) {
  return {
    byBarcode: localImagesFromProducts(parseDatabase(database).products),
  };
}

export function assembleInventory(input: {
  stock: unknown;
  salesChunks?: unknown[];
  images?: unknown;
}): InventoryDatabase {
  const stock = parseDatabase(input.stock);
  const chunkSalesList = (input.salesChunks || [])
    .map((chunk) => parseDatabase({ sales: (chunk as { sales?: unknown })?.sales }).sales)
    .flat();
  const sales = input.salesChunks != null ? chunkSalesList : stock.sales;
  const imageMap =
    input.images &&
    typeof input.images === "object" &&
    (input.images as { byBarcode?: unknown }).byBarcode &&
    typeof (input.images as { byBarcode?: unknown }).byBarcode === "object"
      ? ((input.images as { byBarcode: Record<string, string> }).byBarcode)
      : undefined;
  return {
    ...stock,
    products: applyLocalImages(stock.products, imageMap),
    sales,
  };
}

export function assembleInventoryFromDocs(
  docs: Record<string, unknown>,
): InventoryDatabase {
  const stock = docs[STOCK_DOC_ID];
  if (!stock) return emptyDatabase();
  const count = salesChunkCount(stock);
  const salesChunks = [];
  for (let index = 0; index < count; index += 1) {
    salesChunks.push(docs[salesChunkDocId(index)] || { sales: [] });
  }
  return assembleInventory({
    stock,
    salesChunks: count > 0 ? salesChunks : undefined,
    images: docs[IMAGES_DOC_ID],
  });
}
