import {
  FieldValue,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { turboWorkspaceId } from "@/dash/workspace";
import { adminDb } from "@/tiktok/admin";
import {
  assembleInventory,
  chunkSales,
  IMAGES_DOC_ID,
  imagesDocumentPayload,
  salesChunkCount,
  salesChunkDocId,
  STOCK_DOC_ID,
  stockDocumentPayload,
} from "./stockLayout";
import type { InventoryDatabase } from "./types";

function inventoryCol(db: Firestore = adminDb()) {
  return db.collection(`workspaces/${turboWorkspaceId()}/inventory`);
}

export function adminStockRef(db: Firestore = adminDb()) {
  return inventoryCol(db).doc(STOCK_DOC_ID);
}

function salesChunkRef(index: number, db: Firestore = adminDb()) {
  return inventoryCol(db).doc(salesChunkDocId(index));
}

function imagesRef(db: Firestore = adminDb()) {
  return inventoryCol(db).doc(IMAGES_DOC_ID);
}

export async function readAdminInventory(tx: Transaction): Promise<{
  database: InventoryDatabase;
  salesChunks: number;
  stockRef: DocumentReference;
}> {
  const db = adminDb();
  const stockRef = adminStockRef(db);
  const stockSnap = await tx.get(stockRef);
  const stock = stockSnap.data() || {};
  const chunkCount = salesChunkCount(stock);
  const salesChunks = [];
  for (let index = 0; index < chunkCount; index += 1) {
    const snap = await tx.get(salesChunkRef(index, db));
    salesChunks.push(snap.data() || { sales: [] });
  }
  const imagesSnap = await tx.get(imagesRef(db));
  return {
    database: assembleInventory({
      stock,
      salesChunks: chunkCount > 0 ? salesChunks : undefined,
      images: imagesSnap.data(),
    }),
    salesChunks: chunkCount,
    stockRef,
  };
}

export function writeAdminInventory(
  tx: Transaction,
  database: InventoryDatabase,
  previousChunks: number,
) {
  const db = adminDb();
  const chunks = chunkSales(database.sales);
  tx.set(adminStockRef(db), {
    ...stockDocumentPayload(database, chunks.length),
    updatedAt: FieldValue.serverTimestamp(),
  });
  chunks.forEach((sales, index) => {
    tx.set(salesChunkRef(index, db), {
      sales,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  for (let index = chunks.length; index < previousChunks; index += 1) {
    tx.delete(salesChunkRef(index, db));
  }
  tx.set(imagesRef(db), {
    ...imagesDocumentPayload(database),
    updatedAt: FieldValue.serverTimestamp(),
  });
}
