"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { DashAuthGate, useDashAuth } from "@/dash/auth";
import { money } from "@/dash/streamCalc";
import {
  formatStreamWhen,
  listStreamBuckets,
  restoreStream,
  softDeleteStream,
  startStream,
  trashDaysLeft,
  watchTikTokStatus,
  type StreamSummary,
  type TikTokUiStatus,
} from "@/dash/streams";

function Streams() {
  const { user, signOutUser } = useDashAuth();
  const router = useRouter();
  const search = useSearchParams();
  const [streams, setStreams] = useState<StreamSummary[]>([]);
  const [deleted, setDeleted] = useState<StreamSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [startedAtDraft, setStartedAtDraft] = useState("");
  const [streamerCopied, setStreamerCopied] = useState(false);
  const [tiktok, setTiktok] = useState<TikTokUiStatus | null>(null);
  const [connectNote, setConnectNote] = useState<string | null>(null);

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
    return watchTikTokStatus(setTiktok);
  }, [user]);

  useEffect(() => {
    const status = search.get("tiktok");
    if (status === "connected") {
      setConnectNote("TikTok connected.");
      router.replace("/dash/streams");
      return;
    }
    if (status === "error") {
      setError(search.get("msg") || "TikTok connect failed.");
      router.replace("/dash/streams");
    }
  }, [search, router]);

  const live = streams.find((stream) => stream.status === "live") ?? null;

  const onStart = async () => {
    if (!user || busy) return;
    setBusy(true);
    setError(null);
    try {
      let startedAt: number | null = null;
      if (startedAtDraft.trim()) {
        const parsed = new Date(startedAtDraft).getTime();
        if (!Number.isFinite(parsed) || parsed <= 0) {
          setError("Check the start time.");
          setBusy(false);
          return;
        }
        if (parsed > Date.now() + 60_000) {
          setError("Start time can't be in the future.");
          setBusy(false);
          return;
        }
        startedAt = parsed;
      }
      const stream = await startStream(nameDraft, startedAt);
      setNameDraft("");
      setStartedAtDraft("");
      router.push(`/dash/streams/${stream.id}`);
    } catch {
      setError("Couldn't start the stream.");
      setBusy(false);
    }
  };

  const onDelete = async (stream: StreamSummary) => {
    if (deletingId) return;
    const ok = window.confirm(
      `Delete “${stream.name}”? It’ll sit in Recently deleted for 7 days.`,
    );
    if (!ok) return;
    setDeletingId(stream.id);
    setError(null);
    try {
      await softDeleteStream(stream.id);
      await refresh();
    } catch {
      setError("Couldn't delete that stream.");
    } finally {
      setDeletingId(null);
    }
  };

  const onRestore = async (stream: StreamSummary) => {
    if (deletingId) return;
    setDeletingId(stream.id);
    setError(null);
    try {
      await restoreStream(stream.id);
      await refresh();
    } catch {
      setError("Couldn't restore that stream.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="min-h-dvh bg-zinc-50 text-zinc-900">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link
              href="/dash"
              className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase"
            >
              ← Dash
            </Link>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">Streams</h1>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="shrink-0 rounded-lg px-3 py-2 text-sm text-zinc-500"
          >
            Sign out
          </button>
        </div>

        {connectNote && (
          <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {connectNote}
          </p>
        )}

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <section className="mt-6 rounded-2xl border border-zinc-200 bg-white p-5">
          <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
            TikTok Shop
          </p>
          {tiktok?.connected ? (
            <>
              <h2 className="mt-1 text-lg font-semibold tracking-tight">
                Connected
                {tiktok.shopName ? ` · ${tiktok.shopName}` : ""}
              </h2>
              <p className="mt-2 text-sm text-zinc-500">
                {tiktok.lastPollMsg}
                {tiktok.lastPollAt
                  ? ` · ${new Date(tiktok.lastPollAt).toLocaleTimeString()}`
                  : ""}
              </p>
            </>
          ) : (
            <>
              <h2 className="mt-1 text-lg font-semibold tracking-tight">
                Not connected
              </h2>
              <p className="mt-2 text-sm text-zinc-500">
                Connect once so live streams auto-pull orders.
              </p>
              <a
                href="/api/tiktok/connect"
                className="mt-4 flex w-full items-center justify-center rounded-2xl bg-zinc-900 py-3 text-sm font-medium text-white"
              >
                Connect TikTok
              </a>
            </>
          )}
        </section>

        <section className="mt-4 rounded-2xl border border-zinc-200 bg-white p-5">
          {live ? (
            <>
              <p className="text-xs font-medium tracking-[0.14em] text-emerald-600 uppercase">
                Live
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                {live.name}
              </h2>
              <p className="mt-2 text-sm text-zinc-500">
                {money(live.totals.net)} net
              </p>
              <Link
                href={`/dash/streams/${live.id}`}
                className="mt-5 flex w-full items-center justify-center rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white"
              >
                Open board
              </Link>
              <button
                type="button"
                onClick={async () => {
                  if (!user) return;
                  try {
                    const token = await user.getIdToken();
                    const res = await fetch("/api/streamer/link", {
                      headers: { Authorization: `Bearer ${token}` },
                    });
                    const data = (await res.json()) as {
                      url?: string | null;
                      configured?: boolean;
                    };
                    if (!data.configured || !data.url) {
                      setError(
                        "Set STREAMER_KEY in Vercel, redeploy, then copy again.",
                      );
                      return;
                    }
                    await navigator.clipboard.writeText(data.url);
                    setStreamerCopied(true);
                    window.setTimeout(() => setStreamerCopied(false), 1500);
                  } catch {
                    setError("Couldn't copy streamer link.");
                  }
                }}
                className="mt-2 w-full rounded-2xl border border-zinc-300 bg-white py-3 text-sm font-medium text-zinc-800"
              >
                {streamerCopied ? "Copied" : "Copy streamer cost link"}
              </button>
              <button
                type="button"
                disabled={deletingId === live.id}
                onClick={() => void onDelete(live)}
                className="mt-2 w-full rounded-2xl py-2.5 text-sm font-medium text-red-600 disabled:opacity-50"
              >
                {deletingId === live.id ? "Deleting…" : "Delete stream"}
              </button>
            </>
          ) : (
            <>
              <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
                New
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">
                Start stream
              </h2>
              <p className="mt-2 text-sm text-zinc-500">
                Already live on TikTok? Set when it started — we’ll pull past
                orders into break #s, then keep tracking new ones.
              </p>
              <label className="mt-4 block text-sm text-zinc-500" htmlFor="stream-name">
                Name
              </label>
              <input
                id="stream-name"
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
                placeholder="Friday main"
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
              />
              <label
                className="mt-4 block text-sm text-zinc-500"
                htmlFor="stream-started"
              >
                Stream started (optional)
              </label>
              <input
                id="stream-started"
                type="datetime-local"
                value={startedAtDraft}
                onChange={(event) => setStartedAtDraft(event.target.value)}
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
              />
              <p className="mt-1.5 text-xs text-zinc-400">
                Leave blank for now. Use local time when the show actually began.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onStart()}
                className="mt-5 w-full rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white disabled:bg-zinc-300"
              >
                {busy
                  ? "Starting…"
                  : startedAtDraft.trim()
                    ? "Start & catch up"
                    : "Start"}
              </button>
            </>
          )}
        </section>

        <section className="mt-8">
          <h2 className="text-sm font-medium text-zinc-500">Recent</h2>
          {loading ? (
            <p className="mt-3 text-sm text-zinc-400">Loading…</p>
          ) : streams.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-400">No streams yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
              {streams.map((stream) => (
                <li
                  key={stream.id}
                  className="flex items-center gap-1 px-2 py-1.5"
                >
                  <Link
                    href={`/dash/streams/${stream.id}`}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 px-2 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{stream.name}</p>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {formatStreamWhen(stream.start, stream.end)} ·{" "}
                        {money(stream.totals.net)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium tracking-wide uppercase ${
                        stream.status === "live"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-zinc-100 text-zinc-500"
                      }`}
                    >
                      {stream.status}
                    </span>
                  </Link>
                  <button
                    type="button"
                    disabled={deletingId === stream.id}
                    onClick={() => void onDelete(stream)}
                    className="shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium text-red-600 disabled:opacity-50"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {deleted.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-medium text-zinc-500">
              Recently deleted
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Gone for good after 7 days.
            </p>
            <ul className="mt-3 divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-dashed border-zinc-300 bg-zinc-50">
              {deleted.map((stream) => (
                <li
                  key={stream.id}
                  className="flex items-center gap-2 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-zinc-700">
                      {stream.name}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {trashDaysLeft(stream.deletedAt || 0)}d left ·{" "}
                      {money(stream.totals.net)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={deletingId === stream.id}
                    onClick={() => void onRestore(stream)}
                    className="shrink-0 rounded-lg px-3 py-2 text-xs font-medium text-zinc-800 disabled:opacity-50"
                  >
                    {deletingId === stream.id ? "…" : "Restore"}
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
          <main className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-400">
            Loading…
          </main>
        }
      >
        <Streams />
      </Suspense>
    </DashAuthGate>
  );
}
