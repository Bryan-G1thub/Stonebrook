"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { DashAuthGate, useDashAuth } from "@/dash/auth";
import { formatMargin, money } from "@/dash/streamCalc";
import {
  formatClock,
  formatStreamDate,
  formatStreamTitle,
  formatUptime,
} from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";
import {
  listStreamBuckets,
  restoreStream,
  trashDaysLeft,
  watchTikTok2Board,
  watchTikTokChannels,
  type StreamSummary,
  type TikTok2Board,
  type TikTokChannelUiStatus,
  type TikTokUiStatus,
} from "@/dash/streams";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const CHANNELS = ["Turbo TCG", "Turbo TCG Auctions"] as const;

type CalendarView = "week" | "month";

function breakCount(stream: StreamSummary) {
  return stream.rounds.filter((round) => round.breakNumber != null).length;
}

function spinCount(stream: StreamSummary) {
  return stream.rounds.reduce((sum, round) => sum + round.n, 0);
}

function sameDay(start: number, date: Date) {
  const value = new Date(start);
  return (
    value.getFullYear() === date.getFullYear() &&
    value.getMonth() === date.getMonth() &&
    value.getDate() === date.getDate()
  );
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Monday-start week, matching a traditional work-week calendar. */
function startOfWeek(date: Date) {
  const day = startOfDay(date);
  const weekday = day.getDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  return addDays(day, offset);
}

function monthLabel(year: number, month: number) {
  return new Date(year, month, 1).toLocaleString(undefined, {
    month: "long",
    year: "numeric",
  });
}

function weekLabel(weekStart: Date) {
  const weekEnd = addDays(weekStart, 6);
  const start = `${weekStart.getMonth() + 1}/${weekStart.getDate()}`;
  const end = `${weekEnd.getMonth() + 1}/${weekEnd.getDate()}/${weekEnd.getFullYear()}`;
  return `${start} – ${end}`;
}

function monthGrid(year: number, month: number) {
  const first = new Date(year, month, 1);
  const gridStart = startOfWeek(first);
  const cells: Date[] = [];
  for (let i = 0; i < 42; i += 1) cells.push(addDays(gridStart, i));
  const last = cells[cells.length - 1];
  if (last.getMonth() !== month && cells[35].getMonth() !== month) {
    return cells.slice(0, 35);
  }
  return cells;
}

function overview(streams: StreamSummary[]) {
  return {
    streams: streams.length,
    sales: streams.reduce((sum, stream) => sum + stream.totals.rev, 0),
    net: streams.reduce((sum, stream) => sum + stream.totals.net, 0),
    breaks: streams.reduce((sum, stream) => sum + breakCount(stream), 0),
    spins: streams.reduce((sum, stream) => sum + spinCount(stream), 0),
  };
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="cal-metric rounded-2xl px-4 py-4">
      <p className="text-[11px] tracking-[0.14em] text-zinc-500 uppercase">
        {label}
      </p>
      <p className="turbo-num mt-2 text-2xl">
        {value}
      </p>
    </div>
  );
}

function DayCell({
  date,
  streams,
  now,
  muted,
  compact,
}: {
  date: Date;
  streams: StreamSummary[];
  now: number;
  muted?: boolean;
  compact?: boolean;
}) {
  const today = sameDay(Date.now(), date);
  return (
    <div
      className={`cal-day ${compact ? "cal-day-compact" : ""} ${
        today ? "cal-day-today" : ""
      } ${muted ? "opacity-40" : ""}`}
    >
      <p className={`cal-day-num ${compact ? "text-sm" : "text-base"}`}>
        {date.getDate()}
      </p>
      {streams.map((stream) => {
        const live = stream.status === "live";
        const uptime = formatUptime(
          stream.start,
          live ? now : stream.end || now,
        );
        return (
          <Link
            key={stream.id}
            href={`/turbo/streams/${stream.id}`}
            className="cal-stream"
          >
            <p className={`font-medium leading-tight text-zinc-900 ${compact ? "text-[10px] sm:text-sm" : "text-[11px] sm:text-sm"}`}>
              {formatClock(stream.start)}
              {live ? " · Live" : ""}
            </p>
            <p className={`mt-0.5 leading-tight text-zinc-500 ${compact ? "text-[10px] sm:text-xs" : "text-[11px] sm:text-xs"}`}>
              {uptime}
            </p>
            <p className={`turbo-num mt-1 text-zinc-900 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"}`}>
              {money(stream.totals.rev)}
            </p>
            <p
              className={`turbo-num mt-0.5 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"} ${
                stream.totals.net >= 0 ? "text-emerald-700" : "text-red-600"
              }`}
            >
              {money(stream.totals.net)}
            </p>
            <p
              className={`turbo-num mt-0.5 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"} ${
                stream.totals.net >= 0 ? "text-emerald-700" : "text-red-600"
              }`}
            >
              {formatMargin(stream.totals.net, stream.totals.rev)}
            </p>
            {!compact && (
              <p className="mt-1 hidden text-xs text-zinc-500 sm:block">
                {breakCount(stream)} breaks · {spinCount(stream)} spins
              </p>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function Streams() {
  const { user, signOutUser } = useDashAuth();
  const router = useRouter();
  const search = useSearchParams();
  const [streams, setStreams] = useState<StreamSummary[]>([]);
  const [deleted, setDeleted] = useState<StreamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [tiktok, setTiktok] = useState<TikTokUiStatus | null>(null);
  const [tiktok2, setTiktok2] = useState<TikTokChannelUiStatus | null>(null);
  const [auctionsBoard, setAuctionsBoard] = useState<TikTok2Board | null>(null);
  const [sameShop, setSameShop] = useState(false);
  const [connectNote, setConnectNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState<CalendarView>("week");
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [channel, setChannel] = useState(0);
  const channelName = CHANNELS[channel] ?? CHANNELS[0];
  const auctions = channel === 1;
  const auctionShowStart = new Date(2026, 11, 31, 14, 15).getTime();
  const auctionShowEnd = new Date(2026, 11, 31, 19, 45).getTime();
  const auctionShowOrders = (auctionsBoard?.orders || []).filter(
    (order) =>
      order.created >= auctionShowStart && order.created <= auctionShowEnd,
  );
  const auctionShowSales = auctionShowOrders.reduce(
    (sum, order) => sum + (order.status === "paid" ? order.amount : 0),
    0,
  );
  const mixedShops =
    sameShop ||
    Boolean(
      tiktok?.shopName &&
        tiktok2?.shopName &&
        tiktok.shopName === tiktok2.shopName,
    );

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const buckets = await listStreamBuckets();
      setStreams(buckets.active);
      setDeleted(buckets.deleted);
      if (buckets.active.some((stream) => stream.status === "live")) {
        // Lets a forgotten stream auto-end.
        void user
          .getIdToken()
          .then((token) =>
            fetch("/api/tiktok/poll", {
              headers: { Authorization: `Bearer ${token}` },
            }),
          )
          .then((res) => res.json() as Promise<{ ended?: boolean }>)
          .then(async (data) => {
            if (!data.ended) return;
            const next = await listStreamBuckets();
            setStreams(next.active);
            setDeleted(next.deleted);
          })
          .catch(() => {});
      }
    } catch (caught) {
      console.error("[streams] load", caught);
      const code =
        typeof caught === "object" && caught && "code" in caught
          ? String(caught.code)
          : "";
      setError(
        code === "permission-denied"
          ? "Firestore blocked. Publish rules for workspaces/*."
          : "Couldn't load streams.",
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!user) return;
    return watchTikTokChannels((channels) => {
      setTiktok(channels.tiktok);
      setTiktok2(channels.tiktok2);
    });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    return watchTikTok2Board(setAuctionsBoard);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/tiktok/status");
        const data = (await res.json()) as {
          second?: { sameShop?: boolean };
        };
        if (!cancelled) setSameShop(data.second?.sameShop === true);
      } catch {
        /* shop names still catch a mixed connect */
      }
    };
    void load();
    const id = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [user]);

  useEffect(() => {
    const status = search.get("tiktok");
    if (status === "connected") {
      setConnectNote("TikTok connected.");
      router.replace("/turbo/streams");
      return;
    }
    if (search.get("tiktok2") === "connected") {
      setConnectNote("Second TikTok channel connected.");
      router.replace("/turbo/streams");
      return;
    }
    if (status === "error") {
      setError(search.get("msg") || "TikTok connect failed.");
      router.replace("/turbo/streams");
    }
  }, [search, router]);

  const live = streams.find((stream) => stream.status === "live") ?? null;

  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [live?.id]);

  useEffect(() => {
    if (!user) return;
    if (!live && !auctions) return;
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
  }, [user, live, auctions]);

  const weekStart = useMemo(() => startOfWeek(cursor), [cursor]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)),
    [weekStart],
  );
  const monthDays = useMemo(
    () => monthGrid(cursor.getFullYear(), cursor.getMonth()),
    [cursor],
  );

  const visibleDays = view === "week" ? weekDays : monthDays;

  const visibleStreams = useMemo(() => {
    if (view === "week") {
      const start = weekStart.getTime();
      const end = addDays(weekStart, 7).getTime();
      return streams.filter(
        (stream) => stream.start >= start && stream.start < end,
      );
    }
    return streams.filter((stream) => {
      const date = new Date(stream.start);
      return (
        date.getFullYear() === cursor.getFullYear() &&
        date.getMonth() === cursor.getMonth()
      );
    });
  }, [streams, view, weekStart, cursor]);

  const stats = overview(visibleStreams);

  const shift = (delta: number) => {
    setCursor((current) => {
      if (view === "week") return addDays(current, delta * 7);
      return new Date(current.getFullYear(), current.getMonth() + delta, 1);
    });
  };

  const onRestore = async (stream: StreamSummary) => {
    if (restoringId) return;
    setRestoringId(stream.id);
    setError(null);
    try {
      await restoreStream(stream.id);
      await refresh();
    } catch {
      setError("Couldn't restore that stream.");
    } finally {
      setRestoringId(null);
    }
  };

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
              Streams
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="rounded-lg px-3 py-2 text-sm text-zinc-500"
            >
              Sign out
            </button>
          </div>
        </div>

        {connectNote && (
          <p className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {connectNote}
          </p>
        )}

        {error && (
          <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <p>{error}</p>
            {error === "Couldn't load streams." ? (
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-2 rounded-full border border-red-200 bg-white px-3 py-1.5 text-sm text-red-800"
              >
                Try again
              </button>
            ) : null}
          </div>
        )}

        <section className="mt-8 text-center">
          <div className="flex items-center justify-center gap-3 sm:gap-5">
            <button
              type="button"
              onClick={() => setChannel((current) => (current + 1) % CHANNELS.length)}
              className="turbo-icon flex size-10 items-center justify-center rounded-full text-2xl"
              aria-label="Previous channel"
            >
              ‹
            </button>
            <h2 className="min-w-0 text-3xl font-semibold tracking-tight sm:text-4xl">
              {channelName}
            </h2>
            <button
              type="button"
              onClick={() => setChannel((current) => (current + 1) % CHANNELS.length)}
              className="turbo-icon flex size-10 items-center justify-center rounded-full text-2xl"
              aria-label="Next channel"
            >
              ›
            </button>
          </div>
          {auctions ? (
            tiktok2?.connected ? (
              <>
                <p className="mt-3 text-sm text-zinc-500">Connected</p>
                <a
                  href="/api/tiktok/connect?channel=tiktok2"
                  className="mt-3 inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
                >
                  Reconnect TikTok
                </a>
              </>
            ) : tiktok2 && !tiktok2.connected ? (
              <a
                href="/api/tiktok/connect?channel=tiktok2"
                className="mt-3 inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
              >
                Connect TikTok
              </a>
            ) : null
          ) : tiktok?.connected ? (
            <>
              <p className="mt-3 text-sm text-zinc-500">Connected</p>
              <a
                href="/api/tiktok/connect"
                className="mt-3 inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
              >
                Reconnect TikTok
              </a>
            </>
          ) : tiktok && !tiktok.connected ? (
            <a
              href="/api/tiktok/connect"
              className="mt-3 inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
            >
              Connect TikTok
            </a>
          ) : null}
          {mixedShops ? (
            <p className="mx-auto mt-4 max-w-xl text-sm text-amber-800">
              Both channels are using the same TikTok login, so Auctions orders
              are showing on Turbo TCG. Reconnect Turbo TCG first, then
              reconnect Turbo TCG Auctions.
            </p>
          ) : null}
        </section>

        {auctions ? (
          <section className="mt-8">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Metric
                label="Orders"
                value={String(auctionShowOrders.length)}
              />
              <Metric label="Sales" value={money(auctionShowSales)} />
              <Metric
                label="Last pull"
                value={
                  auctionsBoard?.lastPollAt
                    ? formatClock(auctionsBoard.lastPollAt)
                    : "—"
                }
              />
            </div>
            <ul className="mt-6 space-y-2">
              {auctionShowOrders.slice(0, 80).map((order) => (
                <li
                  key={order.id}
                  className="rounded-2xl bg-zinc-50 px-3 py-2 text-sm"
                >
                  <p className="font-medium break-words">
                    {order.productName || "Sale"}
                  </p>
                  <p className="mt-0.5 text-zinc-500">
                    {money(order.amount)} · {formatClock(order.created)}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : live ? (
          <section className="cal-live mt-6 rounded-3xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-white/70 uppercase">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                  Live now
                </p>
                <h2 className="mt-3 truncate text-2xl font-semibold tracking-tight sm:text-3xl">
                  {formatStreamTitle(live.start)}
                </h2>
                <p className="mt-1 text-sm text-white/55">
                  Live · {formatUptime(live.start, now)}
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-52">
                <Link
                  href={`/turbo/streams/${live.id}`}
                  className="cal-go flex items-center justify-center rounded-2xl px-5 py-3 text-sm font-medium"
                >
                  Manage Stream
                </Link>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Revenue" value={money(live.totals.rev)} />
              <Metric label="Net profit" value={money(live.totals.net)} />
              <Metric label="Breaks" value={String(breakCount(live))} />
              <Metric label="Spins" value={String(spinCount(live))} />
            </div>
            <div className="mt-4 flex justify-end">
              <div className="text-right">
                <p className="text-[11px] tracking-[0.14em] text-white/55 uppercase">
                  Margin
                </p>
                <p className="turbo-num mt-1 text-3xl">
                  {formatMargin(live.totals.net, live.totals.rev)}
                </p>
              </div>
            </div>
          </section>
        ) : (
          <p className="mt-6 text-sm text-zinc-500">
            The streamer starts and ends the show from the streamer hub.
          </p>
        )}

        {!auctions && (
        <section className="mt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-zinc-500">
                {channelName} · {view === "week" ? "Week" : "Month"}
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                {view === "week"
                  ? weekLabel(weekStart)
                  : monthLabel(cursor.getFullYear(), cursor.getMonth())}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <div className="cal-seg flex rounded-full p-1">
                <button
                  type="button"
                  onClick={() => setView("week")}
                  className={`rounded-full px-3 py-1.5 text-sm ${
                    view === "week"
                      ? "break-chip break-chip-active"
                      : "text-zinc-600"
                  }`}
                >
                  Week
                </button>
                <button
                  type="button"
                  onClick={() => setView("month")}
                  className={`rounded-full px-3 py-1.5 text-sm ${
                    view === "month"
                      ? "break-chip break-chip-active"
                      : "text-zinc-600"
                  }`}
                >
                  Month
                </button>
              </div>
              <button
                type="button"
                onClick={() => shift(-1)}
                className="turbo-icon flex size-10 items-center justify-center rounded-full text-lg"
                aria-label={view === "week" ? "Previous week" : "Previous month"}
              >
                ‹
              </button>
              <button
                type="button"
                onClick={() => shift(1)}
                className="turbo-icon flex size-10 items-center justify-center rounded-full text-lg"
                aria-label={view === "week" ? "Next week" : "Next month"}
              >
                ›
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
            <Metric label="Streams" value={String(stats.streams)} />
            <Metric label="Revenue" value={money(stats.sales)} />
            <Metric label="Net profit" value={money(stats.net)} />
            <Metric label="Margin" value={formatMargin(stats.net, stats.sales)} />
            <Metric label="Breaks" value={String(stats.breaks)} />
            <Metric label="Spins" value={String(stats.spins)} />
          </div>

          {loading ? (
            <p className="mt-4 text-sm text-zinc-500">Loading…</p>
          ) : (
            <div className="cal-grid-wrap mt-4">
              <div className="cal-grid">
                {WEEKDAYS.map((day) => (
                  <p key={day} className="cal-grid-head">
                    {day}
                  </p>
                ))}
                {view === "week"
                  ? weekDays.map((date) => (
                      <DayCell
                        key={date.toISOString()}
                        date={date}
                        streams={streams.filter((stream) =>
                          sameDay(stream.start, date),
                        )}
                        now={now}
                      />
                    ))
                  : visibleDays.map((date) => (
                      <DayCell
                        key={date.toISOString()}
                        date={date}
                        streams={streams.filter((stream) =>
                          sameDay(stream.start, date),
                        )}
                        now={now}
                        muted={date.getMonth() !== cursor.getMonth()}
                        compact
                      />
                    ))}
              </div>
            </div>
          )}
        </section>
        )}

        {!auctions && deleted.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-zinc-500">
              Recently deleted
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Gone for good after 7 days.
            </p>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {deleted.map((stream) => (
                <li
                  key={stream.id}
                  className="flex items-center gap-3 rounded-2xl border border-dashed border-zinc-300 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-zinc-700">
                      {formatStreamDate(stream.start)} ·{" "}
                      {formatStreamTitle(stream.start)}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {trashDaysLeft(stream.deletedAt || 0)}d left ·{" "}
                      {money(stream.totals.net)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={restoringId === stream.id}
                    onClick={() => void onRestore(stream)}
                    className="shrink-0 rounded-lg px-3 py-2 text-xs font-medium text-zinc-700 disabled:opacity-50"
                  >
                    {restoringId === stream.id ? "…" : "Restore"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}

export default function StreamsHome() {
  return (
    <DashAuthGate>
      <Suspense
        fallback={
          <main className="flex min-h-dvh items-center justify-center bg-white text-sm text-zinc-500">
            Loading…
          </main>
        }
      >
        <Streams />
      </Suspense>
    </DashAuthGate>
  );
}
