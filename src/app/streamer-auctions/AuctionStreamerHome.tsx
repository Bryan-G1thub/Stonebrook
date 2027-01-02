"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { formatMargin, money } from "@/dash/streamCalc";
import { formatClock, formatStreamTitle, formatUptime } from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";
import {
  AUCTION_FEE_PCT,
  GEM_PACK_COST,
  cleanAuctionTitle,
  splitAuctionWheels,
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
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

function toDatetimeLocalValue(ms: number) {
  const local = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function orderTitle(order: AuctionOrder) {
  return cleanAuctionTitle(order.productName) || "Sale";
}

function WheelCard({
  wheel,
  draft,
  busy,
  onDraft,
  onSave,
}: {
  wheel: AuctionWheel;
  draft: string;
  busy: boolean;
  onDraft: (value: string) => void;
  onSave: () => void;
}) {
  return (
    <section className="hub-card mt-5 rounded-3xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
            Wheel {wheel.number}
            {wheel.open ? " · live" : ""}
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">
            {wheel.prize
              ? orderTitle(wheel.prize)
              : "Prize still on the wheel"}
          </h2>
        </div>
        <div className="text-right">
          <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Sales
          </p>
          <p className="turbo-num mt-1 text-2xl">{money(wheel.rev)}</p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-zinc-50 px-3 py-2">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Gem packs
          </dt>
          <dd className="mt-1">
            {wheel.gemCount} · {money(wheel.gemCost)}
          </dd>
        </div>
        <div className="rounded-xl bg-zinc-50 px-3 py-2">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Prize cost
          </dt>
          <dd className="mt-1">{money(wheel.prizeCost)}</dd>
        </div>
        <div className="rounded-xl bg-zinc-50 px-3 py-2">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Fee {AUCTION_FEE_PCT}%
          </dt>
          <dd className="mt-1">{money(wheel.fee)}</dd>
        </div>
        <div className="rounded-xl bg-zinc-50 px-3 py-2">
          <dt className="text-[11px] tracking-wide text-zinc-400 uppercase">
            Margin
          </dt>
          <dd
            className={`mt-1 font-medium ${
              wheel.net >= 0 ? "text-emerald-600" : "text-red-600"
            }`}
          >
            {formatMargin(wheel.net, wheel.rev)} · {money(wheel.net)}
          </dd>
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
          className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />
        <button
          type="button"
          disabled={busy}
          onClick={onSave}
          className="shrink-0 rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white disabled:bg-zinc-300"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="mt-2 text-xs text-zinc-400">
        Gem packs are ${GEM_PACK_COST.toFixed(2)} each. Prize cost is entered here.
      </p>

      <ul className="mt-4 space-y-2">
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
      if (data.stream?.start) {
        setEditStartDraft(toDatetimeLocalValue(data.stream.start));
      }
    } catch {
      setError("Couldn't reach the server.");
      setLive(false);
    }
  }, [key]);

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

  const summary = useMemo(
    () => splitAuctionWheels(stream?.orders || [], stream?.prizeCosts || {}),
    [stream],
  );
  const wheelsNewestFirst = [...summary.wheels].reverse();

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
      <div className="mx-auto w-full max-w-lg px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
              Streamer hub second channel
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">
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
          <section className="hub-card mt-6 rounded-3xl p-5">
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
              disabled={streamBusy || !key}
              onClick={() => {
                void (async () => {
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
                      body: JSON.stringify({ key, startedAt }),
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
          <>
            <section className="hub-live mt-6 rounded-3xl p-5">
              <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-white/70 uppercase">
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                Live
              </p>
              <h2 className="mt-2 text-xl font-semibold">
                {formatStreamTitle(stream.start)}
              </h2>
              <p className="mt-1 text-sm text-white/55">
                Live · {formatUptime(stream.start)}
              </p>
              <p className="mt-3 text-xs tracking-wide text-zinc-500 uppercase">
                Sales
              </p>
              <p className="turbo-num mt-2 text-3xl">{money(summary.rev)}</p>
              <dl className="mt-4 grid grid-cols-2 gap-2 text-sm text-white/80">
                <div>
                  <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                    Cost
                  </dt>
                  <dd className="mt-1">{money(summary.cost)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                    Fee {AUCTION_FEE_PCT}%
                  </dt>
                  <dd className="mt-1">{money(summary.fee)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                    Net
                  </dt>
                  <dd className="mt-1">{money(summary.net)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] tracking-wide text-white/45 uppercase">
                    Margin
                  </dt>
                  <dd className="mt-1">{formatMargin(summary.net, summary.rev)}</dd>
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

            {wheelsNewestFirst.length === 0 ? (
              <p className="hub-card mt-5 rounded-3xl px-4 py-8 text-center text-sm text-zinc-500">
                Waiting for Auctions orders…
              </p>
            ) : (
              wheelsNewestFirst.map((wheel) => (
                <WheelCard
                  key={wheel.id}
                  wheel={wheel}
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
              ))
            )}

            {summary.giveaways.length > 0 ? (
              <section className="hub-card mt-5 rounded-3xl p-5">
                <p className="text-xs font-medium tracking-wide text-violet-500/80 uppercase">
                  Giveaways · {summary.giveaways.length}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  Logged here only — not wheel sales, not revenue.
                </p>
                <ul className="mt-3 space-y-2">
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
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
