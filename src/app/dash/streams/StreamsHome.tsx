"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DashAuthGate, useDashAuth } from "@/dash/auth";
import {
  endStream,
  formatStreamWhen,
  listStreams,
  startStream,
  type BreakStream,
} from "@/dash/streams";

function Streams() {
  const { user, signOutUser } = useDashAuth();
  const [streams, setStreams] = useState<BreakStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  const refresh = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      setStreams(await listStreams(user.uid));
    } catch (caught) {
      const code =
        typeof caught === "object" && caught && "code" in caught
          ? String(caught.code)
          : "";
          setError(
        code === "permission-denied"
          ? "Firestore blocked. Allow breakTrackers/{yourUid} for signed-in users."
          : "Couldn't load streams.",
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const live = streams.find((stream) => stream.status === "live") ?? null;

  const onStart = async () => {
    if (!user || busy) return;
    setBusy(true);
    setError(null);
    try {
      await startStream(user.uid, nameDraft);
      setNameDraft("");
      await refresh();
    } catch {
      setError("Couldn't start the stream.");
    } finally {
      setBusy(false);
    }
  };

  const onEnd = async () => {
    if (!user || !live || busy) return;
    setBusy(true);
    setError(null);
    try {
      await endStream(user.uid, live.id);
      await refresh();
    } catch {
      setError("Couldn't end the stream.");
    } finally {
      setBusy(false);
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

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <section className="mt-6 rounded-2xl border border-zinc-200 bg-white p-5">
          {live ? (
            <>
              <p className="text-xs font-medium tracking-[0.14em] text-emerald-600 uppercase">
                Live
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">{live.name}</h2>
              <p className="mt-2 text-sm text-zinc-500">
                {formatStreamWhen(live.start, live.end)}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onEnd()}
                className="mt-5 w-full rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white disabled:bg-zinc-300"
              >
                {busy ? "Ending…" : "End stream"}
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
              <button
                type="button"
                disabled={busy}
                onClick={() => void onStart()}
                className="mt-5 w-full rounded-2xl bg-zinc-900 py-3.5 text-base font-medium text-white disabled:bg-zinc-300"
              >
                {busy ? "Starting…" : "Start"}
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
                <li key={stream.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{stream.name}</p>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {formatStreamWhen(stream.start, stream.end)}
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
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

export default function StreamsHome() {
  return (
    <DashAuthGate>
      <Streams />
    </DashAuthGate>
  );
}
