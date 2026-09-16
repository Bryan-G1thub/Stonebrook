"use client";

import { useEffect, useMemo, useState } from "react";
import {
  generateId,
  loadPresets,
  loadSets,
  savePresets,
  saveSets,
} from "./lib/storage";
import {
  DEFAULT_STARTING_BID,
  effectiveTotalCost,
  netForSet,
  outputCost,
  outputCount,
  outputRevenue,
  outputRevenueAfterFees,
  tallyByItem,
  TIKTOK_KEEP_RATE,
  type ItemTally,
  type OutputLine,
  type OutputPreset,
  type SurpriseSet,
} from "./lib/types";

type View = "active" | "history" | "detail" | "presets";

function money(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return "—";
  return `$${n.toFixed(2)}`;
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

function parseAmount(value: string): number | null {
  const cleaned = value.replace(/[^0-9.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export default function BidsTool() {
  const [sets, setSets] = useState<SurpriseSet[]>([]);
  const [presets, setPresets] = useState<OutputPreset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>("active");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStartingBid, setDraftStartingBid] = useState(
    String(DEFAULT_STARTING_BID),
  );

  useEffect(() => {
    setSets(loadSets());
    setPresets(loadPresets());
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    saveSets(sets);
  }, [sets, loaded]);

  useEffect(() => {
    if (!loaded) return;
    savePresets(presets);
  }, [presets, loaded]);

  const active = useMemo(
    () => sets.find((s) => s.completedAt === null) ?? null,
    [sets],
  );

  const completed = useMemo(
    () =>
      [...sets]
        .filter((s) => s.completedAt !== null)
        .sort((a, b) =>
          (b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
        ),
    [sets],
  );

  const selected = useMemo(
    () => sets.find((s) => s.id === selectedId) ?? null,
    [sets, selectedId],
  );

  const updateActive = (patch: Partial<SurpriseSet>) => {
    if (!active) return;
    setSets((prev) =>
      prev.map((s) => (s.id === active.id ? { ...s, ...patch } : s)),
    );
  };

  const startNew = () => {
    if (active) return;
    const startingBid = parseAmount(draftStartingBid) ?? DEFAULT_STARTING_BID;
    const next: SurpriseSet = {
      id: generateId(),
      createdAt: new Date().toISOString(),
      completedAt: null,
      startingBid,
      currentBid: startingBid,
      outputLines: [],
      totalCost: null,
      prizeCost: null,
    };
    setSets((prev) => [next, ...prev]);
    setView("active");
  };

  const markDone = () => {
    if (!active) return;
    const id = active.id;
    const now = new Date().toISOString();
    setSets((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const tallied = outputCost(s);
        return {
          ...s,
          completedAt: now,
          totalCost: s.totalCost ?? (tallied > 0 ? tallied : null),
        };
      }),
    );
    setSelectedId(id);
    setView("detail");
  };

  const updateSet = (id: string, patch: Partial<SurpriseSet>) => {
    setSets((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  };

  const addPreset = (name: string, unitCost: number) => {
    const next: OutputPreset = {
      id: generateId(),
      name: name.trim().toUpperCase(),
      unitCost,
      createdAt: new Date().toISOString(),
    };
    setPresets((prev) => [...prev, next]);
  };

  const removePreset = (id: string) => {
    setPresets((prev) => prev.filter((p) => p.id !== id));
  };

  /** Log one auction win as its own line item. */
  const logOutput = (preset: OutputPreset, salePrice: number) => {
    if (!active) return;
    const activeId = active.id;
    const now = new Date().toISOString();

    setSets((prev) =>
      prev.map((s) => {
        if (s.id !== activeId) return s;
        const line: OutputLine = {
          id: generateId(),
          presetId: preset.id,
          name: preset.name,
          unitCost: preset.unitCost,
          salePrice,
          addedAt: now,
        };
        return {
          ...s,
          currentBid: salePrice,
          outputLines: [line, ...(s.outputLines ?? [])],
          totalCost: null,
        };
      }),
    );
  };

  const removeOutputLine = (lineId: string) => {
    if (!active) return;
    const activeId = active.id;
    setSets((prev) =>
      prev.map((s) => {
        if (s.id !== activeId) return s;
        return {
          ...s,
          outputLines: (s.outputLines ?? []).filter((l) => l.id !== lineId),
          totalCost: null,
        };
      }),
    );
  };

  const updateOutputLine = (
    lineId: string,
    patch: Partial<Pick<OutputLine, "salePrice">>,
  ) => {
    if (!active) return;
    const activeId = active.id;
    setSets((prev) =>
      prev.map((s) => {
        if (s.id !== activeId) return s;
        return {
          ...s,
          outputLines: (s.outputLines ?? []).map((l) =>
            l.id === lineId ? { ...l, ...patch } : l,
          ),
        };
      }),
    );
  };

  if (!loaded) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#111110] text-[#e8e6e3]/70">
        Loading…
      </div>
    );
  }

  return (
    <div
      className="min-h-dvh bg-[#111110] text-[#e8e6e3]"
      style={{ fontFamily: "var(--font-bids-body), system-ui, sans-serif" }}
    >
      <header className="sticky top-0 z-10 border-b border-white/[0.06] bg-[#111110]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-[10px] tracking-[0.22em] text-white/35 uppercase">
              Internal
            </p>
            <h1 className="text-lg font-medium tracking-tight">Surprise Sets</h1>
          </div>
          <div className="flex gap-1">
            {(
              [
                ["active", "Live"],
                ["history", "History"],
                ["presets", "Presets"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`rounded-md px-2.5 py-1.5 text-sm transition ${
                  view === id || (id === "history" && view === "detail")
                    ? "bg-white/10 text-white"
                    : "text-white/45 hover:text-white/80"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg px-4 py-6 pb-16">
        {view === "active" && !active && (
          <IdleStart
            draftStartingBid={draftStartingBid}
            onDraftStartingBid={setDraftStartingBid}
            onStart={startNew}
            historyCount={completed.length}
            onOpenHistory={() => setView("history")}
            onOpenPresets={() => setView("presets")}
            presetCount={presets.length}
          />
        )}

        {view === "active" && active && (
          <ActiveAuction
            set={active}
            presets={presets}
            onChange={updateActive}
            onLog={logOutput}
            onRemoveLine={removeOutputLine}
            onUpdateLine={updateOutputLine}
            onMarkDone={markDone}
            onManagePresets={() => setView("presets")}
          />
        )}

        {view === "history" && (
          <HistoryList
            sets={completed}
            onOpen={(id) => {
              setSelectedId(id);
              setView("detail");
            }}
            canStart={!active}
            onStart={() => {
              startNew();
              setView("active");
            }}
            draftStartingBid={draftStartingBid}
            onDraftStartingBid={setDraftStartingBid}
          />
        )}

        {view === "detail" && selected && (
          <SetDetail
            set={selected}
            onChange={(patch) => updateSet(selected.id, patch)}
            onBack={() => setView("history")}
            canStart={!active}
            onStart={() => {
              startNew();
              setView("active");
            }}
            draftStartingBid={draftStartingBid}
            onDraftStartingBid={setDraftStartingBid}
          />
        )}

        {view === "detail" && !selected && (
          <p className="text-white/50">Set not found.</p>
        )}

        {view === "presets" && (
          <PresetsManager
            presets={presets}
            onAdd={addPreset}
            onRemove={removePreset}
          />
        )}
      </main>
    </div>
  );
}

function LiveOverview({
  open,
  onToggle,
  count,
  revenue,
  afterFees,
  cost,
  tallies,
}: {
  open: boolean;
  onToggle: () => void;
  count: number;
  revenue: number;
  afterFees: number;
  cost: number;
  tallies: ItemTally[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#1a1918]">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03]"
        aria-expanded={open}
      >
        <div className="min-w-0">
          <p className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
            Overview
          </p>
          <p className="mt-0.5 text-sm text-white/70">
            {count} out · input {money(revenue)} · after fees {money(afterFees)}
          </p>
        </div>
        <span className="shrink-0 text-white/40" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-white/[0.06] px-4 py-3">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-white/45">Total input</dt>
              <dd className="tabular-nums text-white/85">{money(revenue)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-white/45">After TikTok 6%</dt>
              <dd className="tabular-nums text-emerald-400/90">
                {money(afterFees)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-white/45">Output cost</dt>
              <dd className="tabular-nums text-white/85">{money(cost)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-white/[0.06] pt-1.5">
              <dt className="text-white/45">Est. net</dt>
              <dd
                className={`tabular-nums ${
                  afterFees - cost >= 0
                    ? "text-emerald-400/90"
                    : "text-rose-400/90"
                }`}
              >
                {money(afterFees - cost)}
              </dd>
            </div>
          </dl>

          {tallies.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[10px] tracking-[0.16em] text-white/35 uppercase">
                By item
              </p>
              <ul className="space-y-1.5">
                {tallies.map((t) => (
                  <li
                    key={t.name}
                    className="flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{t.name}</span>
                      <span className="text-white/40"> ×{t.count}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-white/55">
                      {money(t.revenue)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-white/35">No sales logged yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

function IdleStart({
  draftStartingBid,
  onDraftStartingBid,
  onStart,
  historyCount,
  onOpenHistory,
  onOpenPresets,
  presetCount,
}: {
  draftStartingBid: string;
  onDraftStartingBid: (v: string) => void;
  onStart: () => void;
  historyCount: number;
  onOpenHistory: () => void;
  onOpenPresets: () => void;
  presetCount: number;
}) {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h2 className="text-2xl font-medium tracking-tight">Ready to run</h2>
        <p className="text-sm leading-relaxed text-white/45">
          Set the starting bid. During the auction, bump the current bid and tap
          a preset each time something sells — every win is its own line.
        </p>
      </div>

      <label className="block space-y-2">
        <span className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
          Starting bid
        </span>
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-white/35">
            $
          </span>
          <input
            inputMode="decimal"
            value={draftStartingBid}
            onChange={(e) => onDraftStartingBid(e.target.value)}
            className="w-full rounded-xl border border-white/[0.08] bg-[#1a1918] py-4 pr-4 pl-8 text-2xl font-medium outline-none focus:border-white/25"
          />
        </div>
      </label>

      <button
        type="button"
        onClick={onStart}
        className="w-full rounded-xl bg-[#e8e6e3] py-4 text-base font-medium text-[#111110] transition hover:bg-white active:scale-[0.99]"
      >
        Start surprise set
      </button>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={onOpenPresets}
          className="w-full text-sm text-white/40 transition hover:text-white/70"
        >
          {presetCount === 0
            ? "Add output presets (e.g. CHINESE PACK)"
            : `Manage ${presetCount} preset${presetCount === 1 ? "" : "s"}`}
        </button>
        {historyCount > 0 && (
          <button
            type="button"
            onClick={onOpenHistory}
            className="w-full text-sm text-white/40 transition hover:text-white/70"
          >
            View {historyCount} past set{historyCount === 1 ? "" : "s"}
          </button>
        )}
      </div>
    </div>
  );
}

function ActiveAuction({
  set,
  presets,
  onChange,
  onLog,
  onRemoveLine,
  onUpdateLine,
  onMarkDone,
  onManagePresets,
}: {
  set: SurpriseSet;
  presets: OutputPreset[];
  onChange: (patch: Partial<SurpriseSet>) => void;
  onLog: (preset: OutputPreset, salePrice: number) => void;
  onRemoveLine: (lineId: string) => void;
  onUpdateLine: (
    lineId: string,
    patch: Partial<Pick<OutputLine, "salePrice">>,
  ) => void;
  onMarkDone: () => void;
  onManagePresets: () => void;
}) {
  const [bidDraft, setBidDraft] = useState(String(set.currentBid));
  const [startingDraft, setStartingDraft] = useState(String(set.startingBid));

  useEffect(() => {
    setBidDraft(String(set.currentBid));
    setStartingDraft(String(set.startingBid));
  }, [set.id]);

  useEffect(() => {
    setBidDraft(String(set.currentBid));
  }, [set.currentBid]);

  const commitBid = (raw: string) => {
    const n = parseAmount(raw);
    if (n == null) {
      setBidDraft(String(set.currentBid));
      return;
    }
    onChange({ currentBid: n });
    setBidDraft(String(n));
  };

  const commitStarting = (raw: string) => {
    const n = parseAmount(raw);
    if (n == null) {
      setStartingDraft(String(set.startingBid));
      return;
    }
    const patch: Partial<SurpriseSet> = { startingBid: n };
    if (set.currentBid === set.startingBid) {
      patch.currentBid = n;
      setBidDraft(String(n));
    }
    onChange(patch);
    setStartingDraft(String(n));
  };

  const lines = set.outputLines ?? [];
  const count = outputCount(set);
  const revenue = outputRevenue(set);
  const afterFees = outputRevenueAfterFees(set);
  const cost = outputCost(set);
  const tallies = tallyByItem(set);
  const [overviewOpen, setOverviewOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-[11px] tracking-[0.18em] text-emerald-400/80 uppercase">
            Live auction
          </p>
          <p className="mt-1 text-sm text-white/40">
            Started {formatWhen(set.createdAt)}
          </p>
        </div>
        <label className="w-28 space-y-1 text-right">
          <span className="block text-[10px] tracking-[0.14em] text-white/35 uppercase">
            Start @
          </span>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-white/30">
              $
            </span>
            <input
              inputMode="decimal"
              value={startingDraft}
              onChange={(e) => setStartingDraft(e.target.value)}
              onBlur={() => commitStarting(startingDraft)}
              className="w-full rounded-lg border border-white/[0.08] bg-[#1a1918] py-2 pr-2 pl-6 text-right text-sm outline-none focus:border-white/25"
            />
          </div>
        </label>
      </div>

      <LiveOverview
        open={overviewOpen}
        onToggle={() => setOverviewOpen((v) => !v)}
        count={count}
        revenue={revenue}
        afterFees={afterFees}
        cost={cost}
        tallies={tallies}
      />

      <Field
        label="Current bid"
        hint="What the next item sells for. Raise it as the auction climbs, then tap a preset."
        prefix="$"
        inputMode="decimal"
        value={bidDraft}
        onChange={setBidDraft}
        onBlur={() => commitBid(bidDraft)}
        large
      />

      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
              Log a sale
            </p>
            <p className="mt-1 text-xs text-white/35">
              Each tap = one line @ {money(set.currentBid)} right now.
            </p>
          </div>
          <button
            type="button"
            onClick={onManagePresets}
            className="text-xs text-white/40 transition hover:text-white/70"
          >
            Edit presets
          </button>
        </div>

        {presets.length === 0 ? (
          <button
            type="button"
            onClick={onManagePresets}
            className="w-full rounded-xl border border-dashed border-white/15 px-4 py-6 text-sm text-white/45 transition hover:border-white/25 hover:text-white/70"
          >
            Add your first preset — e.g. CHINESE PACK @ $1.25
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  const n = parseAmount(bidDraft) ?? set.currentBid;
                  setBidDraft(String(n));
                  onLog(preset, n);
                }}
                className="rounded-xl border border-white/[0.08] bg-[#1a1918] px-3 py-3 text-left transition hover:border-white/20 hover:bg-[#1f1e1d] active:scale-[0.98]"
              >
                <span className="block text-sm font-medium tracking-tight">
                  {preset.name}
                </span>
                <span className="mt-1 block text-xs text-white/40">
                  cost {money(preset.unitCost)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <Stat label="Items" value={String(count)} />
          <Stat label="Input" value={money(revenue)} />
          <Stat label="After 6%" value={money(afterFees)} />
        </div>

        {lines.length > 0 && (
          <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
            {lines.map((line) => (
              <OutputLineRow
                key={line.id}
                line={line}
                editable
                onSalePriceChange={(salePrice) =>
                  onUpdateLine(line.id, { salePrice })
                }
                onRemove={() => onRemoveLine(line.id)}
              />
            ))}
          </ul>
        )}
      </section>

      <button
        type="button"
        onClick={onMarkDone}
        className="w-full rounded-xl border border-white/15 bg-white/[0.06] py-4 text-base font-medium transition hover:bg-white/10 active:scale-[0.99]"
      >
        Mark surprise set done
      </button>
    </div>
  );
}

function OutputLineRow({
  line,
  editable,
  onSalePriceChange,
  onRemove,
}: {
  line: OutputLine;
  editable?: boolean;
  onSalePriceChange?: (salePrice: number) => void;
  onRemove?: () => void;
}) {
  const [saleDraft, setSaleDraft] = useState(String(line.salePrice));

  useEffect(() => {
    setSaleDraft(String(line.salePrice));
  }, [line.salePrice]);

  const commitSale = () => {
    if (!onSalePriceChange) return;
    const n = parseAmount(saleDraft);
    if (n == null) {
      setSaleDraft(String(line.salePrice));
      return;
    }
    onSalePriceChange(n);
    setSaleDraft(String(n));
  };

  return (
    <li className="px-3 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-medium">{line.name}</p>
            <p className="shrink-0 text-[11px] tabular-nums text-white/35">
              {formatTime(line.addedAt)}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/45">
            <span>
              cost{" "}
              <span className="tabular-nums text-white/70">
                {money(line.unitCost)}
              </span>
            </span>
            {editable && onSalePriceChange ? (
              <label className="inline-flex items-center gap-1">
                <span>sold</span>
                <span className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-1.5 -translate-y-1/2 text-white/30">
                    $
                  </span>
                  <input
                    inputMode="decimal"
                    value={saleDraft}
                    onChange={(e) => setSaleDraft(e.target.value)}
                    onBlur={commitSale}
                    className="w-16 rounded border border-white/[0.08] bg-[#111110] py-0.5 pr-1 pl-4 tabular-nums text-white/80 outline-none focus:border-white/25"
                  />
                </span>
              </label>
            ) : (
              <span>
                sold{" "}
                <span className="tabular-nums text-white/70">
                  {money(line.salePrice)}
                </span>
              </span>
            )}
          </div>
        </div>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${line.name}`}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-white/40 transition hover:bg-white/5 hover:text-rose-300"
          >
            ×
          </button>
        )}
      </div>
    </li>
  );
}

function PresetsManager({
  presets,
  onAdd,
  onRemove,
}: {
  presets: OutputPreset[];
  onAdd: (name: string, unitCost: number) => void;
  onRemove: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [cost, setCost] = useState("");

  const submit = () => {
    const unitCost = parseAmount(cost);
    if (!name.trim() || unitCost == null) return;
    onAdd(name, unitCost);
    setName("");
    setCost("");
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-2xl font-medium tracking-tight">Output presets</h2>
        <p className="text-sm text-white/45">
          Name + unit cost. Tap on a live set to log one sale at the current
          bid.
        </p>
      </div>

      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1a1918] p-4">
        <label className="block space-y-1.5">
          <span className="text-[10px] tracking-[0.16em] text-white/35 uppercase">
            Name
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="CHINESE PACK"
            className="w-full rounded-lg border border-white/[0.08] bg-[#111110] px-3 py-2.5 outline-none focus:border-white/25"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[10px] tracking-[0.16em] text-white/35 uppercase">
            Unit cost
          </span>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/30">
              $
            </span>
            <input
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder="1.25"
              className="w-full rounded-lg border border-white/[0.08] bg-[#111110] py-2.5 pr-3 pl-7 outline-none focus:border-white/25"
            />
          </div>
        </label>
        <button
          type="button"
          onClick={submit}
          className="w-full rounded-lg bg-[#e8e6e3] py-2.5 text-sm font-medium text-[#111110] transition hover:bg-white"
        >
          Add preset
        </button>
      </div>

      {presets.length === 0 ? (
        <p className="text-sm text-white/40">No presets yet.</p>
      ) : (
        <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
          {presets.map((p) => (
            <li
              key={p.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="font-medium">{p.name}</p>
                <p className="mt-0.5 text-xs text-white/35">
                  {money(p.unitCost)} · added {formatWhen(p.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemove(p.id)}
                className="text-xs text-white/35 transition hover:text-rose-300"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryList({
  sets,
  onOpen,
  canStart,
  onStart,
  draftStartingBid,
  onDraftStartingBid,
}: {
  sets: SurpriseSet[];
  onOpen: (id: string) => void;
  canStart: boolean;
  onStart: () => void;
  draftStartingBid: string;
  onDraftStartingBid: (v: string) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-2xl font-medium tracking-tight">Past sets</h2>
        <p className="text-sm text-white/45">
          Open a set for the full sale log, or start the next one.
        </p>
      </div>

      {canStart && (
        <div className="flex gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/30">
              $
            </span>
            <input
              inputMode="decimal"
              value={draftStartingBid}
              onChange={(e) => onDraftStartingBid(e.target.value)}
              aria-label="Starting bid for next set"
              className="w-full rounded-xl border border-white/[0.08] bg-[#1a1918] py-3 pr-3 pl-7 outline-none focus:border-white/25"
            />
          </div>
          <button
            type="button"
            onClick={onStart}
            className="rounded-xl bg-[#e8e6e3] px-4 text-sm font-medium text-[#111110] transition hover:bg-white"
          >
            New set
          </button>
        </div>
      )}

      {!canStart && (
        <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm text-amber-200/80">
          A set is still live. Finish it before starting another.
        </p>
      )}

      {sets.length === 0 ? (
        <p className="text-sm text-white/40">No completed sets yet.</p>
      ) : (
        <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
          {sets.map((s) => {
            const net = netForSet(s);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {outputCount(s)} sold · {money(outputRevenue(s))}
                      <span className="text-white/40">
                        {" "}
                        → {money(outputRevenueAfterFees(s))}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-white/35">
                      {s.completedAt ? formatWhen(s.completedAt) : "—"}
                    </p>
                  </div>
                  <p
                    className={`shrink-0 text-sm tabular-nums ${
                      net == null
                        ? "text-white/30"
                        : net >= 0
                          ? "text-emerald-400/90"
                          : "text-rose-400/90"
                    }`}
                  >
                    {net == null ? "No costs" : money(net)}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SetDetail({
  set,
  onChange,
  onBack,
  canStart,
  onStart,
  draftStartingBid,
  onDraftStartingBid,
}: {
  set: SurpriseSet;
  onChange: (patch: Partial<SurpriseSet>) => void;
  onBack: () => void;
  canStart: boolean;
  onStart: () => void;
  draftStartingBid: string;
  onDraftStartingBid: (v: string) => void;
}) {
  const tallied = outputCost(set);
  const revenue = outputRevenue(set);
  const afterFees = outputRevenueAfterFees(set);
  const tallies = tallyByItem(set);
  const [totalDraft, setTotalDraft] = useState(
    set.totalCost != null
      ? String(set.totalCost)
      : tallied > 0
        ? String(tallied)
        : "",
  );
  const [prizeDraft, setPrizeDraft] = useState(
    set.prizeCost != null ? String(set.prizeCost) : "",
  );

  useEffect(() => {
    const nextTallied = outputCost(set);
    setTotalDraft(
      set.totalCost != null
        ? String(set.totalCost)
        : nextTallied > 0
          ? String(nextTallied)
          : "",
    );
    setPrizeDraft(set.prizeCost != null ? String(set.prizeCost) : "");
  }, [set.id]);

  const commitCost = (
    raw: string,
    key: "totalCost" | "prizeCost",
    setDraft: (v: string) => void,
  ) => {
    if (!raw.trim()) {
      onChange({ [key]: null });
      setDraft("");
      return;
    }
    const n = parseAmount(raw);
    if (n == null) {
      setDraft(set[key] != null ? String(set[key]) : "");
      return;
    }
    onChange({ [key]: n });
    setDraft(String(n));
  };

  const net = netForSet(set);
  const lines = set.outputLines ?? [];

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-white/40 transition hover:text-white/70"
      >
        ← History
      </button>

      <div>
        <p className="text-[11px] tracking-[0.18em] text-white/35 uppercase">
          Overview
        </p>
        <h2 className="mt-1 text-2xl font-medium tracking-tight">
          {set.completedAt ? formatWhen(set.completedAt) : "In progress"}
        </h2>
        <dl className="mt-3 space-y-1 text-sm text-white/45">
          <div className="flex justify-between gap-3">
            <dt>Started</dt>
            <dd className="tabular-nums text-white/70">
              {formatWhen(set.createdAt)}
            </dd>
          </div>
          {set.completedAt && (
            <div className="flex justify-between gap-3">
              <dt>Ended</dt>
              <dd className="tabular-nums text-white/70">
                {formatWhen(set.completedAt)}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Items out" value={String(outputCount(set))} />
        <Stat label="Total input" value={money(revenue)} />
        <Stat label="After TikTok 6%" value={money(afterFees)} />
        <Stat label="Total cost" value={money(effectiveTotalCost(set))} />
        <Stat
          label="Net"
          value={net == null ? "—" : money(net)}
          tone={net == null ? "muted" : net >= 0 ? "good" : "bad"}
        />
        <Stat label="Starting bid" value={money(set.startingBid)} />
      </div>

      {tallies.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
            Items out
          </p>
          <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
            {tallies.map((t) => (
              <li
                key={t.name}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {t.name}{" "}
                    <span className="text-white/40">×{t.count}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-white/35">
                    cost {money(t.cost)} · input {money(t.revenue)} · after fees{" "}
                    {money(t.revenue * TIKTOK_KEEP_RATE)}
                  </p>
                </div>
                <p className="shrink-0 text-sm tabular-nums text-white/70">
                  {t.count}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {lines.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
            Sale log
          </p>
          <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08]">
            {lines.map((line) => (
              <OutputLineRow key={line.id} line={line} />
            ))}
          </ul>
          <p className="text-xs text-white/35">
            Tallied cost from lines: {money(tallied)}
          </p>
        </div>
      )}

      <Field
        label="Total cost"
        hint="Prefilled from line costs — override if needed."
        prefix="$"
        inputMode="decimal"
        value={totalDraft}
        onChange={setTotalDraft}
        onBlur={() => commitCost(totalDraft, "totalCost", setTotalDraft)}
        placeholder="Optional"
      />

      <Field
        label="Prize cost"
        hint="Optional — cost of prizes if you want it separate."
        prefix="$"
        inputMode="decimal"
        value={prizeDraft}
        onChange={setPrizeDraft}
        onBlur={() => commitCost(prizeDraft, "prizeCost", setPrizeDraft)}
        placeholder="Optional"
      />

      {canStart ? (
        <div className="space-y-3 border-t border-white/[0.06] pt-6">
          <p className="text-sm text-white/45">Start the next surprise set</p>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/30">
                $
              </span>
              <input
                inputMode="decimal"
                value={draftStartingBid}
                onChange={(e) => onDraftStartingBid(e.target.value)}
                aria-label="Starting bid for next set"
                className="w-full rounded-xl border border-white/[0.08] bg-[#1a1918] py-3 pr-3 pl-7 outline-none focus:border-white/25"
              />
            </div>
            <button
              type="button"
              onClick={onStart}
              className="rounded-xl bg-[#e8e6e3] px-4 text-sm font-medium text-[#111110] transition hover:bg-white"
            >
              New set
            </button>
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm text-amber-200/80">
          Another set is still live.
        </p>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "muted" | "good" | "bad";
}) {
  const valueClass =
    tone === "good"
      ? "text-emerald-400"
      : tone === "bad"
        ? "text-rose-400"
        : tone === "muted"
          ? "text-white/35"
          : "text-[#e8e6e3]";

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#1a1918] px-4 py-3">
      <p className="text-[10px] tracking-[0.16em] text-white/35 uppercase">
        {label}
      </p>
      <p className={`mt-1 text-xl font-medium tabular-nums ${valueClass}`}>
        {value}
      </p>
    </div>
  );
}

function Field({
  label,
  hint,
  prefix,
  value,
  onChange,
  onBlur,
  inputMode,
  large,
  placeholder,
}: {
  label: string;
  hint?: string;
  prefix?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  inputMode: "decimal" | "numeric";
  large?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block space-y-2">
      <span className="text-[11px] tracking-[0.18em] text-white/40 uppercase">
        {label}
      </span>
      <div className="relative">
        {prefix && (
          <span
            className={`pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-white/35 ${
              large ? "text-xl" : ""
            }`}
          >
            {prefix}
          </span>
        )}
        <input
          inputMode={inputMode}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className={`w-full rounded-xl border border-white/[0.08] bg-[#1a1918] outline-none focus:border-white/25 ${
            large
              ? `py-4 text-3xl font-medium ${prefix ? "pr-4 pl-9" : "px-4"}`
              : `py-3 ${prefix ? "pr-3 pl-8" : "px-3"}`
          }`}
        />
      </div>
      {hint && <span className="block text-xs text-white/35">{hint}</span>}
    </label>
  );
}
