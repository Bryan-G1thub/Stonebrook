"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DayViewToggle, HostPicker } from "@/dash/HostPicker";
import { money } from "@/dash/streamCalc";
import { currentHostShift, type HostShift, type StreamHost } from "@/dash/streamHosts";
import { formatStreamTitle, formatUptime } from "@/dash/streamLabel";
import { ThemeToggle } from "@/dash/theme";

type PackRow = { key: string; name: string; qty: number; barcode?: string };
type ProductRow = { barcode: string; name: string };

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
  hostShifts?: HostShift[];
  currentHostId?: string | null;
  currentHostName?: string | null;
  viewHostId?: string | null;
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
          <span className="min-w-0 truncate text-zinc-700">{pack.name}</span>
          <span className="turbo-num text-base text-zinc-900">{pack.qty}</span>
        </li>
      ))}
    </ul>
  );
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

function formatAverage(value: number | null) {
  if (value == null) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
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
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [packQuery, setPackQuery] = useState<Record<string, string>>({});
  const [packBusy, setPackBusy] = useState<string | null>(null);
  const [startedAtDraft, setStartedAtDraft] = useState("");
  const [streamBusy, setStreamBusy] = useState(false);
  const [hosts, setHosts] = useState<StreamHost[]>([]);
  const [hostId, setHostId] = useState("");
  const [mineView, setMineView] = useState(true);
  const upcomingRef = useRef<BreakRow | null>(null);

  const refresh = useCallback(async () => {
    if (!key) {
      setError("Open this page from the streamer link (needs ?key=…).");
      setLive(false);
      return;
    }
    try {
      const filterHost =
        mineView && (stream?.currentHostId || hostId)
          ? stream?.currentHostId || hostId
          : "";
      const hostQuery = filterHost
        ? `&host=${encodeURIComponent(filterHost)}`
        : "";
      const res = await fetch(
        `/api/streamer/live?key=${encodeURIComponent(key)}${hostQuery}`,
      );
      const data = (await res.json()) as {
        live?: boolean;
        stream?: StreamView | null;
        hosts?: StreamHost[];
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
      setHosts(data.hosts || []);
      setWeek(data.week || null);
      setPast(data.past || []);
      const currentId =
        data.stream?.currentHostId ||
        currentHostShift(data.stream?.hostShifts || [])?.hostId ||
        "";
      if (currentId && !hostId) setHostId(currentId);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const pastStream of data.past || []) {
          for (const row of pastStream.breaks) {
            const packDraft = { ...(next[row.id] || {}) };
            for (const pack of row.packs) {
              const packKey = pack.key || pack.name;
              if (packDraft[packKey] == null) {
                packDraft[packKey] = pack.qty > 0 ? String(pack.qty) : "";
              }
            }
            next[row.id] = packDraft;
          }
        }
        return next;
      });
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
  }, [key, hostId, mineView, stream?.currentHostId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const addHost = async (name: string) => {
    const res = await fetch("/api/streamer/hosts", {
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
      throw new Error(data.error || "Couldn't add that streamer.");
    }
    setHosts(data.hosts || []);
    setHostId(data.host.id);
  };

  const swapHost = async () => {
    if (!hostId) {
      setError("Pick a streamer.");
      return;
    }
    setStreamBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/streamer/swap", {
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
  };

  useEffect(() => {
    if (!key) return;
    void fetch(`/api/streamer/products?key=${encodeURIComponent(key)}`)
      .then((res) => res.json() as Promise<{ products?: ProductRow[] }>)
      .then((data) => {
        if (data.products) setProducts(data.products);
      })
      .catch(() => {});
  }, [key]);

  const savePacks = async (roundId: string, streamId?: string) => {
    if (!key || savingId) return;
    const source = streamId
      ? past.find((item) => item.streamId === streamId) || null
      : stream;
    if (!source) return;
    const draft = drafts[roundId] || {};
    const row = source.breaks.find((item) => item.id === roundId);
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
        body: JSON.stringify({
          key,
          roundId,
          packs,
          streamId: streamId || source.streamId,
        }),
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
        const savedView = data.stream;
        if (streamId && streamId !== stream?.streamId) {
          setPast((prev) =>
            prev.map((item) =>
              item.streamId === savedView.streamId ? savedView : item,
            ),
          );
        } else {
          setStream(savedView);
          setLive(true);
          upcomingRef.current =
            savedView.breaks.find((b) => b.upcoming) || null;
        }
        const saved =
          savedView.breaks.find((b) => b.id === roundId) ||
          (row?.upcoming
            ? savedView.breaks.find((b) => b.breakNumber === row.breakNumber)
            : undefined);
        setDrafts((prev) => {
          const next = { ...prev };
          for (const item of savedView.breaks) {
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

  const updateBreakProduct = async (
    roundId: string,
    action: "add" | "remove",
    extra: { barcode?: string; costId?: string },
    streamId?: string,
  ) => {
    if (!key || packBusy) return;
    setPackBusy(roundId);
    setError(null);
    try {
      const res = await fetch("/api/streamer/break-product", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key, roundId, action, streamId, ...extra }),
      });
      const data = (await res.json()) as {
        stream?: StreamView;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Couldn't update packs.");
        return;
      }
      if (data.stream) {
        const savedView = data.stream;
        if (streamId && streamId !== stream?.streamId) {
          setPast((prev) =>
            prev.map((item) =>
              item.streamId === savedView.streamId ? savedView : item,
            ),
          );
        } else {
          setStream(savedView);
          setLive(true);
          upcomingRef.current =
            savedView.breaks.find((b) => b.upcoming) || null;
        }
        setDrafts((prev) => {
          const next = { ...prev };
          for (const item of savedView.breaks) {
            const packDraft = { ...(next[item.id] || {}) };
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
      if (action === "add") {
        setPackQuery((prev) => ({ ...prev, [roundId]: "" }));
      }
    } catch {
      setError("Couldn't update packs.");
    } finally {
      setPackBusy(null);
    }
  };

  return (
    <main className="hub-page min-h-dvh">
      <div className="mx-auto w-full max-w-lg px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] md:max-w-7xl md:px-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase">
              Streamer hub
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
              Turbo TCG
            </h1>
            <p className="mt-1 text-lg font-semibold tracking-tight">
              Your breaks
            </p>
          </div>
          <ThemeToggle />
        </div>

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="mt-6 md:grid md:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] md:items-start md:gap-6">
        <div className="hub-side">
        {live === false && !error && (
          <section className="hub-card mt-5 rounded-3xl p-5">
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
                  try {
                    await addHost(name);
                  } catch (caught) {
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "Couldn't add that streamer.",
                    );
                  }
                }}
              />
            </div>
            <label
              className="mt-4 block text-sm text-zinc-500"
              htmlFor="streamer-started"
            >
              Stream started (optional)
            </label>
            <input
              id="streamer-started"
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
                    const res = await fetch("/api/streamer/start", {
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
                {stream.currentHostName ? ` · ${stream.currentHostName}` : ""}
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
                    try {
                      await addHost(name);
                    } catch (caught) {
                      setError(
                        caught instanceof Error
                          ? caught.message
                          : "Couldn't add that streamer.",
                      );
                    }
                  }}
                />
              </div>
              <button
                type="button"
                disabled={streamBusy || !key || !hostId}
                onClick={() => void swapHost()}
                className="mt-3 w-full rounded-2xl bg-white/15 py-3 text-sm font-medium text-white disabled:opacity-50"
              >
                {stream.currentHostId
                  ? "Swap streamers"
                  : "Set streamer"}
              </button>
              {stream.currentHostId ? (
                <DayViewToggle
                  mine={mineView}
                  hostName={
                    hosts.find((host) => host.id === hostId)?.name ||
                    stream.currentHostName
                  }
                  tone="dark"
                  onChange={setMineView}
                />
              ) : null}
              <p className="mt-4 text-xs tracking-wide text-white/45 uppercase">
                Sales
              </p>
              <p className="turbo-num mt-2 text-4xl">
                {money(stream.salesTotal)}
              </p>
              <div className="mt-5 rounded-2xl bg-white/10 px-4 py-4">
                <p className="text-[11px] tracking-wide text-white/45 uppercase">
                  Spins / break
                </p>
                <p className="turbo-num mt-2 text-5xl">
                  {formatAverage(
                    stream.breakCount
                      ? stream.spinsTotal / stream.breakCount
                      : null,
                  )}
                </p>
                <p className="mt-2 text-sm text-white/60">
                  {stream.spinsTotal} spin
                  {stream.spinsTotal === 1 ? "" : "s"}
                  {" ÷ "}
                  {stream.breakCount} break
                  {stream.breakCount === 1 ? "" : "s"}
                </p>
              </div>
              <p className="mt-3 text-sm text-white/55">
                {stream.breakCount} break
                {stream.breakCount === 1 ? "" : "s"}
                {" · "}
                {stream.spinsTotal} spin
                {stream.spinsTotal === 1 ? "" : "s"}
                {" · "}
                {stream.packsRipped || 0} ripped
              </p>
              <p className="mt-4 text-xs tracking-wide text-white/45 uppercase">
                Ripped
              </p>
              <RippedList
                rows={stream.ripped || []}
                empty="No packs counted yet."
              />
              <button
                type="button"
                disabled={streamBusy || !key}
                onClick={() => {
                  void (async () => {
                    setStreamBusy(true);
                    setError(null);
                    try {
                      const res = await fetch("/api/streamer/end", {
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
                className="mt-4 w-full rounded-2xl bg-white/15 py-3 text-sm font-medium text-white disabled:opacity-50"
              >
                {streamBusy ? "Ending…" : "End stream"}
              </button>
            </section>
        )}
        </div>

        {stream && (
            <ul className="mt-5 space-y-4 md:mt-0">
              {stream.breaks.length === 0 ? (
                <li className="hub-card rounded-3xl px-4 py-8 text-center text-sm text-zinc-500">
                  Waiting for break # orders…
                </li>
              ) : (
                stream.breaks.map((row) => {
                  const current = live === true && row.id === stream.liveBreakId;
                  return (
                  <li key={row.id}>
                  <Reveal>
                  <section
                    aria-current={current ? "true" : undefined}
                    className={`hub-card rounded-3xl p-5 sm:p-6 ${
                      current
                        ? "hub-card-live hub-card-live-auction"
                        : row.upcoming
                          ? "opacity-80"
                          : row.duplicate
                            ? "ring-1 ring-amber-300"
                            : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        {current ? (
                          <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-semibold tracking-wide text-white uppercase">
                            <span className="size-1.5 animate-pulse rounded-full bg-white" />
                            Live now
                          </p>
                        ) : row.upcoming ? (
                          <p className="mb-2 inline-flex rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-zinc-600 uppercase">
                            Up next
                          </p>
                        ) : (
                          <p className="mb-2 inline-flex rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-zinc-600 uppercase">
                            Break done
                          </p>
                        )}
                        <p className={`break-num leading-none ${current ? "text-5xl" : "text-4xl"}`}>
                          {row.label}
                        </p>
                        {row.upcoming ? (
                          <p className="mt-2 text-sm text-zinc-500">
                            Waiting for orders. Packs count once this break starts.
                          </p>
                        ) : null}
                      </div>
                      {row.upcoming ? null : (
                        <div className="text-right">
                          <p className="text-[11px] tracking-wide text-zinc-400 uppercase">
                            Sales
                          </p>
                          <p className="turbo-num mt-1 text-3xl">
                            {money(row.sales)}
                          </p>
                          <p className="mt-2 text-xs text-zinc-500">
                            {row.spins} spin{row.spins === 1 ? "" : "s"}
                          </p>
                        </div>
                      )}
                    </div>

                    {row.duplicate && (
                      <p
                        className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"
                      >
                        {row.duplicateNote ||
                          "This break # looks duplicated — check with the team."}
                      </p>
                    )}

                    <div className="mt-4 space-y-2">
                      <p className="text-xs tracking-wide text-zinc-500 uppercase">
                        What you’re running
                      </p>
                      {row.upcoming && row.packs.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                          Add packs after this break starts.
                        </p>
                      ) : row.packs.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                          Search inventory and add the packs for this break.
                        </p>
                      ) : (
                        row.packs.map((pack) => {
                          const packKey = pack.key || pack.name;
                          return (
                            <div
                              key={packKey}
                              className="flex items-center gap-2 text-sm text-zinc-800"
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
                                className="turbo-num w-20 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-right text-base outline-none focus:border-zinc-900"
                              />
                              {!row.upcoming && (
                                <button
                                  type="button"
                                  disabled={packBusy === row.id}
                                  onClick={() =>
                                    void updateBreakProduct(row.id, "remove", {
                                      costId: pack.key,
                                    })
                                  }
                                  className="px-1 text-sm text-zinc-400"
                                  aria-label={`Remove ${pack.name}`}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                      {!row.upcoming && (
                        <div className="pt-1">
                          <input
                            value={packQuery[row.id] || ""}
                            onChange={(event) =>
                              setPackQuery((prev) => ({
                                ...prev,
                                [row.id]: event.target.value,
                              }))
                            }
                            placeholder="Search packs to add"
                            className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm outline-none placeholder:text-zinc-400 focus:border-zinc-900"
                          />
                          {(packQuery[row.id] || "").trim() ? (
                            <ul className="mt-2 space-y-1">
                              {products
                                .filter((product) => {
                                  const q = (packQuery[row.id] || "")
                                    .trim()
                                    .toLowerCase();
                                  return product.name
                                    .toLowerCase()
                                    .includes(q);
                                })
                                .filter(
                                  (product) =>
                                    !row.packs.some(
                                      (pack) =>
                                        (pack.barcode &&
                                          pack.barcode === product.barcode) ||
                                        pack.name === product.name,
                                    ),
                                )
                                .slice(0, 8)
                                .map((product) => (
                                  <li key={product.barcode}>
                                    <button
                                      type="button"
                                      disabled={packBusy === row.id}
                                      onClick={() =>
                                        void updateBreakProduct(
                                          row.id,
                                          "add",
                                          { barcode: product.barcode },
                                        )
                                      }
                                      className="w-full rounded-xl bg-zinc-50 px-3 py-2 text-left text-sm text-zinc-900"
                                    >
                                      {product.name}
                                    </button>
                                  </li>
                                ))}
                            </ul>
                          ) : null}
                        </div>
                      )}
                      {row.packs.length > 0 && (
                        <button
                          type="button"
                          disabled={savingId === row.id}
                          onClick={() => void savePacks(row.id)}
                          className="hub-save mt-2 w-full rounded-xl py-3.5 text-sm font-semibold disabled:opacity-50"
                        >
                          {savingId === row.id ? "Saving…" : "Save packs"}
                        </button>
                      )}
                    </div>
                  </section>
                  </Reveal>
                  </li>
                  );
                })
              )}
            </ul>
        )}
        </div>

        {week && (
          <section className="hub-card mt-8 rounded-3xl p-5">
            <p className="text-xs tracking-wide text-zinc-500 uppercase">
              This week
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

        {!error && (live !== null || past.length > 0) && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-zinc-500">Past streams</h2>
            {past.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500">No past streams yet.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {past.map((row) => {
                  const open = openPastId === row.streamId;
                  return (
                    <li
                      key={row.streamId}
                      className="hub-card rounded-3xl"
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
                            {formatStreamTitle(row.start)}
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
                        <p className="turbo-num shrink-0 text-xl">
                          {money(row.salesTotal)}
                        </p>
                      </button>
                      {open ? (
                        <div className="space-y-4 border-t border-zinc-100 px-4 py-3">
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
                              return (
                                <li
                                  key={breakRow.id}
                                  className="rounded-xl bg-zinc-50 px-3 py-3"
                                >
                                  <div className="flex items-center justify-between gap-3 text-sm">
                                    <span className="break-num text-xl text-zinc-800">
                                      {breakRow.label}
                                    </span>
                                    <span className="turbo-num text-base text-zinc-900">
                                      {money(breakRow.sales)}
                                    </span>
                                  </div>
                                  <div className="mt-3 space-y-2">
                                    {breakRow.packs.length === 0 ? (
                                      <p className="text-xs text-zinc-500">
                                        Search inventory and add the packs for
                                        this break.
                                      </p>
                                    ) : (
                                      breakRow.packs.map((pack) => {
                                        const packKey = pack.key || pack.name;
                                        return (
                                          <div
                                            key={packKey}
                                            className="flex items-center gap-2 text-sm text-zinc-800"
                                          >
                                            <span className="min-w-0 flex-1 leading-snug">
                                              {pack.name}
                                            </span>
                                            <input
                                              inputMode="numeric"
                                              value={
                                                drafts[breakRow.id]?.[packKey] ??
                                                ""
                                              }
                                              onChange={(event) =>
                                                setDrafts((prev) => ({
                                                  ...prev,
                                                  [breakRow.id]: {
                                                    ...(prev[breakRow.id] || {}),
                                                    [packKey]:
                                                      event.target.value,
                                                  },
                                                }))
                                              }
                                              placeholder="0"
                                              className="turbo-num w-20 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-right text-base outline-none focus:border-zinc-900"
                                            />
                                            <button
                                              type="button"
                                              disabled={packBusy === breakRow.id}
                                              onClick={() =>
                                                void updateBreakProduct(
                                                  breakRow.id,
                                                  "remove",
                                                  { costId: pack.key },
                                                  row.streamId,
                                                )
                                              }
                                              className="px-1 text-sm text-zinc-400"
                                              aria-label={`Remove ${pack.name}`}
                                            >
                                              ✕
                                            </button>
                                          </div>
                                        );
                                      })
                                    )}
                                    <div className="pt-1">
                                      <input
                                        value={packQuery[breakRow.id] || ""}
                                        onChange={(event) =>
                                          setPackQuery((prev) => ({
                                            ...prev,
                                            [breakRow.id]: event.target.value,
                                          }))
                                        }
                                        placeholder="Search packs to add"
                                        className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm outline-none placeholder:text-zinc-400 focus:border-zinc-900"
                                      />
                                      {(packQuery[breakRow.id] || "").trim() ? (
                                        <ul className="mt-2 space-y-1">
                                          {products
                                            .filter((product) => {
                                              const q = (
                                                packQuery[breakRow.id] || ""
                                              )
                                                .trim()
                                                .toLowerCase();
                                              return product.name
                                                .toLowerCase()
                                                .includes(q);
                                            })
                                            .filter(
                                              (product) =>
                                                !breakRow.packs.some(
                                                  (pack) =>
                                                    (pack.barcode &&
                                                      pack.barcode ===
                                                        product.barcode) ||
                                                    pack.name === product.name,
                                                ),
                                            )
                                            .slice(0, 8)
                                            .map((product) => (
                                              <li key={product.barcode}>
                                                <button
                                                  type="button"
                                                  disabled={
                                                    packBusy === breakRow.id
                                                  }
                                                  onClick={() =>
                                                    void updateBreakProduct(
                                                      breakRow.id,
                                                      "add",
                                                      {
                                                        barcode:
                                                          product.barcode,
                                                      },
                                                      row.streamId,
                                                    )
                                                  }
                                                  className="w-full rounded-xl bg-white px-3 py-2 text-left text-sm text-zinc-900"
                                                >
                                                  {product.name}
                                                </button>
                                              </li>
                                            ))}
                                        </ul>
                                      ) : null}
                                    </div>
                                    {breakRow.packs.length > 0 && (
                                      <button
                                        type="button"
                                        disabled={savingId === breakRow.id}
                                        onClick={() =>
                                          void savePacks(
                                            breakRow.id,
                                            row.streamId,
                                          )
                                        }
                                        className="hub-save mt-2 w-full rounded-xl py-3.5 text-sm font-semibold disabled:opacity-50"
                                      >
                                        {savingId === breakRow.id
                                          ? "Saving…"
                                          : "Save packs"}
                                      </button>
                                    )}
                                  </div>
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
