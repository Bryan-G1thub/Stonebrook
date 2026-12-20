"use client";

import Link from "next/link";
import { DashAuthGate, useDashAuth } from "@/dash/auth";

function Home() {
  const { user, signOutUser } = useDashAuth();

  return (
    <main className="min-h-dvh bg-zinc-50 text-zinc-900">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase">
              Turbo
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">Dash</h1>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="shrink-0 rounded-lg px-3 py-2 text-sm text-zinc-500"
          >
            Sign out
          </button>
        </div>

        <p className="mt-2 text-sm text-zinc-500">{user?.email}</p>

        <div className="mt-8 grid gap-3">
          <Link
            href="/turbo-inventory"
            className="rounded-2xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-400"
          >
            <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
              Stock
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">Inventory</h2>
            <p className="mt-2 text-sm text-zinc-500">Scan in. Sell on show.</p>
          </Link>

          <Link
            href="/dash/streams"
            className="rounded-2xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-400"
          >
            <p className="text-xs font-medium tracking-[0.14em] text-zinc-400 uppercase">
              Live
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">Streams</h2>
            <p className="mt-2 text-sm text-zinc-500">
              Breaks. Rounds. P/L. Shared with the team.
            </p>
          </Link>
        </div>
      </div>
    </main>
  );
}

export default function DashHome() {
  return (
    <DashAuthGate>
      <Home />
    </DashAuthGate>
  );
}
