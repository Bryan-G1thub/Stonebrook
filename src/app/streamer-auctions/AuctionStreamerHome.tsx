"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { money } from "@/dash/streamCalc";
import { formatClock, formatStreamTitle, formatUptime } from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";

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
  lastPollAt: number | null;
  lastPollOk: boolean | null;
  lastPollMsg: string;
};

function toDatetimeLocalValue(ms: number) {
  const local = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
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

  const paidSales = (stream?.orders || [])
    .filter((order) => order.status === "paid")
    .reduce((sum, order) => sum + order.amount, 0);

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
              <p className="turbo-num mt-2 text-3xl">{money(paidSales)}</p>
              <p className="mt-2 text-sm text-white/55">
                {stream.orders.length} order
                {stream.orders.length === 1 ? "" : "s"}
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

            <ul className="mt-5 space-y-2">
              {stream.orders.length === 0 ? (
                <li className="hub-card rounded-3xl px-4 py-8 text-center text-sm text-zinc-500">
                  Waiting for Auctions orders…
                </li>
              ) : (
                stream.orders.map((order) => (
                  <li
                    key={order.id}
                    className="hub-card rounded-2xl px-4 py-3 text-sm"
                  >
                    <p className="font-medium break-words">
                      {order.productName || "Sale"}
                    </p>
                    <p className="mt-0.5 text-zinc-500">
                      {money(order.amount)} · {formatClock(order.created)}
                      {order.status !== "paid" ? ` · ${order.status}` : ""}
                    </p>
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
