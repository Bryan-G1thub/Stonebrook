"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { signOut } from "firebase/auth";
import { ThemeToggle } from "@/dash/theme";
import { inventoryAuth } from "@/turbo-inventory/firebase";
import { locationLabel } from "@/turbo-inventory/locations";
import type { InventoryDatabase, InventoryMove } from "@/turbo-inventory/types";
import InventoryNav from "./InventoryNav";

function moveMatches(move: InventoryMove, query: string) {
  return (
    move.name.toLowerCase().includes(query) ||
    move.barcode.toLowerCase().includes(query) ||
    locationLabel(move.from).toLowerCase().includes(query) ||
    locationLabel(move.to).toLowerCase().includes(query) ||
    (move.note || "").toLowerCase().includes(query)
  );
}

export default function MoveHistory({
  database,
}: {
  database: InventoryDatabase;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const moves = database.moves || [];
    const q = query.trim().toLowerCase();
    if (!q) return moves;
    return moves.filter((move) => moveMatches(move, q));
  }, [database.moves, query]);

  return (
    <main className="min-h-dvh bg-white text-zinc-900">
      <div className="mx-auto w-full max-w-7xl px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link
              href="/turbo"
              className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase"
            >
              ← Dash
            </Link>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">
              Inventory history
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void signOut(inventoryAuth())}
              className="rounded-lg px-3 py-2 text-sm text-zinc-500"
            >
              Sign out
            </button>
          </div>
        </div>

        <InventoryNav current="history" />

        <p className="mt-4 text-sm text-zinc-500">
          Moves between Main, Turbo TCG, and Auctions. Newest first.
        </p>

        {(database.moves || []).length > 0 ? (
          <label className="mt-5 block">
            <span className="sr-only">Search inventory history</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search product, location, or note"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="inv-search w-full rounded-2xl px-4 py-3 text-base outline-none"
            />
          </label>
        ) : null}

        {(database.moves || []).length === 0 ? (
          <p className="mt-16 text-center text-sm text-zinc-500">
            No inventory moves yet.
          </p>
        ) : filtered.length === 0 ? (
          <p className="mt-8 text-center text-sm text-zinc-500">
            No moves match “{query.trim()}”.
          </p>
        ) : (
          <ol className="mt-6 space-y-3">
            {filtered.map((move) => (
              <li key={move.id} className="ops-card rounded-2xl px-4 py-3">
                <p className="font-medium text-zinc-900">
                  {move.qty} × {move.name}
                </p>
                <p className="mt-1 text-sm text-zinc-600">
                  {locationLabel(move.from)} → {locationLabel(move.to)}
                  {move.note ? ` · ${move.note}` : ""}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  {move.barcode} · {new Date(move.at).toLocaleString()}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}
