"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { signOut } from "firebase/auth";
import { ThemeToggle } from "@/dash/theme";
import { inventoryAuth } from "@/turbo-inventory/firebase";
import { formatCents } from "@/turbo-inventory/money";
import {
  formatSoldClock,
  formatSoldDay,
  groupSoldTimeline,
} from "@/turbo-inventory/soldGroups";
import type { InventoryDatabase, Sale } from "@/turbo-inventory/types";
import InventoryNav from "./InventoryNav";

function saleMatches(sale: Sale, name: string, query: string) {
  return (
    name.toLowerCase().includes(query) ||
    sale.barcode.toLowerCase().includes(query) ||
    sale.stream.toLowerCase().includes(query) ||
    (sale.channel || "").toLowerCase().includes(query) ||
    (sale.breakLabel || "").toLowerCase().includes(query) ||
    (sale.note || "").toLowerCase().includes(query)
  );
}

export default function SoldHistory({
  database,
  latestId,
  onUndo,
}: {
  database: InventoryDatabase;
  latestId?: string;
  onUndo: () => void;
}) {
  const [query, setQuery] = useState("");
  const nameFor = (barcode: string) =>
    database.products.find((product) => product.barcode === barcode)?.name ||
    barcode;

  const filteredSales = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return database.sales;
    return database.sales.filter((sale) => {
      const name =
        database.products.find((product) => product.barcode === sale.barcode)
          ?.name || sale.barcode;
      return saleMatches(sale, name, q);
    });
  }, [database.products, database.sales, query]);

  const days = useMemo(() => groupSoldTimeline(filteredSales), [filteredSales]);
  const units = filteredSales.length;
  const costCents = filteredSales.reduce(
    (sum, sale) => sum + sale.unitCostCents,
    0,
  );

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
              Sold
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

        <InventoryNav current="sold" />

        <dl className="mt-8 grid gap-3 sm:grid-cols-2 md:max-w-lg">
          <div className="ops-card rounded-3xl p-4">
            <dt className="text-[11px] tracking-[0.16em] text-zinc-500 uppercase">
              Units sold
            </dt>
            <dd className="turbo-num mt-2 text-3xl text-zinc-900">{units}</dd>
          </div>
          <div className="ops-card rounded-3xl p-4">
            <dt className="text-[11px] tracking-[0.16em] text-zinc-500 uppercase">
              Cost of goods
            </dt>
            <dd className="turbo-num mt-2 text-3xl text-zinc-900">
              {formatCents(costCents)}
            </dd>
          </div>
        </dl>

        {database.sales.length > 0 ? (
          <label className="mt-5 block">
            <span className="sr-only">Search sold items</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search product, channel, or break"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="inv-search w-full rounded-2xl px-4 py-3 text-base outline-none"
            />
          </label>
        ) : null}

        {database.sales.length === 0 ? (
          <p className="mt-16 text-center text-sm text-zinc-500">
            Nothing sold yet.
          </p>
        ) : days.length === 0 ? (
          <p className="mt-8 text-center text-sm text-zinc-500">
            No sold items match “{query.trim()}”.
          </p>
        ) : (
          <ol className="mt-8 space-y-8">
            {days.map((day) => (
              <li key={day.key}>
                <h2 className="text-sm font-medium tracking-[0.16em] text-zinc-500 uppercase">
                  {formatSoldDay(day.soldAt)}
                </h2>
                <ol className="mt-3 space-y-3">
                  {day.moments.map((moment) => {
                    const channels = [
                      ...new Set(moment.lines.map((line) => line.channel)),
                    ];
                    return (
                      <li
                        key={moment.key}
                        className="ops-card rounded-3xl p-4 sm:p-5"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="turbo-num text-xl text-zinc-900">
                            {formatSoldClock(moment.soldAt)}
                          </p>
                          <p className="text-sm text-zinc-500">
                            {channels.join(" · ")}
                          </p>
                        </div>
                        <ul className="mt-3 space-y-3">
                          {moment.lines.map((line) => (
                            <li
                              key={line.key}
                              className="flex items-start justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-zinc-900">
                                  <span className="turbo-num">{line.qty}</span>
                                  {" × "}
                                  {nameFor(line.barcode)}
                                </p>
                                <p className="mt-0.5 text-sm text-zinc-500">
                                  {channels.length > 1 ? `${line.channel} · ` : ""}
                                  {line.usedFor}
                                  {` · ${formatCents(line.costCents)}`}
                                </p>
                              </div>
                              {latestId && line.saleIds.includes(latestId) ? (
                                <button
                                  type="button"
                                  onClick={onUndo}
                                  className="shrink-0 px-2 py-1 text-sm text-zinc-500 underline"
                                >
                                  Undo
                                </button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ol>
        )}
      </div>
    </main>
  );
}
