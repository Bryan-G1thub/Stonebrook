"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  listAuctionCalStreams,
  watchAuctionCalStreams,
  type AuctionCalStream,
} from "@/dash/auctionCal";
import { auctionCalFromBoard } from "@/dash/auctionCalSummary";
import { DashAuthGate, useDashAuth } from "@/dash/auth";
import { FlipValue } from "@/dash/FlipValue";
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

function streamsPath(auctions: boolean) {
  return auctions ? "/turbo/streams?channel=auctions" : "/turbo/streams";
}

type CalendarView = "week" | "month";

type CalShow = {
  id: string;
  start: number;
  end: number | null;
  status: "live" | "ended";
  rev: number;
  cost: number;
  fee: number;
  net: number;
  units: number;
  spins: number;
  href: string | null;
  unitLabel: string;
};

function breakCount(stream: StreamSummary) {
  return stream.rounds.filter((round) => round.breakNumber != null).length;
}

function spinCount(stream: StreamSummary) {
  return stream.rounds.reduce((sum, round) => sum + round.n, 0);
}

function mainShow(stream: StreamSummary): CalShow {
  return {
    id: stream.id,
    start: stream.start,
    end: stream.end,
    status: stream.status,
    rev: stream.totals.rev,
    cost: stream.totals.cost,
    fee: stream.totals.fee,
    net: stream.totals.net,
    units: breakCount(stream),
    spins: spinCount(stream),
    href: `/turbo/streams/${stream.id}`,
    unitLabel: "breaks",
  };
}

function auctionShow(stream: AuctionCalStream): CalShow {
  return {
    id: stream.id,
    start: stream.start,
    end: stream.end,
    status: stream.status,
    rev: stream.rev,
    cost: stream.cost,
    fee: stream.fee,
    net: stream.net,
    units: stream.wheels,
    spins: stream.spins,
    href: `/turbo/streams/auctions/${stream.id}`,
    unitLabel: "wheels",
  };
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

function weekLabel(days: Date[]) {
  const weekStart = days[0] ?? new Date();
  const weekEnd = days[days.length - 1] ?? weekStart;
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

function overview(shows: CalShow[]) {
  return {
    streams: shows.length,
    sales: shows.reduce((sum, show) => sum + show.rev, 0),
    cost: shows.reduce((sum, show) => sum + show.cost, 0),
    fee: shows.reduce((sum, show) => sum + show.fee, 0),
    net: shows.reduce((sum, show) => sum + show.net, 0),
    units: shows.reduce((sum, show) => sum + show.units, 0),
    spins: shows.reduce((sum, show) => sum + show.spins, 0),
  };
}

function averageLabel(streams: AuctionCalStream[]) {
  const completedWheels = streams.reduce(
    (sum, stream) => sum + stream.completedWheels,
    0,
  );
  const completedSpins = streams.reduce(
    (sum, stream) => sum + stream.completedSpins,
    0,
  );
  if (!completedWheels) return "—";
  return (Math.round((completedSpins / completedWheels) * 10) / 10).toFixed(1);
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="cal-metric rounded-2xl px-4 py-4">
      <p className="text-[11px] tracking-[0.14em] text-zinc-500 uppercase">
        {label}
      </p>
      <p className="turbo-num mt-2 text-2xl">
        <FlipValue value={value} />
      </p>
    </div>
  );
}

function ShowBits({
  show,
  now,
  compact,
}: {
  show: CalShow;
  now: number;
  compact?: boolean;
}) {
  const live = show.status === "live";
  const uptime = formatUptime(show.start, live ? now : show.end || now);
  return (
    <>
      <p
        className={`font-medium leading-tight text-zinc-900 ${compact ? "text-[10px] sm:text-sm" : "text-[11px] sm:text-sm"}`}
      >
        {formatClock(show.start)}
        {live ? " · Live" : ""}
      </p>
      <p
        className={`mt-0.5 leading-tight text-zinc-500 ${compact ? "text-[10px] sm:text-xs" : "text-[11px] sm:text-xs"}`}
      >
        {uptime}
      </p>
      <p
        className={`turbo-num mt-1 text-zinc-900 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"}`}
      >
        {money(show.rev)}
      </p>
      <p
        className={`turbo-num mt-0.5 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"} ${
          show.net >= 0 ? "text-emerald-700" : "text-red-600"
        }`}
      >
        {money(show.net)}
      </p>
      <p
        className={`turbo-num mt-0.5 ${compact ? "text-[11px] sm:text-sm" : "text-xs sm:text-base"} ${
          show.net >= 0 ? "text-emerald-700" : "text-red-600"
        }`}
      >
        {formatMargin(show.net, show.rev)}
      </p>
      {!compact && (
        <p className="mt-1 hidden text-xs text-zinc-500 sm:block">
          {show.units} {show.unitLabel} · {show.spins} spins
        </p>
      )}
    </>
  );
}

function DayCell({
  date,
  shows,
  now,
  muted,
  compact,
}: {
  date: Date;
  shows: CalShow[];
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
      {shows.map((show) =>
        show.href ? (
          <Link key={show.id} href={show.href} className="cal-stream">
            <ShowBits show={show} now={now} compact={compact} />
          </Link>
        ) : (
          <div key={show.id} className="cal-stream">
            <ShowBits show={show} now={now} compact={compact} />
          </div>
        ),
      )}
    </div>
  );
}

function DayBreakdown({
  days,
  shows,
  unitLabel,
  extra,
}: {
  days: Date[];
  shows: CalShow[];
  unitLabel: string;
  extra?: (dayShows: CalShow[]) => string | null;
}) {
  const rows = days
    .map((date) => ({
      date,
      shows: shows.filter((show) => sameDay(show.start, date)),
    }))
    .filter((row) => row.shows.length > 0);

  if (rows.length === 0) {
    return (
      <p className="mt-4 text-sm text-zinc-500">No streams in this range.</p>
    );
  }

  return (
    <ul className="mt-4 space-y-2">
      {rows.map((row) => {
        const stats = overview(row.shows);
        const extraLabel = extra?.(row.shows) || null;
        return (
          <li
            key={row.date.toISOString()}
            className="cal-metric rounded-2xl px-4 py-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                {row.date.toLocaleDateString(undefined, {
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                })}
              </p>
              <p className="text-sm text-zinc-500">
                {stats.streams} {stats.streams === 1 ? "stream" : "streams"}
              </p>
            </div>
            <p className="mt-1 text-sm text-zinc-600">
              {money(stats.sales)} sales · {money(stats.cost)} cost ·{" "}
              {money(stats.fee)} fees · {money(stats.net)} net ·{" "}
              {formatMargin(stats.net, stats.sales)} · {stats.units} {unitLabel}{" "}
              · {stats.spins} spins
              {extraLabel ? ` · ${extraLabel}` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Streams() {
  const { user, signOutUser } = useDashAuth();
  const router = useRouter();
  const search = useSearchParams();
  const [streams, setStreams] = useState<StreamSummary[]>([]);
  const [deleted, setDeleted] = useState<StreamSummary[]>([]);
  const [auctionStreams, setAuctionStreams] = useState<AuctionCalStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [auctionLoading, setAuctionLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [auctionError, setAuctionError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [tiktok, setTiktok] = useState<TikTokUiStatus | null>(null);
  const [tiktok2, setTiktok2] = useState<TikTokChannelUiStatus | null>(null);
  const [auctionsBoard, setAuctionsBoard] = useState<TikTok2Board | null>(null);
  const [sameShop, setSameShop] = useState(false);
  const [connectNote, setConnectNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [view, setView] = useState<CalendarView>("week");
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [channel, setChannel] = useState(() =>
    search.get("channel") === "auctions" ? 1 : 0,
  );
  const [slideDir, setSlideDir] = useState(1);
  const [grownArrow, setGrownArrow] = useState<"prev" | "next" | null>(null);
  const channelName = CHANNELS[channel] ?? CHANNELS[0];
  const auctions = channel === 1;
  const mixedShops =
    sameShop ||
    Boolean(
      tiktok?.shopName &&
        tiktok2?.shopName &&
        tiktok.shopName === tiktok2.shopName,
    );

  const loadAuctions = useCallback(async () => {
    if (!user) return;
    setAuctionLoading(true);
    setAuctionError(null);
    try {
      try {
        const token = await user.getIdToken();
        const res = await fetch("/api/turbo/auction-streams", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json()) as {
          streams?: AuctionCalStream[];
          error?: string;
        };
        if (res.ok) {
          setAuctionStreams(data.streams || []);
          return;
        }
      } catch {
        /* local Next may not have Firebase Admin */
      }
      const next = await listAuctionCalStreams();
      if (next.length > 0) setAuctionStreams(next);
    } catch (caught) {
      console.error("[streams] auctions", caught);
      setAuctionError("Couldn't load Auctions streams.");
    } finally {
      setAuctionLoading(false);
    }
  }, [user]);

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
    void loadAuctions();
    return watchAuctionCalStreams(
      (next) => {
        if (next.length === 0) return;
        setAuctionStreams(next);
        setAuctionLoading(false);
        setAuctionError(null);
      },
      () => {
        void loadAuctions();
      },
    );
  }, [user, loadAuctions]);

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
      router.replace(streamsPath(true));
      return;
    }
    if (status === "error") {
      setError(search.get("msg") || "TikTok connect failed.");
      router.replace(streamsPath(search.get("channel") === "auctions"));
    }
  }, [search, router]);

  useEffect(() => {
    setChannel(search.get("channel") === "auctions" ? 1 : 0);
  }, [search]);

  const live = streams.find((stream) => stream.status === "live") ?? null;
  const boardShows = useMemo(
    () =>
      auctionsBoard
        ? auctionCalFromBoard(auctionsBoard.orders, auctionsBoard.lastPollAt)
        : [],
    [auctionsBoard],
  );

  useEffect(() => {
    const usingBoard =
      auctionStreams.length > 0 &&
      auctionStreams.every((stream) => stream.id.startsWith("board-"));
    if (usingBoard) {
      if (boardShows.length === 0) return;
      setAuctionStreams((current) => {
        const same =
          current.length === boardShows.length &&
          current.every(
            (stream, index) =>
              stream.id === boardShows[index]?.id &&
              stream.rev === boardShows[index]?.rev &&
              stream.spins === boardShows[index]?.spins &&
              stream.net === boardShows[index]?.net,
          );
        return same ? current : boardShows;
      });
      return;
    }
    if (auctionStreams.length > 0) return;
    if (boardShows.length === 0) return;
    if (!auctionError && auctionLoading) return;
    setAuctionStreams(boardShows);
    setAuctionError(null);
    setAuctionLoading(false);
  }, [auctionStreams, boardShows, auctionError, auctionLoading]);

  const auctionLive =
    auctionStreams.find((stream) => stream.status === "live") ?? null;

  useEffect(() => {
    if (!live && !auctionLive) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [live?.id, auctionLive?.id]);

  useEffect(() => {
    if (!user) return;
    if (!live && !auctionLive) return;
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
  }, [user, live, auctionLive]);

  const weekStart = useMemo(() => startOfWeek(cursor), [cursor]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)),
    [weekStart],
  );
  const weekViewDays = useMemo(
    () =>
      weekDays.filter(
        (date) =>
          date.getMonth() === cursor.getMonth() &&
          date.getFullYear() === cursor.getFullYear(),
      ),
    [weekDays, cursor],
  );
  const monthDays = useMemo(
    () => monthGrid(cursor.getFullYear(), cursor.getMonth()),
    [cursor],
  );

  const visibleDays = view === "week" ? weekViewDays : monthDays;
  const channelShows = useMemo(
    () => (auctions ? auctionStreams.map(auctionShow) : streams.map(mainShow)),
    [auctions, auctionStreams, streams],
  );

  const visibleShows = useMemo(() => {
    if (view === "week") {
      return channelShows.filter((show) => {
        const date = new Date(show.start);
        return (
          date.getMonth() === cursor.getMonth() &&
          date.getFullYear() === cursor.getFullYear() &&
          weekViewDays.some((day) => sameDay(show.start, day))
        );
      });
    }
    return channelShows.filter((show) => {
      const date = new Date(show.start);
      return (
        date.getFullYear() === cursor.getFullYear() &&
        date.getMonth() === cursor.getMonth()
      );
    });
  }, [channelShows, view, weekViewDays, cursor]);

  const stats = overview(visibleShows);
  const visibleAuctionStreams = useMemo(() => {
    if (!auctions) return [];
    const ids = new Set(visibleShows.map((show) => show.id));
    return auctionStreams.filter((stream) => ids.has(stream.id));
  }, [auctions, auctionStreams, visibleShows]);

  const shift = (delta: number) => {
    setCursor((current) => {
      if (view !== "week") {
        return new Date(current.getFullYear(), current.getMonth() + delta, 1);
      }
      const start = startOfWeek(current);
      const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
      const inMonth = days.filter(
        (date) =>
          date.getMonth() === current.getMonth() &&
          date.getFullYear() === current.getFullYear(),
      );
      if (delta < 0) {
        const first = inMonth[0];
        if (first && first.getTime() !== start.getTime()) {
          return addDays(first, -1);
        }
        return addDays(current, -7);
      }
      const last = inMonth[inMonth.length - 1];
      const weekEnd = days[6];
      if (last && weekEnd && last.getTime() !== weekEnd.getTime()) {
        return addDays(last, 1);
      }
      return addDays(current, 7);
    });
  };

  const switchChannel = (delta: number, arrow: "prev" | "next") => {
    setGrownArrow(arrow);
    setSlideDir(delta);
    const next = (channel + delta + CHANNELS.length) % CHANNELS.length;
    setChannel(next);
    router.replace(streamsPath(next === 1));
    window.setTimeout(() => {
      setGrownArrow((current) => (current === arrow ? null : current));
    }, 280);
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

  const calendarLoading = auctions ? auctionLoading : loading;
  const unitLabel = auctions ? "wheels" : "breaks";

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

        <div className="mt-8">
          <div className="flex items-center justify-center gap-3 sm:gap-5">
            <button
              type="button"
              onClick={() => switchChannel(-1, "prev")}
              className={`channel-arrow turbo-icon flex size-10 items-center justify-center rounded-full text-2xl ${
                grownArrow === "prev" ? "channel-arrow-grow" : ""
              }`}
              aria-label="Previous channel"
            >
              ‹
            </button>
            <div className="channel-stage min-w-0 w-[13.5rem] sm:w-[22rem]">
              <AnimatePresence initial={false} mode="wait" custom={slideDir}>
                <motion.h2
                  key={channelName}
                  custom={slideDir}
                  variants={{
                    enter: (dir: number) => ({
                      x: dir > 0 ? 48 : -48,
                      opacity: 0,
                    }),
                    center: { x: 0, opacity: 1 },
                    exit: (dir: number) => ({
                      x: dir > 0 ? -48 : 48,
                      opacity: 0,
                    }),
                  }}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  className="min-w-0 text-center text-3xl font-semibold tracking-tight sm:text-4xl"
                >
                  {channelName}
                </motion.h2>
              </AnimatePresence>
            </div>
            <button
              type="button"
              onClick={() => switchChannel(1, "next")}
              className={`channel-arrow turbo-icon flex size-10 items-center justify-center rounded-full text-2xl ${
                grownArrow === "next" ? "channel-arrow-grow" : ""
              }`}
              aria-label="Next channel"
            >
              ›
            </button>
          </div>

          <div className="channel-stage">
            <AnimatePresence initial={false} mode="wait" custom={slideDir}>
              <motion.div
                key={channel}
                custom={slideDir}
                variants={{
                  enter: (dir: number) => ({
                    x: dir > 0 ? 84 : -84,
                    opacity: 0,
                  }),
                  center: { x: 0, opacity: 1 },
                  exit: (dir: number) => ({
                    x: dir > 0 ? -84 : 84,
                    opacity: 0,
                  }),
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
              >
              <section className="text-center">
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
                    Both channels are using the same TikTok login, so Auctions
                    orders are showing on Turbo TCG. Reconnect Turbo TCG first,
                    then reconnect Turbo TCG Auctions.
                  </p>
                ) : null}
              </section>

              {auctions && auctionError && auctionStreams.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  <p>{auctionError}</p>
                  <button
                    type="button"
                    onClick={() => void loadAuctions()}
                    className="mt-2 rounded-full border border-red-200 bg-white px-3 py-1.5 text-sm text-red-800"
                  >
                    Try again
                  </button>
                </div>
              ) : null}

              {auctions ? (
                auctionLive ? (
                  <section className="cal-live mt-6 rounded-3xl p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-white/70 uppercase">
                          <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                          Live now
                        </p>
                        <h2 className="mt-3 truncate text-2xl font-semibold tracking-tight sm:text-3xl">
                          {formatStreamTitle(auctionLive.start)}
                        </h2>
                        <p className="mt-1 text-sm text-white/55">
                          Live · {formatUptime(auctionLive.start, now)}
                        </p>
                      </div>
                      <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-52">
                        <Link
                          href={`/turbo/streams/auctions/${auctionLive.id}`}
                          className="cal-go flex items-center justify-center rounded-2xl px-5 py-3 text-sm font-medium"
                        >
                          Manage Stream
                        </Link>
                      </div>
                    </div>
                    <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                      <Metric label="Revenue" value={money(auctionLive.rev)} />
                      <Metric label="Net profit" value={money(auctionLive.net)} />
                      <Metric label="Wheels" value={String(auctionLive.wheels)} />
                      <Metric label="Spins" value={String(auctionLive.spins)} />
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                      <Metric label="Cost" value={money(auctionLive.cost)} />
                      <Metric label="Fees" value={money(auctionLive.fee)} />
                      <Metric
                        label="Avg spins"
                        value={
                          auctionLive.averageSpins == null
                            ? "—"
                            : auctionLive.averageSpins.toFixed(1)
                        }
                      />
                      <Metric
                        label="Margin"
                        value={formatMargin(auctionLive.net, auctionLive.rev)}
                      />
                    </div>
                  </section>
                ) : (
                  <p className="mt-6 text-sm text-zinc-500">
                    The streamer starts and ends the show from the streamer hub.
                  </p>
                )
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
                  <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <Metric label="Cost" value={money(live.totals.cost)} />
                    <Metric label="Fees" value={money(live.totals.fee)} />
                    <Metric
                      label="Spins / break"
                      value={
                        breakCount(live)
                          ? (spinCount(live) / breakCount(live)).toFixed(1)
                          : "—"
                      }
                    />
                    <Metric
                      label="Margin"
                      value={formatMargin(live.totals.net, live.totals.rev)}
                    />
                  </div>
                </section>
              ) : (
                <p className="mt-6 text-sm text-zinc-500">
                  The streamer starts and ends the show from the streamer hub.
                </p>
              )}

              <section className="mt-8">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-zinc-500">
                      {channelName} · {view === "week" ? "Week" : "Month"}
                    </p>
                    <h2 className="mt-1 text-xl font-semibold tracking-tight">
                      {view === "week"
                        ? weekLabel(weekViewDays)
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
                      aria-label={
                        view === "week" ? "Previous week" : "Previous month"
                      }
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      onClick={() => shift(1)}
                      className="turbo-icon flex size-10 items-center justify-center rounded-full text-lg"
                      aria-label={
                        view === "week" ? "Next week" : "Next month"
                      }
                    >
                      ›
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Metric label="Streams" value={String(stats.streams)} />
                  <Metric label="Revenue" value={money(stats.sales)} />
                  <Metric label="Cost" value={money(stats.cost)} />
                  <Metric label="Fees" value={money(stats.fee)} />
                  <Metric label="Net profit" value={money(stats.net)} />
                  <Metric
                    label="Margin"
                    value={formatMargin(stats.net, stats.sales)}
                  />
                  <Metric
                    label={auctions ? "Wheels" : "Breaks"}
                    value={String(stats.units)}
                  />
                  <Metric label="Spins" value={String(stats.spins)} />
                  {auctions ? (
                    <Metric
                      label="Avg spins"
                      value={averageLabel(visibleAuctionStreams)}
                    />
                  ) : (
                    <Metric
                      label="Spins / break"
                      value={
                        stats.units
                          ? (stats.spins / stats.units).toFixed(1)
                          : "—"
                      }
                    />
                  )}
                </div>

                {calendarLoading ? (
                  <p className="mt-4 text-sm text-zinc-500">Loading…</p>
                ) : (
                  <div className="cal-grid-wrap mt-4">
                    <div
                      className={`cal-grid ${view === "week" ? "cal-grid-clip" : ""}`}
                      style={
                        view === "week"
                          ? {
                              gridTemplateColumns: `repeat(${Math.max(weekViewDays.length, 1)}, minmax(0, 1fr))`,
                            }
                          : undefined
                      }
                    >
                      {(view === "week"
                        ? weekViewDays.map(
                            (date) => WEEKDAYS[(date.getDay() + 6) % 7],
                          )
                        : WEEKDAYS
                      ).map((day) => (
                        <p key={day} className="cal-grid-head">
                          {day}
                        </p>
                      ))}
                      {view === "week"
                        ? weekViewDays.map((date) => (
                            <DayCell
                              key={date.toISOString()}
                              date={date}
                              shows={channelShows.filter((show) =>
                                sameDay(show.start, date),
                              )}
                              now={now}
                            />
                          ))
                        : visibleDays.map((date) => (
                            <DayCell
                              key={date.toISOString()}
                              date={date}
                              shows={
                                date.getMonth() === cursor.getMonth()
                                  ? channelShows.filter((show) =>
                                      sameDay(show.start, date),
                                    )
                                  : []
                              }
                              now={now}
                              muted={date.getMonth() !== cursor.getMonth()}
                              compact
                            />
                          ))}
                    </div>
                  </div>
                )}

                {!calendarLoading ? (
                  <DayBreakdown
                    days={view === "week" ? weekViewDays : monthDays.filter((date) => date.getMonth() === cursor.getMonth())}
                    shows={visibleShows}
                    unitLabel={unitLabel}
                    extra={
                      auctions
                        ? (dayShows) => {
                            const ids = new Set(dayShows.map((show) => show.id));
                            const avg = averageLabel(
                              auctionStreams.filter((stream) => ids.has(stream.id)),
                            );
                            return avg === "—" ? null : `${avg} avg spins`;
                          }
                        : (dayShows) => {
                            const dayStats = overview(dayShows);
                            return dayStats.units
                              ? `${(dayStats.spins / dayStats.units).toFixed(1)} spins / break`
                              : null;
                          }
                    }
                  />
                ) : null}
              </section>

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
            </motion.div>
          </AnimatePresence>
          </div>
        </div>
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
