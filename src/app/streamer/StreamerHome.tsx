"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { money } from "@/dash/streamCalc";

type PackRow = { key: string; name: string; qty: number };

type BreakRow = {
  id: string;
  label: string;
  breakNumber: number | null;
  sales: number;
  spins: number;
  packs: PackRow[];
  duplicate: boolean;
  duplicateNote: string | null;
  upcoming?: boolean;
};

type RippedRow = { name: string; qty: number };

type StreamView = {
  streamId: string;
  liveBreakId?: string | null;
  name: string;
  status: string;
  start: number;
  end: number | null;
  salesTotal: number;
  spinsTotal: number;
  breakCount: number;
  packsRipped: number;
  ripped: RippedRow[];
  spinsPerBreak: number;
  breaks: BreakRow[];
};

type WeekStats = {
  start: number;
  sales: number;
  streams: number;
  breaks: number;
  spins: number;
  packsRipped: number;
  ripped: RippedRow[];
};

function rippedPacks(packs: PackRow[]) {
  return packs.filter((pack) => pack.qty > 0);
}

function RippedList({
  rows,
  empty,
}: {
  rows: RippedRow[];
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="mt-2 text-sm text-zinc-500">{empty}</p>;
  }
  return (
    <ul className="mt-2 space-y-1.5">
      {rows.map((pack) => (
        <li
          key={pack.name}
          className="flex items-center justify-between gap-3 text-sm"
        >
          <span className="min-w-0 truncate text-zinc-300">{pack.name}</span>
          <span className="tabular-nums text-zinc-100">{pack.qty}</span>
        </li>
      ))}
    </ul>
  );
}

function formatWhen(start: number, end: number | null) {
  const startLabel = new Date(start).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  if (!end) return startLabel;
  return `${startLabel} → ${new Date(end).toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

export default function StreamerHome() {
  const search = useSearchParams();
  const key = search.get("key") || "";
  const [stream, setStream] = useState<StreamView | null>(null);
  const [week, setWeek] = useState<WeekStats | null>(null);
  const [past, setPast] = useState<StreamView[]>([]);
  const [openPastId, setOpenPastId] = useState<string | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    {},
  );
  const [savingId, setSavingId] = useState<string | null>(null);
  const upcomingRef = useRef<BreakRow | null>(null);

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
        week?: WeekStats;
        past?: StreamView[];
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
      setWeek(data.week || null);
      setPast(data.past || []);
      if (data.stream) {
        const before = upcomingRef.current;
        upcomingRef.current =
          data.stream.breaks.find((row) => row.upcoming) || null;
        setDrafts((prev) => {
          const next = { ...prev };
          for (const row of data.stream!.breaks) {
            const packDraft = { ...(next[row.id] || {}) };
            // Carry unsaved counts over when the up-next break goes live.
            const carried =
              before && !row.upcoming && row.breakNumber === before.breakNumber
                ? prev[before.id]
                : undefined;
            for (const pack of row.packs) {
              const packKey = pack.key || pack.name;
              if (packDraft[packKey] == null) {
                const source = carried
                  ? before!.packs.find((item) => item.name === pack.name)
                  : undefined;
                const typed = source ? carried![source.key || source.name] : undefined;
                packDraft[packKey] =
                  typed || (pack.qty > 0 ? String(pack.qty) : "");
              }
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
    const row = stream.breaks.find((item) => item.id === roundId);
    const packs: Record<string, number> = {};
    for (const pack of row?.packs || []) {
      const packKey = pack.key || pack.name;
      packs[packKey] = Math.max(0, Math.floor(Number(draft[packKey]) || 0));
    }
    setSavingId(roundId);
    setError(null);
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        hypothesisId: "D",
        location: "StreamerHome.tsx:savePacks",
        message: "streamer save packs payload",
        data: { roundId, packs, savingId },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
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
        upcomingRef.current =
          data.stream.breaks.find((b) => b.upcoming) || null;
        const saved =
          data.stream.breaks.find((b) => b.id === roundId) ||
          (row?.upcoming
            ? data.stream.breaks.find((b) => b.breakNumber === row.breakNumber)
            : undefined);
        setDrafts((prev) => {
          const next = { ...prev };
          for (const item of data.stream!.breaks) {
            const packDraft: Record<string, string> =
              item.id === saved?.id ? {} : { ...(next[item.id] || {}) };
            for (const pack of item.packs) {
              const packKey = pack.key || pack.name;
              if (packDraft[packKey] == null) {
                packDraft[packKey] = pack.qty > 0 ? String(pack.qty) : "";
              }
            }
            next[item.id] = packDraft;
          }
          return next;
        });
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

        {error && (
          <p className="mt-4 rounded-xl bg-red-950/80 px-4 py-3 text-sm text-red-200">
            {error}
          </p>
        )}

        {week && (
          <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
            <p className="text-xs tracking-wide text-zinc-500 uppercase">
              This week
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
              {money(week.sales)}
            </p>
            <p className="mt-2 text-sm text-zinc-400">
              {week.streams} stream{week.streams === 1 ? "" : "s"}
              {" · "}
              {week.breaks} break{week.breaks === 1 ? "" : "s"}
              {" · "}
              {week.spins} spin{week.spins === 1 ? "" : "s"}
              {" · "}
              {week.packsRipped || 0} ripped
            </p>
            <p className="mt-4 text-xs tracking-wide text-zinc-500 uppercase">
              Ripped this week
            </p>
            <RippedList
              rows={week.ripped || []}
              empty="No pack counts saved this week."
            />
          </section>
        )}

        {live === false && !error && (
          <p className="mt-5 text-sm text-zinc-500">
            Nothing live right now. Past streams and this week’s sales stay
            here.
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
              <p className="mt-4 text-xs tracking-wide text-zinc-500 uppercase">
                Ripped
              </p>
              <RippedList
                rows={stream.ripped || []}
                empty="No packs counted yet."
              />
            </section>

            <ul className="mt-5 space-y-3">
              {stream.breaks.length === 0 ? (
                <li className="rounded-2xl border border-dashed border-zinc-800 px-4 py-8 text-center text-sm text-zinc-500">
                  Waiting for break # orders…
                </li>
              ) : (
                stream.breaks.map((row) => {
                  const current = live === true && row.id === stream.liveBreakId;
                  return (
                  <li
                    key={row.id}
                    aria-current={current ? "true" : undefined}
                    className={`rounded-2xl border p-4 ${
                      current
                        ? "border-white bg-white text-zinc-950 shadow-[0_0_28px_rgba(255,255,255,0.55)]"
                        : row.upcoming
                          ? "border-dashed border-zinc-600 bg-zinc-950"
                          : row.duplicate
                            ? "border-amber-700/80 bg-amber-950/40"
                            : "border-zinc-800 bg-zinc-900/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        {current ? (
                          <p className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white uppercase">
                            <span className="size-1.5 animate-pulse rounded-full bg-white" />
                            Live now
                          </p>
                        ) : row.upcoming ? (
                          <p className="mb-1 inline-flex rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-zinc-200 uppercase">
                            Up next
                          </p>
                        ) : null}
                        <p className="text-2xl font-semibold tabular-nums tracking-tight">
                          {row.label}
                        </p>
                        <p className={`mt-1 text-sm ${current ? "text-zinc-600" : "text-zinc-400"}`}>
                          {row.upcoming
                            ? "Waiting for orders. Packs count once this break starts."
                            : `${row.spins}/${stream.spinsPerBreak} spins`}
                        </p>
                      </div>
                      {row.upcoming ? null : (
                        <div className="text-right">
                          <p className="text-[11px] tracking-wide text-zinc-500 uppercase">
                            Sales
                          </p>
                          <p className="text-xl font-semibold tabular-nums">
                            {money(row.sales)}
                          </p>
                        </div>
                      )}
                    </div>

                    {row.duplicate && (
                      <p
                        className={`mt-3 rounded-xl px-3 py-2 text-sm ${
                          current
                            ? "bg-amber-100 text-amber-900"
                            : "bg-amber-900/50 text-amber-100"
                        }`}
                      >
                        {row.duplicateNote ||
                          "This break # looks duplicated — check with the team."}
                      </p>
                    )}

                    <div className="mt-4 space-y-2">
                      <p className="text-xs tracking-wide text-zinc-500 uppercase">
                        What you’re running
                      </p>
                      {row.packs.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                          Team hasn’t added packs to this break yet.
                        </p>
                      ) : (
                        row.packs.map((pack) => {
                          const packKey = pack.key || pack.name;
                          return (
                            <label
                              key={packKey}
                              className={`flex items-center gap-3 text-sm ${
                                current ? "text-zinc-800" : "text-zinc-300"
                              }`}
                            >
                              <span className="min-w-0 flex-1 leading-snug">
                                {pack.name}
                              </span>
                              <input
                                inputMode="numeric"
                                value={drafts[row.id]?.[packKey] ?? ""}
                                onChange={(event) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [row.id]: {
                                      ...(prev[row.id] || {}),
                                      [packKey]: event.target.value,
                                    },
                                  }))
                                }
                                placeholder="0"
                                className={`w-20 rounded-xl border px-3 py-2 text-right text-base tabular-nums outline-none ${
                                  current
                                    ? "border-zinc-300 bg-zinc-50 text-zinc-950 focus:border-zinc-900"
                                    : "border-zinc-700 bg-zinc-950 text-zinc-50 focus:border-zinc-400"
                                }`}
                              />
                            </label>
                          );
                        })
                      )}
                      {row.packs.length > 0 && (
                        <button
                          type="button"
                          disabled={savingId === row.id}
                          onClick={() => void savePacks(row.id)}
                          className={`mt-2 w-full rounded-xl py-3 text-sm font-medium disabled:opacity-50 ${
                            current
                              ? "bg-zinc-950 text-white"
                              : "bg-zinc-100 text-zinc-900"
                          }`}
                        >
                          {savingId === row.id ? "Saving…" : "Save packs"}
                        </button>
                      )}
                    </div>
                  </li>
                  );
                })
              )}
            </ul>
          </>
        )}

        {!error && (live !== null || past.length > 0) && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-zinc-400">Past streams</h2>
            {past.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500">No past streams yet.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {past.map((row) => {
                  const open = openPastId === row.streamId;
                  return (
                    <li
                      key={row.streamId}
                      className="rounded-2xl border border-zinc-800 bg-zinc-900/80"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenPastId(open ? null : row.streamId)
                        }
                        className="flex w-full items-start justify-between gap-3 p-4 text-left"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-lg font-semibold">
                            {row.name}
                          </p>
                          <p className="mt-1 text-xs text-zinc-500">
                            {formatWhen(row.start, row.end)}
                            {" · "}
                            {row.breakCount || row.breaks.length} break
                            {(row.breakCount || row.breaks.length) === 1
                              ? ""
                              : "s"}
                            {" · "}
                            {row.spinsTotal} spins
                            {" · "}
                            {row.packsRipped || 0} ripped
                          </p>
                        </div>
                        <p className="shrink-0 text-lg font-semibold tabular-nums">
                          {money(row.salesTotal)}
                        </p>
                      </button>
                      {open ? (
                        <div className="space-y-4 border-t border-zinc-800 px-4 py-3">
                          <div>
                            <p className="text-xs tracking-wide text-zinc-500 uppercase">
                              Ripped this stream
                            </p>
                            <RippedList
                              rows={row.ripped || []}
                              empty="No packs counted on this stream."
                            />
                          </div>
                          <ul className="space-y-3">
                            {row.breaks.map((breakRow) => {
                              const ripped = rippedPacks(breakRow.packs);
                              return (
                                <li
                                  key={breakRow.id}
                                  className="rounded-xl bg-zinc-950/70 px-3 py-3"
                                >
                                  <div className="flex items-center justify-between gap-3 text-sm">
                                    <span className="text-zinc-300">
                                      {breakRow.label}
                                      <span className="ml-2 text-zinc-500">
                                        {breakRow.spins}/{row.spinsPerBreak}
                                      </span>
                                    </span>
                                    <span className="tabular-nums text-zinc-100">
                                      {money(breakRow.sales)}
                                    </span>
                                  </div>
                                  {ripped.length === 0 ? (
                                    <p className="mt-2 text-xs text-zinc-500">
                                      No packs counted.
                                    </p>
                                  ) : (
                                    <ul className="mt-2 space-y-1">
                                      {ripped.map((pack) => (
                                        <li
                                          key={pack.key || pack.name}
                                          className="flex items-center justify-between gap-3 text-xs"
                                        >
                                          <span className="min-w-0 truncate text-zinc-400">
                                            {pack.name}
                                          </span>
                                          <span className="tabular-nums text-zinc-200">
                                            {pack.qty}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
