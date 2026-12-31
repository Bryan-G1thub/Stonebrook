"use client";

import Link from "next/link";
import { DashAuthGate, useDashAuth } from "@/dash/auth";
import { ThemeToggle, useTurboTheme } from "@/dash/theme";

function Home() {
  const { user, signOutUser } = useDashAuth();
  const { dark } = useTurboTheme();

  return (
    <main
      className={`relative flex min-h-dvh flex-col overflow-hidden ${
        dark ? "bg-black text-white" : "bg-white text-zinc-950"
      }`}
    >
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-8">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Turbo TCG
          </h1>
          <p className={`mt-1 text-sm ${dark ? "text-white/55" : "text-zinc-500"}`}>
            {user?.email}
          </p>
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void signOutUser()}
            className={`shrink-0 text-sm ${dark ? "text-white/45 hover:text-white" : "text-zinc-500 hover:text-zinc-900"}`}
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="flex min-h-dvh flex-1 flex-col md:flex-row">
        <Link
          href="/turbo-inventory"
          className={`group relative flex min-h-[50dvh] flex-1 items-center justify-center transition-[flex-grow,background-color] duration-500 ease-out md:min-h-dvh md:hover:grow-[1.12] ${
            dark ? "bg-zinc-950 md:hover:bg-zinc-900" : "bg-zinc-50 md:hover:bg-zinc-100"
          }`}
        >
          <span
            className={`text-5xl font-semibold tracking-tight transition-transform duration-500 ease-out sm:text-6xl md:text-7xl md:group-hover:scale-105 lg:text-8xl ${
              dark ? "text-white" : "text-zinc-950"
            }`}
          >
            Inventory
          </span>
        </Link>
        <Link
          href="/turbo/streams"
          className={`group relative flex min-h-[50dvh] flex-1 items-center justify-center border-t transition-[flex-grow,background-color] duration-500 ease-out md:min-h-dvh md:border-t-0 md:border-l md:hover:grow-[1.12] ${
            dark
              ? "border-white/10 bg-black md:hover:bg-zinc-900"
              : "border-zinc-200 bg-white md:hover:bg-zinc-50"
          }`}
        >
          <span
            className={`text-5xl font-semibold tracking-tight transition-transform duration-500 ease-out sm:text-6xl md:text-7xl md:group-hover:scale-105 lg:text-8xl ${
              dark ? "text-white" : "text-zinc-950"
            }`}
          >
            Streams
          </span>
        </Link>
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
