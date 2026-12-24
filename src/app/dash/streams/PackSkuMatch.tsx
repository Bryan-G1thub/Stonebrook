"use client";

import { useEffect, useMemo, useState } from "react";
import { onSnapshot } from "firebase/firestore";
import {
  autoBindExactPackSkus,
  savePackSku,
  watchPackSkus,
  type PackSkuMap,
} from "@/dash/packSkus";
import { PRESET_COSTS } from "@/dash/streamTypes";
import { sharedStockRef } from "@/turbo-inventory/storage";
import { parseDatabase } from "@/turbo-inventory/parse";
import { nameIncludesQuery } from "@/turbo-inventory/names";
import type { Product } from "@/turbo-inventory/types";

export default function PackSkuMatch() {
  const [skus, setSkus] = useState<PackSkuMap>({});
  const [products, setProducts] = useState<Product[]>([]);
  const [queryByPreset, setQueryByPreset] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return watchPackSkus(setSkus, (err) => {
      const code = "code" in err ? String(err.code) : "";
      setError(
        code === "permission-denied"
          ? "Firestore blocked. Publish the updated firestore.rules."
          : "Couldn't load pack matches.",
      );
    });
  }, []);

  useEffect(() => {
    return onSnapshot(sharedStockRef(), (snap) => {
      const next = parseDatabase(snap.data()).products;
      setProducts(next);
      void autoBindExactPackSkus(next).then(setSkus).catch(() => {});
    });
  }, []);

  const unmatched = PRESET_COSTS.filter((name) => !skus[name]);

  return (
    <section className="mt-6 rounded-2xl border border-zinc-200 bg-white p-5">
      <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
        Inventory
      </p>
      <h2 className="mt-1 text-lg font-semibold tracking-tight">
        Match break names to stock
      </h2>
      <p className="mt-2 text-sm leading-6 text-zinc-500">
        Shared stock, scan in, breaks pull packs. Bind each streamer line to a
        UPC so saves consume FIFO lots.
      </p>
      {error && (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {unmatched.length > 0 && (
        <p className="mt-3 text-sm text-amber-800">
          Unmatched: {unmatched.join(", ")}. Counts still save, but stock will
          not move until matched.
        </p>
      )}
      <ul className="mt-4 space-y-4">
        {PRESET_COSTS.map((preset) => {
          const bound = skus[preset];
          const boundProduct = products.find((item) => item.barcode === bound);
          const query = queryByPreset[preset] ?? "";
          const hits = products
            .filter(
              (product) =>
                nameIncludesQuery(product.name, query) ||
                product.barcode.includes(query) ||
                (product.sku || "").toLowerCase().includes(query.toLowerCase()),
            )
            .slice(0, 6);
          return (
            <li key={preset} className="rounded-xl border border-zinc-100 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{preset}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {bound
                      ? `${boundProduct?.name || "Matched"} · ${bound}`
                      : "Not matched"}
                  </p>
                </div>
                {bound && (
                  <button
                    type="button"
                    onClick={() => void savePackSku(preset, null)}
                    className="text-xs text-zinc-400"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                value={query}
                onChange={(event) =>
                  setQueryByPreset((prev) => ({
                    ...prev,
                    [preset]: event.target.value,
                  }))
                }
                placeholder="Search stock by name or UPC"
                className="mt-2 w-full rounded-lg border border-zinc-300 px-2 py-2 text-sm outline-none focus:border-zinc-900"
              />
              {query.trim() && (
                <ul className="mt-2 space-y-1">
                  {hits.length === 0 ? (
                    <li className="text-xs text-zinc-400">No stock matches.</li>
                  ) : (
                    hits.map((product) => (
                      <li key={product.barcode}>
                        <button
                          type="button"
                          onClick={() => {
                            void savePackSku(preset, product.barcode);
                            setQueryByPreset((prev) => ({
                              ...prev,
                              [preset]: "",
                            }));
                          }}
                          className="w-full rounded-lg bg-zinc-50 px-2 py-1.5 text-left text-sm hover:bg-zinc-100"
                        >
                          {product.name} · {product.sku || product.barcode}
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
