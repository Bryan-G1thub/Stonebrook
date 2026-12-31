"use client";

import { useEffect, useMemo, useState } from "react";
import { onSnapshot } from "firebase/firestore";
import { parseDatabase } from "@/turbo-inventory/parse";
import { sharedStockRef } from "@/turbo-inventory/storage";
import { looseInventoryMatch } from "@/turbo-inventory/names";
import { breakPullLocation } from "@/turbo-inventory/locations";
import { unitsOnHand } from "@/turbo-inventory/stack";
import type { InventoryDatabase, Product } from "@/turbo-inventory/types";
import type { CostLine } from "@/dash/streamTypes";
import { addBreakProduct, removeBreakProduct } from "@/dash/streams";

export default function BreakStockPicker({
  streamId,
  roundId,
  costs,
  live,
}: {
  streamId: string;
  roundId: string;
  costs: CostLine[];
  live: boolean;
}) {
  const [database, setDatabase] = useState<InventoryDatabase | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropActive, setDropActive] = useState(false);

  useEffect(() => {
    return onSnapshot(
      sharedStockRef(),
      (snap) => {
        setDatabase(parseDatabase(snap.data()));
        setError(null);
      },
      (err) => {
        const code = "code" in err ? String(err.code) : "";
        setError(
          code === "permission-denied"
            ? "Firestore blocked. Publish the updated firestore.rules."
            : "Couldn't load inventory.",
        );
      },
    );
  }, []);

  const onBreak = useMemo(
    () => costs.filter((line) => line.preset && line.barcode),
    [costs],
  );
  const onBreakBarcodes = useMemo(
    () => new Set(onBreak.map((line) => line.barcode as string)),
    [onBreak],
  );

  const products = database?.products || [];
  const hits = useMemo(() => {
    const q = query.trim();
    return products
      .filter((product) => looseInventoryMatch(product, q))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, q ? 12 : 8);
  }, [products, query]);

  const addProduct = async (product: Product) => {
    if (!live || busy) return;
    if (onBreakBarcodes.has(product.barcode)) return;
    setBusy(true);
    setError(null);
    try {
      await addBreakProduct(streamId, roundId, {
        barcode: product.barcode,
        name: product.name,
      });
      setQuery("");
    } catch {
      setError("Couldn't add that product to the break.");
    } finally {
      setBusy(false);
    }
  };

  const removeLine = async (costId: string) => {
    if (!live || busy) return;
    setBusy(true);
    setError(null);
    try {
      await removeBreakProduct(streamId, roundId, costId);
    } catch {
      setError("Couldn't remove that product.");
    } finally {
      setBusy(false);
    }
  };

  const onHand = (barcode: string) =>
    database
      ? unitsOnHand(database.lots, barcode, breakPullLocation(database))
      : 0;

  return (
    <section className="mt-4 min-w-0 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
      <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
        This break
      </p>
      <h2 className="mt-1 text-lg font-semibold tracking-tight">
        Pull from inventory
      </h2>
      <p className="mt-2 hidden text-sm leading-6 text-zinc-500 sm:block">
        Search stock by name, UPC, or SKU. Add or drag products onto the break.
        The streamer only counts what you put here.
      </p>
      {error && (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div
        onDragOver={(event) => {
          if (!live) return;
          event.preventDefault();
          setDropActive(true);
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDropActive(false);
          const barcode = event.dataTransfer.getData("text/plain");
          const product = products.find((item) => item.barcode === barcode);
          if (product) void addProduct(product);
        }}
        className={`mt-4 rounded-xl border border-dashed px-3 py-3 ${
          dropActive ? "border-zinc-900 bg-zinc-50" : "border-zinc-200"
        }`}
      >
        <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
          On this break
        </p>
        {onBreak.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-400">
            Nothing added yet. Search inventory and add packs or promos.
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {onBreak.map((line) => (
              <li
                key={line.id}
                className="flex max-w-full items-center gap-2 rounded-full bg-zinc-900 px-3 py-1.5 text-sm text-white"
              >
                <span className="min-w-0 truncate">{line.name}</span>
                <span className="text-xs text-white/50">
                  {onHand(line.barcode || "")} on hand
                </span>
                {live && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeLine(line.id)}
                    className="text-white/60 hover:text-white"
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {live && !searchOpen && (
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="mt-4 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-700"
        >
          Search inventory
        </button>
      )}

      {live && searchOpen && (
        <>
          <div className="mt-4 flex gap-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, UPC, or SKU"
              className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-zinc-900"
            />
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setQuery("");
              }}
              className="rounded-xl px-3 py-2 text-sm text-zinc-500"
            >
              Close
            </button>
          </div>
          {query.trim() ? (
          <ul className="mt-2 max-h-64 space-y-1 overflow-auto">
            {database && products.length === 0 ? (
              <li className="px-1 py-2 text-sm text-zinc-400">
                Inventory is empty. Add packs in Inventory first.
              </li>
            ) : hits.length === 0 ? (
              <li className="px-1 py-2 text-sm text-zinc-400">
                No stock matches.
              </li>
            ) : (
              hits.map((product) => {
                const already = onBreakBarcodes.has(product.barcode);
                return (
                  <li key={product.barcode}>
                    <button
                      type="button"
                      draggable={!already}
                      disabled={busy || already}
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", product.barcode);
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      onClick={() => void addProduct(product)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl bg-zinc-50 px-3 py-2 text-left text-sm hover:bg-zinc-100 disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {product.name}
                        </span>
                        <span className="block truncate text-xs text-zinc-400">
                          {product.sku || product.barcode}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-zinc-500">
                        {already
                          ? "Added"
                          : `${onHand(product.barcode)} on hand`}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
