"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDashAuth } from "@/dash/auth";
import { FlipValue } from "@/dash/FlipValue";
import { HostFilter } from "@/dash/HostPicker";
import {
  timeBelongsToHost,
  uniqueShiftHosts,
  type HostShift,
} from "@/dash/streamHosts";
import { formatMargin, money } from "@/dash/streamCalc";
import {
  formatClock,
  formatStreamTitle,
  formatUptime,
} from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";
import { watchTikTok2Board, type TikTok2Board } from "@/dash/streams";
import {
  AUCTION_FEE_PCT,
  GEM_PACK_COST,
  cleanAuctionTitle,
  splitAuctionWheels,
  splitAuctionWheelsForHost,
  type AuctionWheel,
  type AuctionWheelOrder,
} from "@/tiktok/auctionWheels";

type AuctionStreamDetail = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  status: "live" | "ended";
  orders: AuctionWheelOrder[];
  prizeCosts: Record<string, number>;
  hostShifts?: HostShift[];
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

function boardDayKey(id: string) {
  const match = id.match(/^board-(\d+)-(\d+)-(\d+)$/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    date: Number(match[3]),
  };
}

function streamFromBoard(
  id: string,
  board: TikTok2Board,
): AuctionStreamDetail | null {
  const day = boardDayKey(id);
  if (!day) return null;
  const orders = board.orders.filter((order) => {
    const created = new Date(order.created);
    return (
      created.getFullYear() === day.year &&
      created.getMonth() === day.month &&
      created.getDate() === day.date
    );
  });
  if (orders.length === 0) return null;
  const start = Math.min(...orders.map((order) => order.created));
  const last = Math.max(...orders.map((order) => order.created));
  const today = new Date();
  const live =
    day.year === today.getFullYear() &&
    day.month === today.getMonth() &&
    day.date === today.getDate() &&
    typeof board.lastPollAt === "number" &&
    Date.now() - board.lastPollAt < 10 * 60 * 1000;
  return {
    id,
    name: "Turbo TCG Auctions",
    start,
    end: live ? null : last,
    status: live ? "live" : "ended",
    orders,
    prizeCosts: {},
    hostShifts: [],
    lastPollAt: board.lastPollAt,
    lastPollOk: board.lastPollOk,
    lastPollMsg: board.lastPollMsg,
  };
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3 py-2">
      <p className="text-[11px] text-zinc-400 uppercase tracking-wide">{label}</p>
      <p className="turbo-num mt-1 text-base">
        <FlipValue value={value} />
      </p>
    </div>
  );
}

function WheelCard({ wheel }: { wheel: AuctionWheel }) {
  return (
    <section className="ops-card rounded-3xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
            Wheel {wheel.number}
            {wheel.open ? " · live" : ""}
          </p>
          <p className="mt-1 text-sm text-zinc-500">
            {wheel.gemCount} gem pack{wheel.gemCount === 1 ? "" : "s"}
            {wheel.prize
              ? ` · ${cleanAuctionTitle(wheel.prize.productName) || "Prize"}`
              : " · prize still out"}
          </p>
        </div>
        <p
          className={`turbo-num text-2xl ${
            wheel.net >= 0 ? "text-emerald-600" : "text-red-600"
          }`}
        >
          <FlipValue value={money(wheel.net)} />
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Sales" value={money(wheel.rev)} />
        <Metric label="Cost" value={money(wheel.cost)} />
        <Metric label="Fees" value={money(wheel.fee)} />
        <Metric label="Prize cost" value={money(wheel.prizeCost)} />
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {[...wheel.orders].reverse().map((order) => (
          <li key={order.id} className="rounded-2xl bg-zinc-50 px-3 py-2 text-sm">
            <p className="font-medium break-words">
              {cleanAuctionTitle(order.productName) || "Sale"}
            </p>
            <p className="mt-0.5 text-zinc-500">
              {money(order.amount)} · {formatClock(order.created)}
              {order.status !== "paid" ? ` · ${order.status}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AuctionBoard({ streamId }: { streamId: string }) {
  const { user, signOutUser } = useDashAuth();
  const [stream, setStream] = useState<AuctionStreamDetail | null>(null);
  const [board, setBoard] = useState<TikTok2Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [hostFilter, setHostFilter] = useState("");

  useEffect(() => {
    if (!user) return;
    return watchTikTok2Board(setBoard);
  }, [user]);

  const load = useCallback(async () => {
    if (!user) return;
    if (streamId.startsWith("board-")) {
      if (!board) return;
      const fallback = streamFromBoard(streamId, board);
      if (fallback) {
        setStream(fallback);
        setError(null);
        return;
      }
      if (board.orders.length > 0) {
        setError("Couldn't load that Auctions stream.");
      }
      return;
    }
    try {
      const token = await user.getIdToken();
      const res = await fetch(
        `/api/turbo/auction-streams/${encodeURIComponent(streamId)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = (await res.json()) as {
        stream?: AuctionStreamDetail;
        error?: string;
      };
      if (res.ok && data.stream) {
        setStream(data.stream);
        setError(null);
        return;
      }
      setError(data.error || "Couldn't load that Auctions stream.");
    } catch {
      setError("Couldn't load that Auctions stream.");
    }
  }, [user, streamId, board]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user || stream?.status !== "live") return;
    const id = window.setInterval(() => {
      void load();
    }, 15_000);
    return () => window.clearInterval(id);
  }, [user, stream?.status, load]);

  useEffect(() => {
    if (stream?.status !== "live") return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [stream?.status, stream?.id]);

  const hostChoices = useMemo(
    () => uniqueShiftHosts(stream?.hostShifts || []),
    [stream],
  );
  const summary = useMemo(() => {
    const orders = stream?.orders || [];
    const prizeCosts = stream?.prizeCosts || {};
    if (hostFilter) {
      return splitAuctionWheelsForHost(orders, prizeCosts, (created) =>
        timeBelongsToHost(stream?.hostShifts || [], hostFilter, created),
      );
    }
    return splitAuctionWheels(orders, prizeCosts);
  }, [stream, hostFilter]);
  const live = stream?.status === "live";

  return (
    <main className="min-h-dvh bg-white text-zinc-900">
      <div className="mx-auto w-full max-w-6xl px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link
              href="/turbo/streams?channel=auctions"
              className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase"
            >
              ← Streams
            </Link>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">
              {stream ? formatStreamTitle(stream.start) : "Auctions stream"}
            </h1>
            {stream ? (
              <p className="mt-1 text-sm text-zinc-500">
                {live
                  ? `Live · ${formatUptime(stream.start, now)}`
                  : `Ended · ${formatUptime(stream.start, stream.end || now)}`}
                {stream.lastPollMsg ? ` · ${stream.lastPollMsg}` : ""}
              </p>
            ) : null}
            <HostFilter
              hosts={hostChoices}
              value={hostFilter}
              onChange={setHostFilter}
            />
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

        {error && (
          <p className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        {!stream && !error ? (
          <p className="mt-6 text-sm text-zinc-500">Loading…</p>
        ) : null}

        {stream ? (
          <>
            <section className="ops-card mt-5 min-w-0 rounded-3xl p-4 sm:p-5">
              <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <p className="text-xs text-zinc-400 uppercase tracking-wide">
                    Revenue
                  </p>
                  <p className="turbo-num mt-1 text-3xl text-zinc-900 sm:text-4xl">
                    <FlipValue value={money(summary.rev)} />
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-zinc-400 uppercase tracking-wide">
                    Net profit
                  </p>
                  <p
                    className={`turbo-num mt-1 text-2xl sm:text-3xl ${
                      summary.net >= 0 ? "text-emerald-600" : "text-red-600"
                    }`}
                  >
                    <FlipValue value={money(summary.net)} />
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
                <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                  <Metric label="Cost of goods" value={money(summary.cost)} />
                  <Metric
                    label={`Fees ${AUCTION_FEE_PCT}%`}
                    value={money(summary.fee)}
                  />
                </div>
                <div className="ml-auto text-right">
                  <p className="text-[11px] text-zinc-400 uppercase tracking-wide">
                    Margin
                  </p>
                  <p
                    className={`turbo-num mt-1 text-2xl sm:text-3xl ${
                      summary.net >= 0 ? "text-emerald-600" : "text-red-600"
                    }`}
                  >
                    <FlipValue value={formatMargin(summary.net, summary.rev)} />
                  </p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Metric label="Wheels" value={String(summary.wheels.length)} />
                <Metric label="Spins" value={String(summary.gemCount)} />
                <Metric
                  label="Avg spins"
                  value={
                    summary.averageSpins == null
                      ? "—"
                      : summary.averageSpins.toFixed(1)
                  }
                />
                <Metric
                  label="Gem pack cost"
                  value={money(summary.gemCount * GEM_PACK_COST)}
                />
              </div>
            </section>

            <div className="mt-5 space-y-4">
              {[...summary.wheels].reverse().map((wheel) => (
                <WheelCard key={wheel.id} wheel={wheel} />
              ))}
            </div>

            {summary.giveaways.length > 0 ? (
              <section className="ops-card mt-5 rounded-3xl p-4 sm:p-5">
                <p className="text-xs font-medium tracking-wide text-violet-500/80 uppercase">
                  Giveaways · {summary.giveaways.length}
                </p>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {[...summary.giveaways].reverse().map((order) => (
                    <li
                      key={order.id}
                      className="rounded-2xl bg-zinc-50 px-3 py-2 text-sm"
                    >
                      <p className="font-medium break-words">
                        {cleanAuctionTitle(order.productName) || "Giveaway"}
                      </p>
                      <p className="mt-0.5 text-zinc-500">
                        {formatClock(order.created)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}
