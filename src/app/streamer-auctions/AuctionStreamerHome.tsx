"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DayViewToggle, HostPicker } from "@/dash/HostPicker";
import { formatMargin, money } from "@/dash/streamCalc";
import {
  currentHostShift,
  timeBelongsToHost,
  type HostShift,
  type StreamHost,
} from "@/dash/streamHosts";
import { formatClock, formatStreamTitle, formatUptime } from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";
import {
  AUCTION_FEE_PCT,
  GEM_PACK_COST,
  cleanAuctionTitle,
  splitAuctionWheels,
  splitAuctionWheelsForHost,
  type AuctionWheel,
} from "@/tiktok/auctionWheels";

type AuctionOrder = {
  id: string;
  buyer: string;
  amount: number;
  status: string;
  created: number;
  productName: string | null;
};

type AuctionStream = {
  id: string;
  name: string;
  start: number;
  end: number | null;
  status: string;
  orders: AuctionOrder[];
  prizeCosts?: Record<string, number>;
  hostShifts?: HostShift[];
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

type AuctionPrizeRun = {
  id: string;
  streamId: string;
  wheel: number;
  title: string;
  amount: number;
  prizeCost: number;
  created: number;
  hostId: string | null;
  hostName: string | null;
};

function dayKey(ms: number) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(ms: number) {
  return new Date(ms).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function toDatetimeLocalValue(ms: number) {
  const local = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function orderTitle(order: AuctionOrder) {
  return cleanAuctionTitle(order.productName) || "Sale";
}

function formatAverage(value: number | null) {
  if (value == null) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function Reveal({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      typeof IntersectionObserver === "undefined"
    ) {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setShown(true);
        observer.disconnect();
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`hub-reveal ${shown ? "hub-reveal-in" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

function WheelCard({
  wheel,
  live,
  draft,
  busy,
  onDraft,
  onSave,
}: {
  wheel: AuctionWheel;
  live: boolean;
  draft: string;
  busy: boolean;
  onDraft: (value: string) => void;
  onSave: () => void;
}) {
  return (
    <section
      aria-current={live ? "true" : undefined}
      className={`hub-card rounded-3xl p-5 sm:p-6 ${
        live ? "hub-card-live hub-card-live-auction" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {live ? (
            <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-semibold tracking-wide text-white uppercase">
              <span className="size-1.5 animate-pulse rounded-full bg-white" />
              Live now
            </p>
          ) : (
            <p className="mb-2 inline-flex rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-zinc-600 uppercase">
              Wheel done
            </p>
          )}
          <p className={`break-num leading-none ${live ? "text-5xl" : "text-4xl"}`}>
            Wheel {wheel.number}
          </p>
          <h2 className="mt-2 text-lg font-semibold tracking-tight break-words">
            {wheel.prize
              ? orderTitle(wheel.prize)
              : "Prize still on the wheel"}
          </h2>
        </div>
        <div className="text-right">
          <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Sales
          </p>
          <p className="turbo-num mt-1 text-3xl">{money(wheel.rev)}</p>
          <p className="mt-2 text-xs text-zinc-500">
            {wheel.gemCount} spin{wheel.gemCount === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div className="rounded-2xl bg-zinc-50 px-3 py-3">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Gem packs
          </dt>
          <dd className="turbo-num mt-1 text-lg">
            {wheel.gemCount}
            <span className="ml-1 text-sm font-medium text-zinc-500">
              {money(wheel.gemCost)}
            </span>
          </dd>
        </div>
        <div className="rounded-2xl bg-zinc-50 px-3 py-3">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Prize cost
          </dt>
          <dd className="turbo-num mt-1 text-lg">{money(wheel.prizeCost)}</dd>
        </div>
        <div className="rounded-2xl bg-zinc-50 px-3 py-3">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Fee {AUCTION_FEE_PCT}%
          </dt>
          <dd className="turbo-num mt-1 text-lg">{money(wheel.fee)}</dd>
        </div>
        <div className="rounded-2xl bg-zinc-50 px-3 py-3">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Margin
          </dt>
          <dd
            className={`turbo-num mt-1 text-lg ${
              wheel.net >= 0 ? "text-emerald-600" : "text-red-600"
            }`}
          >
            {formatMargin(wheel.net, wheel.rev)}
          </dd>
          <p className="mt-1 text-xs text-zinc-500">{money(wheel.net)}</p>
        </div>
      </dl>

      <label className="mt-4 block text-sm text-zinc-500" htmlFor={`prize-${wheel.id}`}>
        Prize cost
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={`prize-${wheel.id}`}
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          placeholder="0.00"
          className="turbo-num min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />
        <button
          type="button"
          disabled={busy}
          onClick={onSave}
          className="hub-save shrink-0 rounded-xl px-5 text-sm font-semibold disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="mt-2 text-xs text-zinc-400">
        Gem packs are ${GEM_PACK_COST.toFixed(2)} each. Prize cost is entered here.
      </p>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {[...wheel.orders].reverse().map((order) => (
          <li key={order.id} className="rounded-2xl bg-zinc-50 px-3 py-2 text-sm">
            <p className="font-medium break-words">{orderTitle(order)}</p>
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

export default function AuctionStreamerHome() {
  const search = useSearchParams();
  const key = search.get("key") || "";
  const [stream, setStream] = useState<AuctionStream | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAtDraft, setStartedAtDraft] = useState("");
  const [editStartDraft, setEditStartDraft] = useState("");
  const [streamBusy, setStreamBusy] = useState(false);
  const [prizeDrafts, setPrizeDrafts] = useState<Record<string, string>>({});
  const [prizeBusy, setPrizeBusy] = useState<string | null>(null);
  const [hosts, setHosts] = useState<StreamHost[]>([]);
  const [hostId, setHostId] = useState("");
  const [mineView, setMineView] = useState(true);
  const [prizes, setPrizes] = useState<AuctionPrizeRun[]>([]);

  const refresh = useCallback(async () => {
    if (!key) {
      setError("Open this page from the streamer link (needs ?key=…).");
      setLive(false);
      return;
    }
    try {
      const res = await fetch(
        `/api/streamer-auctions/live?key=${encodeURIComponent(key)}`,
      );
      const data = (await res.json()) as {
        live?: boolean;
        stream?: AuctionStream | null;
        hosts?: StreamHost[];
        prizes?: AuctionPrizeRun[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Couldn't load the Auctions hub.");
        setLive(false);
        return;
      }
      setError(null);
      setLive(Boolean(data.live));
      setStream(data.stream || null);
      setHosts(data.hosts || []);
      setPrizes(data.prizes || []);
      const currentId = currentHostShift(data.stream?.hostShifts || [])?.hostId;
      if (currentId && !hostId) setHostId(currentId);
      if (data.stream?.start) {
        setEditStartDraft(toDatetimeLocalValue(data.stream.start));
      }
    } catch {
      setError("Couldn't reach the server.");
      setLive(false);
    }
  }, [key, hostId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!key || live !== true) return;
    const id = window.setInterval(() => {
      void refresh();
    }, 10_000);
    return () => window.clearInterval(id);
  }, [key, live, refresh]);

  const currentHost = currentHostShift(stream?.hostShifts || []);
  const summary = useMemo(() => {
    const orders = stream?.orders || [];
    const prizeCosts = stream?.prizeCosts || {};
    if (mineView && currentHost?.hostId) {
      return splitAuctionWheelsForHost(orders, prizeCosts, (created) =>
        timeBelongsToHost(stream?.hostShifts || [], currentHost.hostId, created),
      );
    }
    return splitAuctionWheels(orders, prizeCosts);
  }, [stream, mineView, currentHost?.hostId]);
  const wheelsNewestFirst = [...summary.wheels].reverse();
  const liveWheelId =
    live === true
      ? summary.wheels.find((wheel) => wheel.open)?.id || null
      : null;
  const visiblePrizes = useMemo(() => {
    if (mineView && currentHost?.hostId) {
      return prizes.filter(
        (prize) => !prize.hostId || prize.hostId === currentHost.hostId,
      );
    }
    return prizes;
  }, [prizes, mineView, currentHost?.hostId]);
  const prizeDays = useMemo(() => {
    const groups = new Map<string, AuctionPrizeRun[]>();
    for (const prize of visiblePrizes) {
      const key = dayKey(prize.created);
      const list = groups.get(key) || [];
      list.push(prize);
      groups.set(key, list);
    }
    return [...groups.entries()].map(([key, rows]) => ({
      key,
      label: dayLabel(rows[0]?.created || Date.now()),
      rows,
    }));
  }, [visiblePrizes]);

  const savePrizeCost = async (roundId: string) => {
    const raw = (prizeDrafts[roundId] ?? "").trim();
    const cost = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(cost) || cost < 0) {
      setError("Enter the prize cost.");
      return;
    }
    setPrizeBusy(roundId);
    setError(null);
    try {
      const res = await fetch("/api/streamer-auctions/prize-cost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, roundId, cost }),
      });
      const data = (await res.json()) as {
        error?: string;
        prizeCosts?: Record<string, number>;
      };
      if (!res.ok) {
        setError(data.error || "Couldn't save the prize cost.");
        return;
      }
      setStream((current) =>
        current
          ? { ...current, prizeCosts: data.prizeCosts || current.prizeCosts }
          : current,
      );
    } catch {
      setError("Couldn't save the prize cost.");
    } finally {
      setPrizeBusy(null);
    }
  };

  return (
    <main className="hub-page min-h-dvh">
      <div className="mx-auto w-full max-w-lg px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] md:max-w-7xl md:px-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
              Streamer hub second channel
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
              Turbo TCG Auctions
            </h1>
            <p className="mt-1 text-lg font-semibold tracking-tight">
              Your sales
            </p>
          </div>
          <ThemeToggle />
        </div>

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        {live === false && !error && (
          <section className="hub-card mt-6 max-w-xl rounded-3xl p-5 md:max-w-md">
            <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
              New
            </p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
              Start stream
            </h2>
            <p className="mt-2 text-sm text-zinc-500">
              Start when you go live. If TikTok already started, set that time
              and past orders get pulled in.
            </p>
            <p className="mt-4 text-sm text-zinc-500">Host</p>
            <div className="mt-1">
              <HostPicker
                hosts={hosts}
                value={hostId}
                disabled={streamBusy || !key}
                onChange={setHostId}
                onAdd={async (name) => {
                  const res = await fetch("/api/streamer-auctions/hosts", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ key, name }),
                  });
                  const data = (await res.json()) as {
                    host?: StreamHost;
                    hosts?: StreamHost[];
                    error?: string;
                  };
                  if (!res.ok || !data.host) {
                    setError(data.error || "Couldn't add that streamer.");
                    return;
                  }
                  setHosts(data.hosts || []);
                  setHostId(data.host.id);
                }}
              />
            </div>
            <label
              className="mt-4 block text-sm text-zinc-500"
              htmlFor="auction-streamer-started"
            >
              Stream started (optional)
            </label>
            <input
              id="auction-streamer-started"
              type="datetime-local"
              value={startedAtDraft}
              onChange={(event) => setStartedAtDraft(event.target.value)}
              className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
            />
            <button
              type="button"
              disabled={streamBusy || !key || !hostId}
              onClick={() => {
                void (async () => {
                  if (!hostId) {
                    setError("Pick a streamer.");
                    return;
                  }
                  setStreamBusy(true);
                  setError(null);
                  try {
                    let startedAt: number | undefined;
                    if (startedAtDraft.trim()) {
                      const parsed = new Date(startedAtDraft).getTime();
                      if (!Number.isFinite(parsed) || parsed <= 0) {
                        setError("Check the start time.");
                        return;
                      }
                      startedAt = parsed;
                    }
                    const res = await fetch("/api/streamer-auctions/start", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ key, startedAt, hostId }),
                    });
                    const data = (await res.json()) as { error?: string };
                    if (!res.ok) {
                      setError(data.error || "Couldn't start the stream.");
                      return;
                    }
                    setStartedAtDraft("");
                    await refresh();
                  } catch {
                    setError("Couldn't start the stream.");
                  } finally {
                    setStreamBusy(false);
                  }
                })();
              }}
              className="mt-5 w-full rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white disabled:bg-zinc-300"
            >
              {streamBusy
                ? "Starting…"
                : startedAtDraft.trim()
                  ? "Start & catch up"
                  : "Start stream"}
            </button>
          </section>
        )}

        {stream && (
          <div className="mt-6 md:grid md:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] md:items-start md:gap-6">
            <div className="hub-side">
            <Reveal>
              <section className="hub-live rounded-3xl p-5 sm:p-6">
                <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-white/70 uppercase">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                  Live
                </p>
                <h2 className="mt-2 text-2xl font-semibold">
                  {formatStreamTitle(stream.start)}
                </h2>
                <p className="mt-1 text-sm text-white/55">
                  Live · {formatUptime(stream.start)}
                  {currentHost?.name ? ` · ${currentHost.name}` : ""}
                </p>
                <p className="mt-4 text-sm text-white/55">Host</p>
                <div className="mt-1">
                  <HostPicker
                    hosts={hosts}
                    value={hostId}
                    tone="dark"
                    disabled={streamBusy || !key}
                    onChange={setHostId}
                    onAdd={async (name) => {
                      const res = await fetch("/api/streamer-auctions/hosts", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ key, name }),
                      });
                      const data = (await res.json()) as {
                        host?: StreamHost;
                        hosts?: StreamHost[];
                        error?: string;
                      };
                      if (!res.ok || !data.host) {
                        setError(data.error || "Couldn't add that streamer.");
                        return;
                      }
                      setHosts(data.hosts || []);
                      setHostId(data.host.id);
                    }}
                  />
                </div>
                <button
                  type="button"
                  disabled={streamBusy || !key || !hostId}
                  onClick={() => {
                    void (async () => {
                      setStreamBusy(true);
                      setError(null);
                      try {
                        const res = await fetch("/api/streamer-auctions/swap", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ key, hostId }),
                        });
                        const data = (await res.json()) as { error?: string };
                        if (!res.ok) {
                          setError(data.error || "Couldn't swap streamers.");
                          return;
                        }
                        setMineView(true);
                        await refresh();
                      } catch {
                        setError("Couldn't swap streamers.");
                      } finally {
                        setStreamBusy(false);
                      }
                    })();
                  }}
                  className="mt-3 w-full rounded-2xl bg-white/15 py-3 text-sm font-medium text-white disabled:opacity-50"
                >
                  {currentHost ? "Swap streamers" : "Set streamer"}
                </button>
                {currentHost ? (
                  <DayViewToggle
                    mine={mineView}
                    hostName={currentHost.name}
                    tone="dark"
                    onChange={setMineView}
                  />
                ) : null}
                <p className="mt-4 text-xs tracking-wide text-white/45 uppercase">
                  Sales
                </p>
                <p className="turbo-num mt-2 text-4xl">{money(summary.rev)}</p>

                <div className="mt-5 rounded-2xl bg-white/10 px-4 py-4">
                  <p className="text-[11px] tracking-wide text-white/45 uppercase">
                    Average spins
                  </p>
                  <p className="turbo-num mt-2 text-5xl">
                    {formatAverage(summary.averageSpins)}
                  </p>
                  <p className="mt-2 text-sm text-white/60">
                    {summary.completedSpins} spin
                    {summary.completedSpins === 1 ? "" : "s"}
                    {" ÷ "}
                    {summary.completedWheels} completed wheel
                    {summary.completedWheels === 1 ? "" : "s"}
                  </p>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-2 text-sm text-white/80">
                  <div>
                    <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                      Cost
                    </dt>
                    <dd className="turbo-num mt-1 text-lg">{money(summary.cost)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                      Fee {AUCTION_FEE_PCT}%
                    </dt>
                    <dd className="turbo-num mt-1 text-lg">{money(summary.fee)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                      Net
                    </dt>
                    <dd className="turbo-num mt-1 text-lg">{money(summary.net)}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                      Margin
                    </dt>
                    <dd className="turbo-num mt-1 text-lg">
                      {formatMargin(summary.net, summary.rev)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-sm text-white/55">
                  {summary.wheels.length} wheel
                  {summary.wheels.length === 1 ? "" : "s"}
                  {" · "}
                  {summary.gemCount} gem pack
                  {summary.gemCount === 1 ? "" : "s"}
                  {stream.lastPollMsg ? ` · ${stream.lastPollMsg}` : ""}
                </p>
                <label
                  className="mt-4 block text-sm text-white/55"
                  htmlFor="auction-streamer-edit-start"
                >
                  Edit start time
                </label>
                <input
                  id="auction-streamer-edit-start"
                  type="datetime-local"
                  value={editStartDraft}
                  onChange={(event) => setEditStartDraft(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-base text-white outline-none"
                />
                <button
                  type="button"
                  disabled={streamBusy || !key || !editStartDraft.trim()}
                  onClick={() => {
                    void (async () => {
                      const parsed = new Date(editStartDraft).getTime();
                      if (!Number.isFinite(parsed) || parsed <= 0) {
                        setError("Check the start time.");
                        return;
                      }
                      setStreamBusy(true);
                      setError(null);
                      try {
                        const res = await fetch("/api/streamer-auctions/start-time", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ key, startedAt: parsed }),
                        });
                        const data = (await res.json()) as { error?: string };
                        if (!res.ok) {
                          setError(data.error || "Couldn't update the start time.");
                          return;
                        }
                        await refresh();
                      } catch {
                        setError("Couldn't update the start time.");
                      } finally {
                        setStreamBusy(false);
                      }
                    })();
                  }}
                  className="mt-3 w-full rounded-2xl bg-white/15 py-3 text-sm font-medium text-white disabled:opacity-50"
                >
                  {streamBusy ? "Saving…" : "Save start time"}
                </button>
                <button
                  type="button"
                  disabled={streamBusy || !key}
                  onClick={() => {
                    void (async () => {
                      setStreamBusy(true);
                      setError(null);
                      try {
                        const res = await fetch("/api/streamer-auctions/end", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ key }),
                        });
                        const data = (await res.json()) as { error?: string };
                        if (!res.ok) {
                          setError(data.error || "Couldn't end the stream.");
                          return;
                        }
                        await refresh();
                      } catch {
                        setError("Couldn't end the stream.");
                      } finally {
                        setStreamBusy(false);
                      }
                    })();
                  }}
                  className="mt-3 w-full rounded-2xl bg-white/15 py-3 text-sm font-medium text-white disabled:opacity-50"
                >
                  {streamBusy ? "Ending…" : "End stream"}
                </button>
              </section>
            </Reveal>
            </div>

            <div className="mt-5 space-y-4 lg:mt-0">
              {wheelsNewestFirst.length === 0 ? (
                <p className="hub-card rounded-3xl px-4 py-8 text-center text-sm text-zinc-500">
                  Waiting for Auctions orders…
                </p>
              ) : (
                wheelsNewestFirst.map((wheel) => (
                  <Reveal key={wheel.id}>
                    <WheelCard
                      wheel={wheel}
                      live={wheel.id === liveWheelId}
                      draft={
                        prizeDrafts[wheel.id] ??
                        (wheel.prizeCost ? String(wheel.prizeCost) : "")
                      }
                      busy={prizeBusy === wheel.id}
                      onDraft={(value) =>
                        setPrizeDrafts((current) => ({
                          ...current,
                          [wheel.id]: value,
                        }))
                      }
                      onSave={() => {
                        void savePrizeCost(wheel.id);
                      }}
                    />
                  </Reveal>
                ))
              )}

              {summary.giveaways.length > 0 ? (
                <Reveal>
                  <section className="hub-card rounded-3xl p-5">
                    <p className="text-xs font-medium tracking-wide text-violet-500/80 uppercase">
                      Giveaways · {summary.giveaways.length}
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">
                      Logged here only — not wheel sales, not revenue.
                    </p>
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                      {[...summary.giveaways].reverse().map((order) => (
                        <li
                          key={order.id}
                          className="rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-950"
                        >
                          <p className="font-medium break-words">{orderTitle(order)}</p>
                          <p className="mt-0.5 text-violet-700/70">
                            {money(order.amount)} · {formatClock(order.created)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </section>
                </Reveal>
              ) : null}
            </div>
          </div>
        )}

        {!error && live !== null ? (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-zinc-500">Prizes ran</h2>
            <p className="mt-1 text-xs text-zinc-400">
              Grouped by day
              {mineView && currentHost ? ` · ${currentHost.name}` : ""}.
            </p>
            {prizeDays.length === 0 ? (
              <p className="hub-card mt-3 rounded-3xl p-5 text-sm text-zinc-500">
                No prizes ran yet.
              </p>
            ) : null}
            {prizeDays.length > 0 ? (
              <div className="mt-3 space-y-4">
                {prizeDays.map((day) => (
                  <section key={day.key} className="hub-card rounded-3xl p-5">
                    <div className="flex items-end justify-between gap-3">
                      <h3 className="text-lg font-semibold tracking-tight">
                        {day.label}
                      </h3>
                      <p className="text-sm text-zinc-500">
                        {day.rows.length} prize{day.rows.length === 1 ? "" : "s"}
                      </p>
                    </div>
                    <ul className="mt-3 space-y-2">
                      {day.rows.map((prize) => (
                        <li
                          key={prize.id}
                          className="flex items-start justify-between gap-3 rounded-2xl bg-zinc-50 px-3 py-2 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-medium break-words">{prize.title}</p>
                            <p className="mt-0.5 text-zinc-500">
                              Wheel {prize.wheel}
                              {" · "}
                              {formatClock(prize.created)}
                              {prize.hostName ? ` · ${prize.hostName}` : ""}
                              {prize.prizeCost
                                ? ` · cost ${money(prize.prizeCost)}`
                                : ""}
                            </p>
                          </div>
                          <p className="turbo-num shrink-0 text-base">
                            {money(prize.amount)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}
