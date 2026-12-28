"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDashAuth } from "@/dash/auth";
import { money, streamPackCosts, summarizeStream } from "@/dash/streamCalc";
import {
  addCost,
  addManualSale,
  deleteCost,
  deleteManualSale,
  endStream,
  moveOrder,
  refreshLiveOverlay,
  restoreStream,
  setStreamStart,
  softDeleteStream,
  trashDaysLeft,
  toggleManualSale,
  updateCostAmount,
  updateFee,
  watchStream,
  watchTikTokStatus,
  type TikTokUiStatus,
} from "@/dash/streams";
import {
  allStreamOrders,
  downloadSpinsCsv,
} from "@/dash/exportSpins";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { STREAM_IDLE_MINUTES } from "@/dash/streamIdle";
import { type BreakStream } from "@/dash/streamTypes";
import BreakStockPicker from "./BreakStockPicker";

function toDatetimeLocalValue(ms: number) {
  const local = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export default function StreamBoard({ streamId }: { streamId: string }) {
  const { user, signOutUser } = useDashAuth();
  const [stream, setStream] = useState<BreakStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewRoundId, setViewRoundId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manualBuyer, setManualBuyer] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [costName, setCostName] = useState("");
  const [costAmount, setCostAmount] = useState("");
  const [tiktok, setTiktok] = useState<TikTokUiStatus | null>(null);
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  const [catchUpDraft, setCatchUpDraft] = useState("");
  const [packCostOpen, setPackCostOpen] = useState(false);
  const breakDetailRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!user) return;
    return watchStream(streamId,
      (next) => {
        setStream(next);
        setError(null);
      },
      (err) => {
        const code = "code" in err ? String(err.code) : "";
        setError(
          code === "permission-denied"
            ? "Firestore blocked. Publish rules for workspaces/*."
            : "Couldn't load stream.",
        );
      },
    );
  }, [user, streamId]);

  useEffect(() => {
    if (!user) return;
    void refreshLiveOverlay(streamId);
  }, [user, streamId]);

  useEffect(() => {
    if (!user) return;
    return watchTikTokStatus(setTiktok);
  }, [user]);

  // Hobby cron is daily only — while the board is open, poll TikTok every 15s.
  useEffect(() => {
    if (!user || !stream || stream.status !== "live" || stream.deletedAt) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const token = await user.getIdToken();
        await fetch("/api/tiktok/poll", {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        /* status line shows last poll result */
      }
    };

    void tick();
    const id = window.setInterval(() => {
      if (!cancelled) void tick();
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [user, stream?.status, stream?.id]);

  const summary = useMemo(
    () => (stream ? summarizeStream(stream) : null),
    [stream],
  );

  const boardRounds = useMemo(() => {
    if (!summary) return [];
    const hasBreaks = summary.rounds.some((round) => round.breakNumber != null);
    if (!hasBreaks) return summary.rounds;
    // Hide leftover placeholder "Round 1" once # breaks exist.
    return summary.rounds.filter((round) => round.breakNumber != null);
  }, [summary]);

  const lastRound = boardRounds[boardRounds.length - 1] ?? null;
  const activeRound =
    boardRounds.find((round) => round.id === viewRoundId) || lastRound;
  const packCostRows = useMemo(
    () => (stream ? streamPackCosts(stream) : []),
    [stream],
  );

  const selectRound = (roundId: string | null) => {
    setViewRoundId(roundId);
    window.requestAnimationFrame(() => {
      breakDetailRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  useEffect(() => {
    if (!stream || !activeRound) return;
    const rawRound = stream.rounds.find((round) => round.id === activeRound.id);
    // #region agent log
    fetch("http://127.0.0.1:7272/ingest/fa613cc3-6161-43d2-aa4a-8a2dbaf5b5b1", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Debug-Session-Id": "568b64",
      },
      body: JSON.stringify({
        sessionId: "568b64",
        hypothesisId: "A,C,E",
        location: "StreamBoard.tsx:activeRound",
        message: "dash round costs vs inventoryApplied",
        data: {
          streamId: stream.id,
          roundId: activeRound.id,
          breakNumber: activeRound.breakNumber ?? null,
          inventoryApplied: rawRound?.inventoryApplied ?? null,
          inventorySkus: rawRound?.inventorySkus ?? null,
          costs: (activeRound.costs || [])
            .filter((line) => line.preset)
            .map((line) => ({
              name: line.name,
              qty: line.qty ?? 0,
              amount: line.amount,
              fifo: !!line.fifo,
              fifoCostCents: line.fifoCostCents ?? null,
              barcode: line.barcode ?? null,
            })),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
  }, [stream, activeRound]);

  const roundsById = useMemo(() => {
    const map = new Map<
      string,
      { breakNumber?: number | null; name: string }
    >();
    for (const round of stream?.rounds || []) {
      map.set(round.id, {
        breakNumber: round.breakNumber,
        name: round.name,
      });
    }
    return map;
  }, [stream?.rounds]);

  useEffect(() => {
    if (!viewRoundId || !summary) return;
    const stillVisible = boardRounds.some((round) => round.id === viewRoundId);
    if (!stillVisible) setViewRoundId(null);
  }, [viewRoundId, boardRounds, summary]);

  if (!stream || !summary || !activeRound || !lastRound) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-400">
        {error || "Loading…"}
      </main>
    );
  }

  if (stream.deletedAt) {
    return (
      <main className="min-h-dvh bg-zinc-50 text-zinc-900">
        <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))]">
          <Link
            href="/dash/streams"
            className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase"
          >
            ← Streams
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {stream.name}
          </h1>
          <p className="mt-3 text-sm text-zinc-500">
            In Recently deleted · {trashDaysLeft(stream.deletedAt)}d left
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await restoreStream(stream.id);
              } catch {
                setError("Couldn't restore.");
                setBusy(false);
              }
            }}
            className="mt-6 w-full rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white disabled:bg-zinc-300"
          >
            {busy ? "Restoring…" : "Restore stream"}
          </button>
        </div>
      </main>
    );
  }

  const live = stream.status === "live";

  return (
    <main className="min-h-dvh overflow-x-hidden bg-zinc-50 text-zinc-900">
      <div className="mx-auto w-full max-w-5xl px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/dash/streams"
              className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase"
            >
              ← Streams
            </Link>
            <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight sm:text-3xl">
              {stream.name}
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              {live
                ? `Live · ends after ${STREAM_IDLE_MINUTES} min idle`
                : stream.autoEnded
                  ? `Auto-ended after ${STREAM_IDLE_MINUTES} min idle`
                  : "Ended"}{" "}
              · fee {summary.feePct}%
              {tiktok
                ? ` · TikTok ${tiktok.connected ? tiktok.lastPollMsg : "not connected"}`
                : ""}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
            {live && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCatchUpDraft(toDatetimeLocalValue(stream.start));
                    setCatchUpOpen((open) => !open);
                  }}
                  className="min-h-10 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm"
                >
                  Catch up
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await endStream(stream.id);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-10 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm"
                >
                  End
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const ok = window.confirm(
                  `Delete “${stream.name}”? It’ll sit in Recently deleted for 7 days.`,
                );
                if (!ok) return;
                setBusy(true);
                try {
                  await softDeleteStream(stream.id);
                } catch {
                  setError("Couldn't delete.");
                  setBusy(false);
                }
              }}
              className="min-h-10 rounded-xl px-3 py-2 text-sm text-red-600"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="min-h-10 rounded-lg px-3 py-2 text-sm text-zinc-500"
            >
              Sign out
            </button>
          </div>
        </div>

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        {(activeRound.duplicate ||
          summary.rounds.some((round) => round.duplicate)) && (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {activeRound.duplicateNote ||
              summary.rounds.find((round) => round.duplicate)?.duplicateNote ||
              "A break # looks reused — check the TikTok listing titles."}
          </p>
        )}

        {live && catchUpOpen && (
          <section className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="text-sm font-medium text-zinc-800">
              Catch up from earlier
            </p>
            <p className="mt-1 text-sm text-zinc-500">
              Set when the TikTok show actually started. Next poll pulls orders
              from then and builds break #s; enter costs after.
            </p>
            <label className="mt-3 block text-sm text-zinc-500">
              Stream started
              <input
                type="datetime-local"
                value={catchUpDraft}
                onChange={(event) => setCatchUpDraft(event.target.value)}
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const parsed = new Date(catchUpDraft).getTime();
                if (!Number.isFinite(parsed) || parsed <= 0) {
                  setError("Check the start time.");
                  return;
                }
                if (parsed > Date.now() + 60_000) {
                  setError("Start time can't be in the future.");
                  return;
                }
                setBusy(true);
                setError(null);
                try {
                  await setStreamStart(stream.id, parsed);
                  if (user) {
                    const token = await user.getIdToken();
                    await fetch("/api/tiktok/poll", {
                      headers: { Authorization: `Bearer ${token}` },
                    });
                  }
                  setCatchUpOpen(false);
                } catch {
                  setError("Couldn't update start time.");
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-3 w-full rounded-2xl bg-zinc-900 py-3 text-sm font-medium text-white disabled:bg-zinc-300"
            >
              {busy ? "Catching up…" : "Pull orders from this time"}
            </button>
          </section>
        )}

        <section className="mt-5 min-w-0 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
          <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <p className="text-xs text-zinc-400 uppercase tracking-wide">
                Sales (paid)
              </p>
              <p className="text-3xl font-semibold tabular-nums tracking-tight text-zinc-900 sm:text-4xl">
                {money(summary.totals.rev)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-zinc-400 uppercase tracking-wide">
                Net after fees + cost
              </p>
              <p
                className={`text-2xl font-semibold tabular-nums sm:text-3xl ${
                  summary.totals.net >= 0 ? "text-emerald-600" : "text-red-600"
                }`}
              >
                {money(summary.totals.net)}
              </p>
            </div>
            <label className="col-span-2 text-sm text-zinc-500 sm:col-span-1">
              Fee %
              <input
                type="number"
                inputMode="decimal"
                disabled={!live}
                defaultValue={summary.feePct}
                key={`fee-${summary.feePct}`}
                onBlur={(event) =>
                  void updateFee(stream.id, Number(event.target.value))
                }
                className="mt-1 block h-11 w-24 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base outline-none focus:border-zinc-900 disabled:bg-zinc-100"
              />
            </label>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-zinc-50 px-3 py-2">
              <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                Pending
              </p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">
                {money(summary.totals.pending)}
              </p>
            </div>
            <button
              type="button"
              aria-expanded={packCostOpen}
              onClick={() => setPackCostOpen((open) => !open)}
              className="rounded-xl bg-zinc-50 px-3 py-2 text-left"
            >
              <p className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 uppercase tracking-wide">
                Pack cost
                <span aria-hidden className="text-zinc-500">
                  {packCostOpen ? "▴" : "▾"}
                </span>
              </p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">
                {money(summary.totals.cost)}
              </p>
            </button>
            <div className="rounded-xl bg-zinc-50 px-3 py-2">
              <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                Fees
              </p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">
                {money(summary.totals.fee)}
              </p>
            </div>
            <div className="rounded-xl bg-zinc-50 px-3 py-2">
              <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                Failed
              </p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">
                {money(summary.totals.fail)}
              </p>
            </div>
          </div>
          {packCostOpen ? (
            <div className="mt-3 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2">
              {packCostRows.length === 0 ? (
                <p className="py-1 text-sm text-zinc-400">
                  No packs or promos counted yet.
                </p>
              ) : (
                <ul className="divide-y divide-zinc-200/80">
                  {packCostRows.map((row) => (
                    <li
                      key={row.name}
                      className="flex items-start justify-between gap-3 py-2 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-800">
                          {row.qty > 0 ? `${row.qty} × ` : ""}
                          {row.name}
                        </span>
                        {row.unit != null ? (
                          <span className="text-xs tabular-nums text-zinc-500">
                            @ {money(row.unit)}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-zinc-800">
                        {money(row.cost)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </section>

        <nav
          aria-label="Breaks"
          className="sticky top-0 z-20 -mx-4 mt-4 overflow-x-auto border-b border-zinc-200 bg-zinc-50/95 px-4 py-2 backdrop-blur"
        >
          <div className="flex gap-2 pb-0.5">
            {[...boardRounds].reverse().map((round) => {
              const selected = round.id === activeRound.id;
              const label =
                round.breakNumber != null
                  ? `#${round.breakNumber}`
                  : round.name;
              return (
                <button
                  key={round.id}
                  type="button"
                  onClick={() =>
                    selectRound(round.id === lastRound.id ? null : round.id)
                  }
                  className={`min-h-10 shrink-0 rounded-full px-3.5 py-2 text-sm font-medium ${
                    selected
                      ? "bg-zinc-900 text-white"
                      : "bg-white text-zinc-700 ring-1 ring-zinc-200"
                  }`}
                >
                  {label}
                  <span
                    className={`ml-1.5 text-xs font-normal ${
                      selected ? "text-white/60" : "text-zinc-400"
                    }`}
                  >
                    {round.n}/{SPINS_PER_BREAK}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="flex min-w-0 flex-col">
        <div className="order-1 mt-4 grid min-w-0 gap-4 lg:order-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <section
            ref={breakDetailRef}
            className="min-w-0 scroll-mt-16 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">
                  {activeRound.breakNumber != null
                    ? `#${activeRound.breakNumber}`
                    : activeRound.name}
                  {live && activeRound.id === lastRound.id ? " · live" : ""}
                </h2>
                <p className="mt-1 text-sm text-zinc-500">
                  {activeRound.n} paid spins
                  {activeRound.pending
                    ? ` · ${money(activeRound.pending)} pending`
                    : ""}
                  {activeRound.fail
                    ? ` · ${money(activeRound.fail)} failed`
                    : ""}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
                  Sales
                </p>
                <p className="text-2xl font-semibold tabular-nums text-zinc-900">
                  {money(activeRound.rev)}
                </p>
                <p className="mt-1 text-[11px] tracking-wide text-zinc-400 uppercase">
                  Net
                </p>
                <p
                  className={`text-lg font-semibold tabular-nums ${
                    activeRound.net >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {money(activeRound.net)}
                  <span className="ml-1 text-xs font-normal text-zinc-400">
                    (after {money(activeRound.fee)} fees · {money(activeRound.cost)}{" "}
                    cost)
                  </span>
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2 text-[11px] tracking-wide text-zinc-400 uppercase">
                <span className="min-w-0 flex-1">Streamer qty → cost</span>
                <span className="w-14 text-right">Qty</span>
                <span className="w-16 text-right">Total</span>
                <span className="w-6" aria-hidden />
              </div>
              {activeRound.costs.filter((line) => line.preset).length === 0 ? (
                <p className="text-sm text-zinc-400">
                  Add products from inventory above. Streamer qty shows up here.
                </p>
              ) : (
                activeRound.costs
                  .filter((line) => line.preset)
                  .map((line) => {
                    const qty = Math.max(0, Number(line.qty) || 0);
                    const total = Math.max(0, Number(line.amount) || 0);
                    return (
                      <div key={line.id} className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {line.name}
                        </span>
                        <span className="w-14 text-right text-sm tabular-nums text-zinc-600">
                          {qty || "—"}
                        </span>
                        <span className="w-16 text-right text-sm tabular-nums text-zinc-800">
                          {money(total)}
                        </span>
                        <span className="w-6" aria-hidden />
                      </div>
                    );
                  })
              )}
              {activeRound.costs
                .filter((line) => !line.preset)
                .map((line) => (
                  <div key={line.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {line.name}
                    </span>
                    <span className="w-14" aria-hidden />
                    <input
                      type="number"
                      inputMode="decimal"
                      disabled={!live}
                      defaultValue={line.amount || ""}
                      key={`${line.id}-${line.amount}`}
                      onBlur={(event) =>
                        void updateCostAmount(
                          stream.id,
                          activeRound.id,
                          line.id,
                          Number(event.target.value),
                        )
                      }
                      className="w-16 rounded-lg border border-zinc-300 px-1.5 py-1.5 text-right text-sm outline-none focus:border-zinc-900 disabled:bg-zinc-100"
                      placeholder="0"
                    />
                    {live ? (
                      <button
                        type="button"
                        onClick={() =>
                          void deleteCost(stream.id, activeRound.id, line.id)
                        }
                        className="w-6 px-1 text-sm text-zinc-400"
                      >
                        ✕
                      </button>
                    ) : (
                      <span className="w-6" aria-hidden />
                    )}
                  </div>
                ))}
              {live && (
                <div className="flex gap-2 pt-1">
                  <input
                    value={costName}
                    onChange={(event) => setCostName(event.target.value)}
                    placeholder="Other cost"
                    className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-2 py-1.5 text-sm outline-none focus:border-zinc-900"
                  />
                  <input
                    value={costAmount}
                    onChange={(event) => setCostAmount(event.target.value)}
                    placeholder="$"
                    inputMode="decimal"
                    className="w-20 rounded-lg border border-zinc-300 px-2 py-1.5 text-sm outline-none focus:border-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void addCost(
                        stream.id,
                        activeRound.id,
                        costName,
                        Number(costAmount),
                      ).then(() => {
                        setCostName("");
                        setCostAmount("");
                      });
                    }}
                    className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            <div className="mt-5 border-t border-zinc-100 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-3">
                  <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">
                    Spins
                  </p>
                  <p className="text-sm font-semibold tabular-nums text-zinc-800">
                    {activeRound.n} / {SPINS_PER_BREAK}
                    {activeRound.zeroN > 0 ? (
                      <span className="ml-2 text-xs font-medium text-zinc-400">
                        · {activeRound.zeroN} × $0
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={activeRound.n === 0}
                    onClick={() => {
                      const label =
                        activeRound.breakNumber != null
                          ? `break-${activeRound.breakNumber}`
                          : activeRound.name.replace(/\s+/g, "-").toLowerCase();
                      downloadSpinsCsv(
                        activeRound.orders,
                        `${stream.name}-${label}-spins.csv`,
                        roundsById,
                      );
                    }}
                    className="min-h-9 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 disabled:opacity-40"
                  >
                    This break
                  </button>
                  <button
                    type="button"
                    disabled={
                      summary.totals.rev <= 0 &&
                      summary.rounds.every((round) => round.n === 0)
                    }
                    onClick={() =>
                      downloadSpinsCsv(
                        allStreamOrders(stream),
                        `${stream.name}-all-spins.csv`,
                        roundsById,
                      )
                    }
                    className="min-h-9 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 disabled:opacity-40"
                  >
                    All spins
                  </button>
                </div>
              </div>
              <ul className="mt-2 max-h-[min(32rem,70dvh)] space-y-2 overflow-auto overscroll-contain lg:max-h-72">
                {activeRound.orders.length === 0 ? (
                  <li className="py-3 text-sm text-zinc-400">
                    No spins yet. Add a manual sale.
                  </li>
                ) : (
                  [...activeRound.orders].reverse().map((order) => {
                    const isZero =
                      order.status === "paid" && order.amount <= 0;
                    return (
                    <li
                      key={order.id}
                      className={`min-w-0 rounded-xl px-3 py-2.5 text-sm ${
                        isZero ? "bg-red-50/70" : "bg-zinc-50"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <span className="min-w-0 flex-1 break-words">
                          {order.breakNumber != null ? (
                            <span className="mr-1 font-medium tabular-nums text-zinc-500">
                              #{order.breakNumber}
                            </span>
                          ) : null}
                          {order.productName || order.buyer}
                          {order.manual ? (
                            <span className="text-zinc-400"> · manual</span>
                          ) : null}
                          {order.duplicate ? (
                            <span className="ml-1 text-[10px] font-medium uppercase text-amber-700">
                              Dup #
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {money(order.amount)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${
                            isZero
                              ? "bg-red-100 text-red-700"
                              : order.status === "paid"
                                ? "bg-emerald-50 text-emerald-700"
                                : order.status === "pending"
                                  ? "bg-amber-50 text-amber-700"
                                  : "bg-red-50 text-red-600"
                          }`}
                        >
                          {isZero ? "zero $" : order.status}
                        </span>
                        {live ? (
                          <select
                            value={order.roundId}
                            onChange={(event) =>
                              void moveOrder(stream.id,
                                order.id,
                                event.target.value,
                              )
                            }
                            className="ml-auto min-h-9 rounded-lg border border-zinc-300 bg-white px-2 py-1 text-xs"
                          >
                            {boardRounds.map((round) => (
                              <option key={round.id} value={round.id}>
                                {round.breakNumber != null
                                  ? `#${round.breakNumber}`
                                  : round.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        {order.manual && live && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void toggleManualSale(stream.id, order.id)
                              }
                              className="min-h-9 text-xs text-zinc-500"
                            >
                              {order.status === "paid" ? "Fail" : "Paid"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void deleteManualSale(stream.id, order.id)
                              }
                              className="min-h-9 px-1 text-xs text-zinc-400"
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                    );
                  })
                )}
              </ul>

              {live && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <input
                    value={manualBuyer}
                    onChange={(event) => setManualBuyer(event.target.value)}
                    placeholder="Buyer"
                    className="min-w-[8rem] flex-1 rounded-lg border border-zinc-300 px-2 py-1.5 text-sm outline-none focus:border-zinc-900"
                  />
                  <input
                    value={manualAmount}
                    onChange={(event) => setManualAmount(event.target.value)}
                    placeholder="$"
                    inputMode="decimal"
                    className="w-24 rounded-lg border border-zinc-300 px-2 py-1.5 text-sm outline-none focus:border-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void addManualSale(stream.id,
                        manualBuyer,
                        Number(manualAmount),
                        activeRound.id,
                      ).then(() => {
                        setManualBuyer("");
                        setManualAmount("");
                      });
                    }}
                    className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white"
                  >
                    Add sale
                  </button>
                </div>
              )}
            </div>

            {(() => {
              const giveaways = summary.rounds.flatMap(
                (round) => round.giveaways,
              );
              const otherOrders = summary.rounds.flatMap(
                (round) => round.otherOrders,
              );
              if (giveaways.length === 0 && otherOrders.length === 0) {
                return null;
              }
              return (
                <>
                  {giveaways.length > 0 ? (
                    <div className="mt-5 border-t border-zinc-100 pt-3">
                      <p className="text-xs font-medium tracking-wide text-violet-500/80 uppercase">
                        Giveaways · {giveaways.length}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Logged here only — not spins, not revenue.
                      </p>
                      <ul className="mt-2 max-h-40 space-y-1.5 overflow-auto">
                        {[...giveaways].reverse().map((order) => (
                          <li
                            key={order.id}
                            className="min-w-0 rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-950"
                          >
                            <span className="block break-words font-medium">
                              {order.productName || order.buyer}
                            </span>
                            <span className="mt-0.5 block text-violet-700/70">
                              {money(order.amount)} ·{" "}
                              {new Date(order.created).toLocaleTimeString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {otherOrders.length > 0 ? (
                    <div className="mt-5 border-t border-zinc-100 pt-3">
                      <p className="text-xs font-medium tracking-wide text-sky-600/80 uppercase">
                        Other orders · {otherOrders.length}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Shop listings with no break # — not spins, not revenue.
                      </p>
                      <ul className="mt-2 max-h-40 space-y-1.5 overflow-auto">
                        {[...otherOrders].reverse().map((order) => (
                          <li
                            key={order.id}
                            className="min-w-0 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-950"
                          >
                            <span className="block break-words font-medium">
                              {order.productName || order.buyer}
                            </span>
                            <span className="mt-0.5 block text-sky-700/70">
                              {money(order.amount)} ·{" "}
                              {new Date(order.created).toLocaleTimeString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              );
            })()}
          </section>

          <section className="hidden min-w-0 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5 lg:block">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">Breaks</h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Auto from listing # — skips are fine.
                </p>
              </div>
              <button
                type="button"
                disabled={summary.totals.rev <= 0 && summary.rounds.every((r) => r.n === 0)}
                onClick={() =>
                  downloadSpinsCsv(
                    allStreamOrders(stream),
                    `${stream.name}-all-spins.csv`,
                    roundsById,
                  )
                }
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 disabled:opacity-40"
              >
                Download all spins
              </button>
            </div>
            <ul className="mt-3 space-y-2">
              {[...boardRounds].reverse().map((round) => (
                <li key={round.id}>
                  <button
                    type="button"
                    onClick={() =>
                      selectRound(round.id === lastRound.id ? null : round.id)
                    }
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left ${
                      round.id === activeRound.id
                        ? "bg-zinc-900 text-white"
                        : "bg-zinc-50 text-zinc-900"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {round.breakNumber != null
                          ? `#${round.breakNumber}`
                          : round.name}
                        {round.duplicate ? (
                          <span
                            className={`ml-2 text-[10px] font-medium uppercase ${
                              round.id === activeRound.id
                                ? "text-amber-300"
                                : "text-amber-700"
                            }`}
                          >
                            Dup #
                          </span>
                        ) : null}
                      </p>
                      <p
                        className={`text-xs ${
                          round.id === activeRound.id
                            ? "text-white/60"
                            : "text-zinc-400"
                        }`}
                      >
                        {round.n}/{SPINS_PER_BREAK} spins
                        {round.giveaways.length
                          ? ` · ${round.giveaways.length} giveaway`
                          : ""}
                        {round.otherOrders.length
                          ? ` · ${round.otherOrders.length} other`
                          : ""}
                        {" · "}
                        net {money(round.net)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`text-[10px] uppercase tracking-wide ${
                          round.id === activeRound.id
                            ? "text-white/50"
                            : "text-zinc-400"
                        }`}
                      >
                        Sales
                      </p>
                      <p
                        className={`font-semibold tabular-nums ${
                          round.id === activeRound.id
                            ? "text-white"
                            : "text-zinc-900"
                        }`}
                      >
                        {money(round.rev)}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="order-2 lg:order-1">
        <BreakStockPicker
          streamId={stream.id}
          roundId={activeRound.id}
          costs={activeRound.costs}
          live={live}
        />
        </div>
        </div>
      </div>
    </main>
  );
}
