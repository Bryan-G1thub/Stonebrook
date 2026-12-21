"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { money } from "@/dash/streamCalc";

type PackRow = { name: string; qty: number };

type BreakRow = {
  id: string;
  label: string;
  breakNumber: number | null;
  sales: number;
  spins: number;
  packs: PackRow[];
  duplicate: boolean;
  duplicateNote: string | null;
};

type StreamView = {
  streamId: string;
  name: string;
  status: string;
  salesTotal: number;
  spinsPerBreak: number;
  packNames: string[];
  breaks: BreakRow[];
};

export default function StreamerHome() {
  const search = useSearchParams();
  const key = search.get("key") || "";
  const [stream, setStream] = useState<StreamView | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    {},
  );
  const [savingId, setSavingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!key) {
      setError("Open this page from the streamer link (needs ?key=…).");
      setLive(false);
      return;
    }
    try {
      const res = await fetch(
        `/api/streamer/live?key=${encodeURIComponent(key)}`,
      );
      const data = (await res.json()) as {
        live?: boolean;
        stream?: StreamView | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Couldn't load.");
        setLive(false);
        return;
      }
      setError(null);
      setLive(Boolean(data.live));
      setStream(data.stream || null);
      if (data.stream) {
        setDrafts((prev) => {
          const next = { ...prev };
          for (const row of data.stream!.breaks) {
            if (next[row.id]) continue;
            const packDraft: Record<string, string> = {};
            for (const pack of row.packs) {
              packDraft[pack.name] = pack.qty > 0 ? String(pack.qty) : "";
            }
            next[row.id] = packDraft;
          }
          return next;
        });
      }
    } catch {
      setError("Couldn't reach the server.");
      setLive(false);
    }
  }, [key]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const savePacks = async (roundId: string) => {
    if (!key || savingId || !stream) return;
    const draft = drafts[roundId] || {};
    const packs: Record<string, number> = {};
    for (const name of stream.packNames) {
      packs[name] = Math.max(0, Math.floor(Number(draft[name]) || 0));
    }
    setSavingId(roundId);
    setError(null);
    try {
      const res = await fetch("/api/streamer/cost", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key, roundId, packs }),
      });
      const data = (await res.json()) as {
        stream?: StreamView;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Save failed.");
        return;
      }
      if (data.stream) {
        setStream(data.stream);
        setLive(true);
        const row = data.stream.breaks.find((b) => b.id === roundId);
        if (row) {
          const packDraft: Record<string, string> = {};
          for (const pack of row.packs) {
            packDraft[pack.name] = pack.qty > 0 ? String(pack.qty) : "";
          }
          setDrafts((prev) => ({ ...prev, [roundId]: packDraft }));
        }
      }
    } catch {
      setError("Save failed.");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <main className="min-h-dvh bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
          Streamer hub
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          Your breaks
        </h1>
        <p className="mt-2 text-sm leading-6 text-zinc-400">
          Sales only (before fees). Enter how many of each pack / promo you put
          into the break. Bookmark this link — no login.
        </p>

        {error && (
          <p className="mt-4 rounded-xl bg-red-950/80 px-4 py-3 text-sm text-red-200">
            {error}
          </p>
        )}

        {live === false && !error && (
          <p className="mt-8 text-center text-sm text-zinc-500">
            No live stream yet. Wait for the team to start one.
          </p>
        )}

        {stream && (
          <>
            <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
              <p className="text-xs tracking-wide text-emerald-400 uppercase">
                Live
              </p>
              <h2 className="mt-1 text-xl font-semibold">{stream.name}</h2>
              <p className="mt-3 text-xs tracking-wide text-zinc-500 uppercase">
                Sales total
              </p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
                {money(stream.salesTotal)}
              </p>
            </section>

            <ul className="mt-5 space-y-3">
              {stream.breaks.length === 0 ? (
                <li className="rounded-2xl border border-dashed border-zinc-800 px-4 py-8 text-center text-sm text-zinc-500">
                  Waiting for break # orders…
                </li>
              ) : (
                stream.breaks.map((row) => (
                  <li
                    key={row.id}
                    className={`rounded-2xl border p-4 ${
                      row.duplicate
                        ? "border-amber-700/80 bg-amber-950/40"
                        : "border-zinc-800 bg-zinc-900/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-2xl font-semibold tabular-nums tracking-tight">
                          {row.label}
                        </p>
                        <p className="mt-1 text-sm text-zinc-400">
                          {row.spins}/{stream.spinsPerBreak} spins
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] tracking-wide text-zinc-500 uppercase">
                          Sales
                        </p>
                        <p className="text-xl font-semibold tabular-nums">
                          {money(row.sales)}
                        </p>
                      </div>
                    </div>

                    {row.duplicate && (
                      <p className="mt-3 rounded-xl bg-amber-900/50 px-3 py-2 text-sm text-amber-100">
                        {row.duplicateNote ||
                          "This break # looks duplicated — check with the team."}
                      </p>
                    )}

                    <div className="mt-4 space-y-2">
                      <p className="text-xs tracking-wide text-zinc-500 uppercase">
                        What you’re running
                      </p>
                      {(drafts[row.id]
                        ? stream.packNames
                        : row.packs.map((p) => p.name)
                      ).map((name) => (
                        <label
                          key={name}
                          className="flex items-center gap-3 text-sm text-zinc-300"
                        >
                          <span className="min-w-0 flex-1 leading-snug">
                            {name}
                          </span>
                          <input
                            inputMode="numeric"
                            value={drafts[row.id]?.[name] ?? ""}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.id]: {
                                  ...(prev[row.id] || {}),
                                  [name]: event.target.value,
                                },
                              }))
                            }
                            placeholder="0"
                            className="w-20 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-right text-base tabular-nums text-zinc-50 outline-none focus:border-zinc-400"
                          />
                        </label>
                      ))}
                      <button
                        type="button"
                        disabled={savingId === row.id}
                        onClick={() => void savePacks(row.id)}
                        className="mt-2 w-full rounded-xl bg-zinc-100 py-3 text-sm font-medium text-zinc-900 disabled:opacity-50"
                      >
                        {savingId === row.id ? "Saving…" : "Save packs"}
                      </button>
                    </div>
                  </li>
                ))
              )}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
