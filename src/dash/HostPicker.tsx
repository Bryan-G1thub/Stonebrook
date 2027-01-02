"use client";

import { useState } from "react";
import type { StreamHost } from "./streamHosts";

export function HostFilter({
  hosts,
  value,
  onChange,
}: {
  hosts: StreamHost[];
  value: string;
  onChange: (hostId: string) => void;
}) {
  if (hosts.length === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <button
        type="button"
        onClick={() => onChange("")}
        className={`rounded-full px-3 py-1.5 text-sm ${
          !value ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600"
        }`}
      >
        Whole day
      </button>
      {hosts.map((host) => (
        <button
          key={host.id}
          type="button"
          onClick={() => onChange(host.id)}
          className={`rounded-full px-3 py-1.5 text-sm ${
            value === host.id
              ? "bg-zinc-900 text-white"
              : "bg-zinc-100 text-zinc-600"
          }`}
        >
          {host.name}
        </button>
      ))}
    </div>
  );
}

export function HostPicker({
  hosts,
  value,
  onChange,
  onAdd,
  disabled,
  tone = "light",
}: {
  hosts: StreamHost[];
  value: string;
  onChange: (hostId: string) => void;
  onAdd: (name: string) => Promise<void> | void;
  disabled?: boolean;
  tone?: "light" | "dark";
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const dark = tone === "dark";

  const add = async () => {
    const next = name.trim();
    if (!next || busy) return;
    setBusy(true);
    try {
      await onAdd(next);
      setName("");
      setAdding(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <select
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className={`min-w-0 flex-1 rounded-xl px-3 py-3 text-base outline-none ${
            dark
              ? "border border-white/20 bg-white/10 text-white"
              : "border border-zinc-300 bg-white text-zinc-900"
          }`}
        >
          <option value="">{hosts.length ? "Pick a streamer" : "Add a streamer"}</option>
          {hosts.map((host) => (
            <option key={host.id} value={host.id}>
              {host.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setAdding((open) => !open)}
          className={`size-12 shrink-0 rounded-xl text-2xl font-medium ${
            dark ? "bg-white/15 text-white" : "bg-zinc-900 text-white"
          } disabled:opacity-50`}
          aria-label="Add a streamer"
        >
          +
        </button>
      </div>
      {adding ? (
        <div className="mt-2 flex gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Streamer name"
            className={`min-w-0 flex-1 rounded-xl px-3 py-3 text-base outline-none ${
              dark
                ? "border border-white/20 bg-white/10 text-white placeholder:text-white/40"
                : "border border-zinc-300 bg-white text-zinc-900"
            }`}
          />
          <button
            type="button"
            disabled={disabled || busy || !name.trim()}
            onClick={() => void add()}
            className={`rounded-xl px-4 text-sm font-medium ${
              dark ? "bg-white text-zinc-900" : "bg-zinc-900 text-white"
            } disabled:opacity-50`}
          >
            {busy ? "Adding…" : "Add"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function DayViewToggle({
  mine,
  onChange,
  hostName,
  tone = "light",
}: {
  mine: boolean;
  onChange: (mine: boolean) => void;
  hostName?: string | null;
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  return (
    <div
      className={`mt-4 grid grid-cols-2 rounded-2xl p-1 ${
        dark ? "bg-white/10" : "bg-zinc-100"
      }`}
    >
      <button
        type="button"
        onClick={() => onChange(true)}
        className={`rounded-xl px-3 py-2 text-sm font-medium ${
          mine
            ? dark
              ? "bg-white text-zinc-900"
              : "bg-white text-zinc-900 shadow-sm"
            : dark
              ? "text-white/70"
              : "text-zinc-500"
        }`}
      >
        {hostName ? `${hostName}` : "My numbers"}
      </button>
      <button
        type="button"
        onClick={() => onChange(false)}
        className={`rounded-xl px-3 py-2 text-sm font-medium ${
          !mine
            ? dark
              ? "bg-white text-zinc-900"
              : "bg-white text-zinc-900 shadow-sm"
            : dark
              ? "text-white/70"
              : "text-zinc-500"
        }`}
      >
        Whole day
      </button>
    </div>
  );
}
