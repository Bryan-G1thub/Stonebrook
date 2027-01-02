"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDashAuth } from "@/dash/auth";
import {
  formatMargin,
  formatPackCostLots,
  money,
  streamPackCosts,
  summarizeStream,
} from "@/dash/streamCalc";
import {
  addCost,
  addManualSale,
  deleteCost,
  deleteManualSale,
  moveOrder,
  refreshLiveOverlay,
  restoreStream,
  resumeEndedStream,
  setBreakPacks,
  setStreamEnd,
  setStreamStart,
  trashDaysLeft,
  toggleManualSale,
  updateCostAmount,
  watchStream,
} from "@/dash/streams";
import {
  allStreamOrders,
  downloadSpinsCsv,
} from "@/dash/exportSpins";
import { SPINS_PER_BREAK } from "@/dash/orderKind";
import { STREAM_IDLE_MINUTES } from "@/dash/streamIdle";
import { formatClock, formatStreamTitle, formatUptime } from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";
import { HostFilter } from "@/dash/HostPicker";
import { streamForHost, uniqueShiftHosts } from "@/dash/streamHosts";
import { type BreakStream } from "@/dash/streamTypes";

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
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  const [catchUpDraft, setCatchUpDraft] = useState("");
  const [endTimeOpen, setEndTimeOpen] = useState(false);
  const [endTimeDraft, setEndTimeDraft] = useState("");
  const [packDrafts, setPackDrafts] = useState<Record<string, string>>({});
  const [packSaving, setPackSaving] = useState(false);
  const breakDetailRef = useRef<HTMLElement | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [hostFilter, setHostFilter] = useState("");

  useEffect(() => {
    if (!stream || stream.status !== "live") return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [stream?.status, stream?.id]);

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

  const hostChoices = useMemo(
    () => uniqueShiftHosts(stream?.hostShifts || []),
    [stream],
  );
  const viewedStream = useMemo(
    () => (stream ? streamForHost(stream, hostFilter || null) : null),
    [stream, hostFilter],
  );
  const summary = useMemo(
    () => (viewedStream ? summarizeStream(viewedStream) : null),
    [viewedStream],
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
    () => (viewedStream ? streamPackCosts(viewedStream) : []),
    [viewedStream],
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
    if (!activeRound) {
      setPackDrafts({});
      return;
    }
    const next: Record<string, string> = {};
    for (const line of activeRound.costs.filter((item) => item.preset)) {
      const qty = Math.max(0, Number(line.qty) || 0);
      next[line.id] = qty > 0 ? String(qty) : "";
    }
    setPackDrafts(next);
  }, [activeRound?.id]);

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

  const title = stream ? formatStreamTitle(stream.start) : "";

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
            href="/turbo/streams"
            className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase"
          >
            ← Streams
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {title}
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
      <div className="mx-auto w-full max-w-7xl px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <Link
              href="/turbo/streams"
              className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase"
            >
              ← Streams
            </Link>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">
              Turbo TCG
            </h1>
            <p className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">
              {title}
            </p>
            <p className="mt-1 text-sm text-zinc-500">
              {live
                ? `Live · ${formatUptime(stream.start, now)}`
                : stream.autoEnded
                  ? `Auto-ended after ${STREAM_IDLE_MINUTES} min idle`
                  : "Ended"}
            </p>
            <HostFilter
              hosts={hostChoices}
              value={hostFilter}
              onChange={setHostFilter}
            />
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
            {live ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCatchUpDraft(toDatetimeLocalValue(stream.start));
                    setCatchUpOpen((open) => !open);
                  }}
                  className="ops-btn min-h-10 rounded-xl px-3 py-2 text-sm"
                >
                  Catch up
                </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void resumeEndedStream(stream.id)
                      .catch(() => setError("Couldn't resume that stream."))
                      .finally(() => setBusy(false));
                  }}
                  className="ops-btn min-h-10 rounded-xl px-3 py-2 text-sm"
                >
                  Resume
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEndTimeDraft(
                      toDatetimeLocalValue(stream.end || Date.now()),
                    );
                    setEndTimeOpen((open) => !open);
                  }}
                  className="ops-btn min-h-10 rounded-xl px-3 py-2 text-sm"
                >
                  End time
                </button>
              </>
            )}
            <ThemeToggle />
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

        {!live && endTimeOpen && (
          <section className="ops-card mt-4 rounded-3xl p-4">
            <p className="text-sm font-medium text-zinc-800">
              Stream end time
            </p>
            <p className="mt-1 text-sm text-zinc-500">
              If End was clicked late, set when the show actually stopped.
              Orders after that time come off this stream.
            </p>
            <label className="mt-3 block text-sm text-zinc-500">
              Stream ended
              <input
                type="datetime-local"
                value={endTimeDraft}
                onChange={(event) => setEndTimeDraft(event.target.value)}
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const parsed = new Date(endTimeDraft).getTime();
                if (!Number.isFinite(parsed) || parsed <= 0) {
                  setError("Check the end time.");
                  return;
                }
                if (parsed < stream.start) {
                  setError("End time can't be before the stream started.");
                  return;
                }
                if (parsed > Date.now() + 60_000) {
                  setError("End time can't be in the future.");
                  return;
                }
                setBusy(true);
                setError(null);
                try {
                  await setStreamEnd(stream.id, parsed);
                  setEndTimeOpen(false);
                } catch {
                  setError("Couldn't update end time.");
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-3 w-full rounded-2xl bg-zinc-900 py-3 text-sm font-medium text-white disabled:bg-zinc-300"
            >
              {busy ? "Updating…" : "Keep orders through this time"}
            </button>
          </section>
        )}

        {live && catchUpOpen && (
          <section className="ops-card mt-4 rounded-3xl p-4">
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

        <section className="ops-card mt-5 min-w-0 rounded-3xl p-4 sm:p-5">
          <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <p className="text-xs text-zinc-400 uppercase tracking-wide">
                Revenue
              </p>
              <p className="turbo-num mt-1 text-3xl text-zinc-900 sm:text-4xl">
                {money(summary.totals.rev)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-zinc-400 uppercase tracking-wide">
                Net profit
              </p>
              <p
                className={`turbo-num mt-1 text-2xl sm:text-3xl ${
                  summary.totals.net >= 0 ? "text-emerald-600" : "text-red-600"
                }`}
              >
                {money(summary.totals.net)}
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
              <div className="rounded-xl bg-zinc-50 px-3 py-2">
                <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                  Cost of goods
                </p>
                <p className="turbo-num mt-1 text-base">
                  {money(summary.totals.cost)}
                </p>
              </div>
              <div className="rounded-xl bg-zinc-50 px-3 py-2">
                <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                  Fees
                </p>
                <p className="turbo-num mt-1 text-base">
                  {money(summary.totals.fee)}
                </p>
              </div>
            </div>
            <div className="ml-auto text-right">
              <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                Margin
              </p>
              <p
                className={`turbo-num mt-1 text-2xl sm:text-3xl ${
                  summary.totals.net >= 0 ? "text-emerald-600" : "text-red-600"
                }`}
              >
                {formatMargin(summary.totals.net, summary.totals.rev)}
              </p>
            </div>
          </div>
          <div className="mt-4 border-t border-zinc-100 pt-3">
            <div className="max-w-xl">
            <div className="flex items-center gap-2 text-[11px] tracking-wide text-zinc-400 uppercase">
              <span className="min-w-0 flex-1">Cost of goods breakdown</span>
              <span className="w-12 text-right">Qty</span>
              <span className="w-20 text-right">Cost</span>
            </div>
            {packCostRows.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-400">
                No packs or promos counted yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {packCostRows.map((row) => (
                  <li
                    key={row.name}
                    className="flex min-w-0 items-baseline gap-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 text-zinc-800">
                      {row.name}
                      {row.lots.length > 0 ? (
                        <span className="mt-0.5 block text-xs tabular-nums text-zinc-400">
                          {formatPackCostLots(row.lots)}
                        </span>
                      ) : null}
                    </span>
                    <span className="w-12 shrink-0 text-right font-semibold tabular-nums text-zinc-900">
                      {row.qty || "—"}
                    </span>
                    <span className="w-20 shrink-0 text-right tabular-nums text-zinc-600">
                      {money(row.cost)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            </div>
          </div>
        </section>

        <nav
          aria-label="Breaks"
          className="sticky top-0 z-20 -mx-4 mt-4 overflow-x-auto px-4 py-2"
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
                  className={`min-h-11 shrink-0 rounded-full px-4 py-2 ${
                    selected ? "break-chip break-chip-active" : "break-chip"
                  }`}
                >
                  <span className="break-num text-2xl leading-none">{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="mt-4 grid min-w-0 gap-4">
          <section
            ref={breakDetailRef}
            className="ops-card min-w-0 scroll-mt-16 rounded-3xl p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="break-num text-3xl leading-none">
                  {activeRound.breakNumber != null
                    ? `#${activeRound.breakNumber}`
                    : activeRound.name}
                  {live && activeRound.id === lastRound.id ? (
                    <span className="ml-2 align-middle font-sans text-sm font-medium tracking-normal">
                      live
                    </span>
                  ) : null}
                </h2>
                <p className="mt-1 text-sm text-zinc-500">
                  {activeRound.n} paid spins
                  {activeRound.pending
                    ? ` · ${money(activeRound.pending)} pending`
                    : ""}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
                  Revenue
                </p>
                <p className="turbo-num mt-1 text-2xl text-zinc-900">
                  {money(activeRound.rev)}
                </p>
                <p className="mt-1 text-[11px] tracking-wide text-zinc-400 uppercase">
                  Net profit
                </p>
                <p
                  className={`turbo-num mt-1 text-xl ${
                    activeRound.net >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {money(activeRound.net)}
                  <span className="ml-1 text-xs font-normal text-zinc-400">
                    (after {money(activeRound.fee)} fees · {money(activeRound.cost)}{" "}
                    cost)
                  </span>
                </p>
                <p className="mt-1 text-[11px] tracking-wide text-zinc-400 uppercase">
                  Margin
                </p>
                <p
                  className={`turbo-num mt-1 text-xl ${
                    activeRound.net >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {formatMargin(activeRound.net, activeRound.rev)}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2 text-[11px] tracking-wide text-zinc-400 uppercase">
                <span className="min-w-0 flex-1">Packs used → FIFO cost</span>
                <span className="w-14 text-right">Qty</span>
                <span className="w-16 text-right">Total</span>
                <span className="w-6" aria-hidden />
              </div>
              {activeRound.costs.filter((line) => line.preset).length === 0 ? (
                <p className="text-sm text-zinc-400">
                  No packs on this break yet. Add them from the streamer hub
                  during the show, or after if counts were missed.
                </p>
              ) : (
                activeRound.costs
                  .filter((line) => line.preset)
                  .map((line) => {
                    const total = Math.max(0, Number(line.amount) || 0);
                    return (
                      <div key={line.id} className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {line.name}
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          value={packDrafts[line.id] ?? ""}
                          onChange={(event) =>
                            setPackDrafts((prev) => ({
                              ...prev,
                              [line.id]: event.target.value,
                            }))
                          }
                          className="w-14 rounded-lg border border-zinc-300 px-1.5 py-1.5 text-right text-sm outline-none focus:border-zinc-900"
                          placeholder="0"
                        />
                        <span className="w-16 text-right text-sm tabular-nums text-zinc-800">
                          {money(total)}
                        </span>
                        <span className="w-6" aria-hidden />
                      </div>
                    );
                  })
              )}
              {activeRound.costs.some((line) => line.preset) ? (
                <button
                  type="button"
                  disabled={packSaving || busy}
                  onClick={() => {
                    void (async () => {
                      setPackSaving(true);
                      setError(null);
                      try {
                        const packs: Record<string, number> = {};
                        for (const line of activeRound.costs.filter(
                          (item) => item.preset,
                        )) {
                          packs[line.id] = Math.max(
                            0,
                            Math.floor(Number(packDrafts[line.id]) || 0),
                          );
                        }
                        await setBreakPacks(stream.id, activeRound.id, packs);
                      } catch (err) {
                        setError(
                          err instanceof Error && err.message
                            ? err.message
                            : "Couldn't save pack counts.",
                        );
                      } finally {
                        setPackSaving(false);
                      }
                    })();
                  }}
                  className="mt-1 w-full rounded-xl bg-zinc-900 py-2.5 text-sm font-medium text-white disabled:bg-zinc-300"
                >
                  {packSaving ? "Saving…" : "Save packs"}
                </button>
              ) : null}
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
                            <span className="break-num mr-1 text-base text-zinc-500">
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
          </section>

          <section className="ops-card hidden min-w-0 rounded-3xl p-4 sm:p-5 lg:block">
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
                className="ops-btn rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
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
                    className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left ${
                      round.id === activeRound.id
                        ? "break-chip break-chip-active"
                        : "break-chip"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-num text-2xl leading-none">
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
                        className={`mt-1 text-xs ${
                          round.id === activeRound.id
                            ? "opacity-70"
                            : "text-zinc-400"
                        }`}
                      >
                        {round.giveaways.length
                          ? `${round.giveaways.length} giveaway · `
                          : ""}
                        {round.otherOrders.length
                          ? `${round.otherOrders.length} other · `
                          : ""}
                        net profit {money(round.net)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`text-[10px] uppercase tracking-wide ${
                          round.id === activeRound.id
                            ? "opacity-60"
                            : "text-zinc-400"
                        }`}
                      >
                        Revenue
                      </p>
                      <p
                        className="turbo-num text-lg"
                      >
                        {money(round.rev)}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>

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
              <section className="ops-card min-w-0 rounded-3xl p-4 sm:p-5">
                {giveaways.length > 0 ? (
                  <div>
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
                          className="min-w-0 rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-950"
                        >
                          <span className="block break-words font-medium">
                            {order.productName || order.buyer}
                          </span>
                          <span className="mt-0.5 block text-violet-700/70">
                            {money(order.amount)} · {formatClock(order.created)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {otherOrders.length > 0 ? (
                  <div className={giveaways.length > 0 ? "mt-5" : ""}>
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
                          className="min-w-0 rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-950"
                        >
                          <span className="block break-words font-medium">
                            {order.productName || order.buyer}
                          </span>
                          <span className="mt-0.5 block text-sky-700/70">
                            {money(order.amount)} · {formatClock(order.created)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>
            );
          })()}
        </div>
      </div>
    </main>
  );
}
