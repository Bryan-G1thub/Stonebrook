"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { Trash2, X } from "lucide-react";
import { inventoryAuth, inventoryDb, isFirebaseConfigured } from "@/turbo-inventory/firebase";
import { formatCents, parseDollarsToCents, parseQuantity } from "@/turbo-inventory/money";
import {
  bottomLot,
  newestFirst,
  stockCostCents,
  unitsOnHand,
} from "@/turbo-inventory/stack";
import { barcodesMatch, normalizeBarcode } from "@/turbo-inventory/barcode";
import { sellOneUnit, showLabel, undoSale } from "@/turbo-inventory/sell";
import {
  cacheDatabaseLocally,
  generateId,
  hasInventory,
  loadDatabase,
  parseDatabase,
  rememberChannel,
  saveDatabase,
  setActiveInventoryUser,
  upsertProduct,
} from "@/turbo-inventory/storage";
import {
  emptyDatabase,
  type InventoryDatabase,
  type Lot,
  type Sale,
} from "@/turbo-inventory/types";
import Scanner from "./Scanner";

type Step = "list" | "scan" | "details" | "sell-setup" | "sell";

type SessionScan = {
  id: string;
  name: string;
  detail: string;
  tone: "ok" | "bad";
};

function todayInputValue() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export default function SourcingApp() {
  const [database, setDatabase] = useState<InventoryDatabase>(emptyDatabase);
  const [loaded, setLoaded] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("list");
  const [barcode, setBarcode] = useState("");
  const [stockQuery, setStockQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [showDate, setShowDate] = useState(todayInputValue);
  const [channelDraft, setChannelDraft] = useState("");
  const [activeShow, setActiveShow] = useState<{ date: string; channel: string } | null>(null);
  const [sessionScans, setSessionScans] = useState<SessionScan[]>([]);
  const [confirmScan, setConfirmScan] = useState<SessionScan | null>(null);
  const databaseRef = useRef(database);
  databaseRef.current = database;

  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setLoadError("Firebase is not configured on this server.");
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(inventoryAuth(), (next) => {
      setUser(next);
      setActiveInventoryUser(next?.uid ?? null);
      setAuthReady(true);
      if (!next) {
        setDatabase(emptyDatabase());
        setLoaded(false);
        setLoadError(null);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    let migrated = false;
    const slow = window.setTimeout(() => {
      setLoadError(
        "Firestore has no database yet. In Firebase, open Firestore Database, create one in the United States, publish the rules, and refresh.",
      );
      setLoaded(true);
    }, 8000);
    const unsubscribe = onSnapshot(
      doc(inventoryDb(), "inventories", user.uid),
      (snapshot) => {
        window.clearTimeout(slow);
        if (!snapshot.exists()) {
          const local = loadDatabase();
          if (hasInventory(local) && !migrated) {
            migrated = true;
            saveDatabase(local);
            setDatabase(local);
          } else {
            setDatabase(emptyDatabase());
          }
          setLoaded(true);
          setLoadError(null);
          return;
        }
        const remote = parseDatabase(snapshot.data());
        cacheDatabaseLocally(remote);
        setDatabase(remote);
        setLoaded(true);
        setLoadError(null);
      },
      (error) => {
        window.clearTimeout(slow);
        const code = "code" in error ? String(error.code) : "";
        setLoadError(
          code === "permission-denied"
            ? "Signed in, but Firestore refused the inventory. Open Firestore, then Rules, and publish the rules that only let a signed-in user read their own inventory."
            : "Couldn't load the inventory. Check the connection and try again.",
        );
        setLoaded(true);
      },
    );
    return () => {
      window.clearTimeout(slow);
      unsubscribe();
    };
  }, [user]);

  const update = useCallback((recipe: (current: InventoryDatabase) => InventoryDatabase) => {
    setDatabase((current) => {
      const next = recipe(current);
      saveDatabase(next);
      return next;
    });
  }, []);

  const productsOnHand = useMemo(() => {
    const stocked = database.lots.filter((lot) => lot.remaining > 0);
    const barcodes = new Set(stocked.map((lot) => lot.barcode));
    return [...barcodes]
      .map((code) => ({
        barcode: code,
        name: database.products.find((product) => product.barcode === code)?.name || code,
        lots: stocked.filter((lot) => lot.barcode === code),
      }))
      .sort((a, b) => {
        const aLatest = newestFirst(a.lots)[0]?.createdAt ?? "";
        const bLatest = newestFirst(b.lots)[0]?.createdAt ?? "";
        return bLatest.localeCompare(aLatest);
      });
  }, [database]);

  const filteredProductsOnHand = useMemo(() => {
    const q = stockQuery.trim().toLowerCase();
    if (!q) return productsOnHand;
    return productsOnHand.filter(
      (product) =>
        product.name.toLowerCase().includes(q) ||
        product.barcode.toLowerCase().includes(q),
    );
  }, [productsOnHand, stockQuery]);

  const filteredSales = useMemo(() => {
    const q = stockQuery.trim().toLowerCase();
    if (!q) return database.sales;
    return database.sales.filter((sale) => {
      const name =
        database.products.find((product) => product.barcode === sale.barcode)
          ?.name || sale.barcode;
      return (
        name.toLowerCase().includes(q) ||
        sale.barcode.toLowerCase().includes(q) ||
        sale.stream.toLowerCase().includes(q)
      );
    });
  }, [database.products, database.sales, stockQuery]);

  const addLot = (input: { name: string; quantity: number; totalCostCents: number }) => {
    const id = generateId();
    const createdAt = new Date().toISOString();
    update((current) => {
      const code =
        current.products.find((item) => barcodesMatch(item.barcode, barcode))?.barcode ??
        current.lots.find((item) => barcodesMatch(item.barcode, barcode))?.barcode ??
        barcode;
      const lot: Lot = {
        id,
        barcode: code,
        quantity: input.quantity,
        remaining: input.quantity,
        totalCostCents: input.totalCostCents,
        createdAt,
      };
      return {
        ...current,
        products: upsertProduct(current.products, code, input.name),
        lots: [...current.lots, lot],
      };
    });
    setNotice(
      `Added ${input.quantity} × ${input.name} for ${formatCents(input.totalCostCents)}.`,
    );
    setStep("list");
  };

  const renameProduct = (code: string, name: string) => {
    update((current) => ({
      ...current,
      products: upsertProduct(current.products, code, name),
    }));
  };

  const removeLot = (lot: Lot) => {
    if (database.sales.some((sale) => sale.lotId === lot.id)) return;
    const name =
      database.products.find((product) => product.barcode === lot.barcode)?.name ||
      lot.barcode;
    if (!window.confirm(`Remove this layer of ${name}?`)) return;
    update((current) => ({
      ...current,
      lots: current.lots.filter((entry) => entry.id !== lot.id),
    }));
  };

  const openSell = () => {
    setNotice(null);
    setShowDate(todayInputValue());
    setChannelDraft(database.channels[0] ?? "");
    setStep("sell-setup");
  };

  const startScanning = () => {
    const channel = channelDraft.trim();
    if (!showDate || !channel) return;
    update((current) => ({
      ...current,
      channels: rememberChannel(current.channels, channel),
    }));
    setActiveShow({ date: showDate, channel });
    setSessionScans([]);
    setConfirmScan(null);
    setStep("sell");
  };

  const handleSellScan = (raw: string) => {
    if (!activeShow) return;

    const code = normalizeBarcode(raw);
    const id = generateId();
    const soldAt = new Date().toISOString();
    const result = sellOneUnit(databaseRef.current, code, activeShow, id, soldAt);
    if (result.status === "sold") {
      databaseRef.current = result.database;
      saveDatabase(result.database);
      setDatabase(result.database);
    }

    const scan: SessionScan =
      result.status === "sold"
        ? {
            id,
            name: result.name,
            detail: `Sold · ${formatCents(result.unitCostCents)} · ${result.remaining} left`,
            tone: "ok",
          }
        : {
            id,
            name: result.status === "empty" ? result.name : code,
            detail:
              result.status === "empty"
                ? "None left on hand"
                : `Nothing on hand matches ${code}`,
            tone: "bad",
          };

    setConfirmScan(scan);
    setSessionScans((scans) => [scan, ...scans].slice(0, 6));
    navigator.vibrate?.(result.status === "sold" ? [30, 40, 30] : [80]);
  };

  const undoLatest = () => {
    const latest = database.sales[0];
    if (!latest) return;
    update((current) => undoSale(current, latest.id));
    setSessionScans((scans) => scans.filter((scan) => scan.id !== latest.id));
    setConfirmScan(null);
  };

  const updateLotCost = (lotId: string, quantity: number, totalCostCents: number) => {
    update((current) => ({
      ...current,
      lots: current.lots.map((lot) =>
        lot.id === lotId && lot.remaining === lot.quantity
          ? { ...lot, quantity, remaining: quantity, totalCostCents }
          : lot,
      ),
    }));
  };

  if (!authReady || (user && !loaded && !loadError)) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-400">
        Loading...
      </main>
    );
  }

  if (!user) {
    if (loadError) {
      return (
        <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center bg-zinc-50 px-4 text-zinc-900">
          <h1 className="text-xl font-semibold">Inventory is offline</h1>
          <p className="mt-3 text-sm leading-6 text-zinc-600">{loadError}</p>
        </main>
      );
    }
    return <SignIn />;
  }

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center bg-zinc-50 px-4 text-zinc-900">
        <h1 className="text-xl font-semibold">Inventory is locked</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">{loadError}</p>
        <button
          type="button"
          onClick={() => void signOut(inventoryAuth())}
          className="mt-8 rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
        >
          Sign out
        </button>
      </main>
    );
  }

  if (step === "sell-setup") {
    const channel = channelDraft.trim();
    return (
      <SellSetup
        date={showDate}
        channel={channelDraft}
        savedChannels={database.channels}
        canStart={Boolean(showDate && channel)}
        onDate={setShowDate}
        onChannel={setChannelDraft}
        onStart={startScanning}
        onClose={() => setStep("list")}
      />
    );
  }

  if (step === "sell" && activeShow) {
    return (
      <Scanner
        continuous
        title={showLabel(activeShow.date, activeShow.channel)}
        onClose={() => setStep("list")}
        onScan={handleSellScan}
        header={
          <button
            type="button"
            onClick={() => setStep("sell-setup")}
            className="px-4 pt-1 pb-3 text-left text-base text-white/70"
          >
            Change date or channel
          </button>
        }
        paused={confirmScan !== null}
        panel={
          sessionScans.length > 0 ? (
            <RecentScans scans={sessionScans} onUndo={database.sales[0] ? undoLatest : undefined} />
          ) : null
        }
        overlay={
          confirmScan ? (
            <ScanConfirm
              scan={confirmScan}
              onNext={() => setConfirmScan(null)}
              onUndo={confirmScan.tone === "ok" && database.sales[0] ? undoLatest : undefined}
            />
          ) : null
        }
      />
    );
  }

  if (step === "scan") {
    return (
      <Scanner
        onClose={() => setStep("list")}
        onScan={(code) => {
          setBarcode(normalizeBarcode(code));
          setNotice(null);
          setStep("details");
        }}
      />
    );
  }

  if (step === "details") {
    const known = database.products.find((product) => product.barcode === barcode);
    const existingLots = database.lots.filter((lot) => lot.barcode === barcode);
    const bottom = bottomLot(database.lots, barcode);
    return (
      <ReceiptForm
        barcode={barcode}
        knownName={known?.name ?? ""}
        onHand={unitsOnHand(existingLots)}
        bottom={bottom}
        onRescan={() => setStep("scan")}
        onCancel={() => setStep("list")}
        onSave={addLot}
      />
    );
  }

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[calc(7.5rem+env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <a
              href="/dash"
              className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase"
            >
              ← Dash
            </a>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">Stock</h1>
          </div>
          <button
            type="button"
            onClick={() => void signOut(inventoryAuth())}
            className="shrink-0 rounded-lg px-3 py-2 text-sm text-zinc-500"
          >
            Sign out
          </button>
        </div>
        <p className="mt-2 text-sm leading-6 text-zinc-500">
          New receipts sit on top. A sale takes one unit from the bottom price,
          and records which show it sold on.
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3">
            <dt className="text-xs tracking-wide text-zinc-400 uppercase">On hand</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {unitsOnHand(database.lots)}
            </dd>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3">
            <dt className="text-xs tracking-wide text-zinc-400 uppercase">Cost of stock</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {formatCents(stockCostCents(database.lots))}
            </dd>
          </div>
        </dl>

        {notice && (
          <p className="mt-4 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-white">{notice}</p>
        )}

        {productsOnHand.length > 0 || database.sales.length > 0 ? (
          <label className="mt-5 block">
            <span className="sr-only">Search stock</span>
            <input
              type="search"
              value={stockQuery}
              onChange={(event) => setStockQuery(event.target.value)}
              placeholder="Search name or barcode"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
            />
          </label>
        ) : null}

        {productsOnHand.length === 0 ? (
          <p className="mt-16 text-center text-sm text-zinc-500">
            {database.sales.length > 0
              ? "Nothing left on hand."
              : "Nothing sourced yet. Scan the first barcode."}
          </p>
        ) : filteredProductsOnHand.length === 0 ? (
          <p className="mt-8 text-center text-sm text-zinc-500">
            No stock matches “{stockQuery.trim()}”.
          </p>
        ) : (
          <ul className="mt-6 space-y-4">
            {filteredProductsOnHand.map((product) => (
              <ProductStack
                key={product.barcode}
                barcode={product.barcode}
                name={product.name}
                lots={product.lots}
                onRename={(name) => renameProduct(product.barcode, name)}
                onRemove={removeLot}
                onUpdateCost={updateLotCost}
                canRemove={(lotId) => !database.sales.some((sale) => sale.lotId === lotId)}
              />
            ))}
          </ul>
        )}

        <SoldList
          sales={filteredSales}
          nameFor={(code) =>
            database.products.find((product) => product.barcode === code)?.name || code
          }
          latestId={database.sales[0]?.id}
          onUndo={undoLatest}
          queryActive={Boolean(stockQuery.trim())}
        />
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-2">
          <button
            type="button"
            onClick={openSell}
            className="rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
          >
            Sell
          </button>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setStep("scan");
            }}
            className="rounded-2xl border border-zinc-300 bg-white py-4 text-base font-medium"
          >
            Add product
          </button>
        </div>
      </div>
    </main>
  );
}

function signInMessage(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error ? String(error.code) : "";
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    code === "auth/invalid-email"
  ) {
    return "That email or password doesn't match the Firebase user.";
  }
  if (code === "auth/too-many-requests") return "Too many tries. Wait a minute and try again.";
  if (code === "auth/network-request-failed") return "Can't reach Firebase right now.";
  return "Sign-in failed.";
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await signInWithEmailAndPassword(inventoryAuth(), email.trim(), password);
    } catch (caught) {
      setError(signInMessage(caught));
      setPending(false);
    }
  };

  return (
    <main className="min-h-dvh bg-zinc-50 text-zinc-900">
      <form
        onSubmit={submit}
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <p className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase">
          Inventory
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-500">
          Use the email and password you added in Firebase. This phone stays signed in.
        </p>

        <label className="mt-8 block text-sm text-zinc-500" htmlFor="sign-in-email">
          Email
        </label>
        <input
          id="sign-in-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="sign-in-password">
          Password
        </label>
        <input
          id="sign-in-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={pending}
          className="mt-auto rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white disabled:bg-zinc-300"
        >
          {pending ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function ReceiptForm({
  barcode,
  knownName,
  onHand,
  bottom,
  onRescan,
  onCancel,
  onSave,
}: {
  barcode: string;
  knownName: string;
  onHand: number;
  bottom: Lot | null;
  onRescan: () => void;
  onCancel: () => void;
  onSave: (input: { name: string; quantity: number; totalCostCents: number }) => void;
}) {
  const [name, setName] = useState(knownName);
  const [quantity, setQuantity] = useState("1");
  const [totalPaid, setTotalPaid] = useState("");
  const [lookup, setLookup] = useState<"saved" | "loading" | "found" | "missing">(
    knownName ? "saved" : "loading",
  );
  const [error, setError] = useState("");
  const nameTouched = useRef(false);
  const totalRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (knownName) return;
    const controller = new AbortController();
    fetch(`/api/turbo-inventory/lookup?barcode=${encodeURIComponent(barcode)}`, {
      signal: controller.signal,
    })
      .then((response) => response.json())
      .then((data: { name?: string | null }) => {
        if (nameTouched.current) return;
        if (data.name) {
          setName(data.name);
          setLookup("found");
        } else {
          setLookup("missing");
        }
      })
      .catch(() => {
        if (controller.signal.aborted || nameTouched.current) return;
        setLookup("missing");
      });
    return () => controller.abort();
  }, [barcode, knownName]);

  useEffect(() => {
    if (lookup === "found" || lookup === "saved") totalRef.current?.focus();
  }, [lookup]);

  const parsedQuantity = parseQuantity(quantity);
  const parsedCents = parseDollarsToCents(totalPaid);
  const eachCents =
    parsedQuantity != null && parsedCents != null
      ? Math.round(parsedCents / parsedQuantity)
      : null;
  const exactSplit =
    parsedQuantity != null && parsedCents != null && parsedCents % parsedQuantity === 0;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName) {
      setError("Enter a name, or rescan if this is the wrong item.");
      return;
    }
    if (parsedQuantity == null) {
      setError("Quantity has to be at least 1.");
      return;
    }
    if (parsedCents == null) {
      setError("Enter the total you paid, like 140 or 140.00.");
      return;
    }
    onSave({ name: nextName, quantity: parsedQuantity, totalCostCents: parsedCents });
  };

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900">
      <form
        onSubmit={submit}
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Add to stack</h1>
          <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-base text-zinc-500">
            Cancel
          </button>
        </div>

        <label className="mt-6 block text-sm text-zinc-500" htmlFor="product-name">
          Name
        </label>
        <GrowingTextarea
          id="product-name"
          value={name}
          focus={lookup === "missing"}
          placeholder={lookup === "loading" ? "Finding this product..." : "Product name"}
          onChange={(event) => {
            nameTouched.current = true;
            setName(event.target.value);
            setError("");
          }}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg leading-snug outline-none focus:border-zinc-900"
        />
        <p className="mt-2 text-sm text-zinc-500">
          {lookup === "loading" && "Checking the product catalog..."}
          {lookup === "found" && "Name is filled in. Enter quantity and what you paid."}
          {lookup === "missing" &&
            "This barcode is not in the catalog yet. Type the name once and it will stick for next time."}
          {lookup === "saved" && "This barcode is already saved. Enter quantity and what you paid."}
        </p>

        <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-3 py-3">
          <div className="min-w-0">
            <p className="text-xs tracking-wide text-zinc-400 uppercase">Barcode</p>
            <p className="truncate text-sm tabular-nums">{barcode}</p>
          </div>
          <button
            type="button"
            onClick={onRescan}
            className="shrink-0 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium"
          >
            Rescan
          </button>
        </div>

        {onHand > 0 && bottom && (
          <p className="mt-4 text-sm leading-6 text-zinc-600">
            {onHand} already on hand. The bottom price is{" "}
            {formatCents(Math.round(bottom.totalCostCents / bottom.quantity))}, and a sale
            uses that first. This receipt goes on top.
          </p>
        )}

        <div className="mt-6">
          <p className="text-sm text-zinc-500">Quantity</p>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setQuantity(String(Math.max(1, (parsedQuantity ?? 1) - 1)))
              }
              className="h-12 w-12 rounded-xl border border-zinc-300 bg-white text-xl"
              aria-label="Decrease quantity"
            >
              −
            </button>
            <input
              inputMode="numeric"
              value={quantity}
              onChange={(event) => {
                setQuantity(event.target.value);
                setError("");
              }}
              className="h-12 min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white text-center text-lg tabular-nums outline-none focus:border-zinc-900"
              aria-label="Quantity"
            />
            <button
              type="button"
              onClick={() =>
                setQuantity(String(Math.min(100_000, (parsedQuantity ?? 0) + 1)))
              }
              className="h-12 w-12 rounded-xl border border-zinc-300 bg-white text-xl"
              aria-label="Increase quantity"
            >
              +
            </button>
          </div>
        </div>

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="total-paid">
          Total paid
        </label>
        <input
          id="total-paid"
          ref={totalRef}
          inputMode="decimal"
          value={totalPaid}
          placeholder="140.00"
          onChange={(event) => {
            setTotalPaid(event.target.value);
            setError("");
          }}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg tabular-nums outline-none focus:border-zinc-900"
        />
        <p className="mt-2 text-sm text-zinc-500">
          {eachCents == null || parsedQuantity == null || parsedCents == null
            ? "Bought 4 for $140? Set quantity to 4 and total paid to 140."
            : exactSplit
              ? `${parsedQuantity} for ${formatCents(parsedCents)} is ${formatCents(eachCents)} each.`
              : `${parsedQuantity} for ${formatCents(parsedCents)}, about ${formatCents(eachCents)} each.`}
        </p>

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          className="mt-auto rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
        >
          Add to stack
        </button>
      </form>
    </main>
  );
}

function ProductStack({
  barcode,
  name,
  lots,
  onRename,
  onRemove,
  onUpdateCost,
  canRemove,
}: {
  barcode: string;
  name: string;
  lots: Lot[];
  onRename: (name: string) => void;
  onRemove: (lot: Lot) => void;
  onUpdateCost: (lotId: string, quantity: number, totalCostCents: number) => void;
  canRemove: (lotId: string) => boolean;
}) {
  const [draftName, setDraftName] = useState(name);
  const ordered = newestFirst(lots);
  const bottom = bottomLot(lots, barcode);
  const onHand = unitsOnHand(lots);

  useEffect(() => {
    setDraftName(name);
  }, [name]);

  return (
    <li className="rounded-2xl border border-zinc-200 bg-white p-4">
      <GrowingTextarea
        value={draftName}
        ariaLabel={`Name for ${barcode}`}
        onChange={(event) => setDraftName(event.target.value)}
        onBlur={() => {
          const next = draftName.trim();
          if (!next || next === name) {
            setDraftName(name);
            return;
          }
          onRename(next);
        }}
        className="w-full bg-transparent text-lg font-semibold leading-snug outline-none"
      />
      <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">{barcode}</p>
      <p className="mt-3 text-sm text-zinc-600">
        {onHand} on hand
        {bottom
          ? ` · bottom price ${formatCents(Math.round(bottom.totalCostCents / bottom.quantity))}`
          : ""}
      </p>
      <ol className="mt-3 space-y-2">
        {ordered.map((lot) => (
          <LotRow
            key={lot.id}
            lot={lot}
            isBottom={lot.id === bottom?.id}
            onRemove={() => onRemove(lot)}
            canRemove={canRemove(lot.id)}
            onUpdateCost={(quantity, totalCostCents) =>
              onUpdateCost(lot.id, quantity, totalCostCents)
            }
          />
        ))}
      </ol>
    </li>
  );
}

function GrowingTextarea({
  value,
  onChange,
  onBlur,
  id,
  focus,
  placeholder,
  className,
  ariaLabel,
}: {
  value: string;
  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onBlur?: () => void;
  id?: string;
  focus?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);

  return (
    <textarea
      ref={ref}
      id={id}
      rows={1}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={onChange}
      onBlur={onBlur}
      className={`resize-none overflow-hidden ${className ?? ""}`}
    />
  );
}

function SellSetup({
  date,
  channel,
  savedChannels,
  canStart,
  onDate,
  onChannel,
  onStart,
  onClose,
}: {
  date: string;
  channel: string;
  savedChannels: string[];
  canStart: boolean;
  onDate: (value: string) => void;
  onChannel: (value: string) => void;
  onStart: () => void;
  onClose: () => void;
}) {
  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900">
      <form
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        onSubmit={(event) => {
          event.preventDefault();
          if (canStart) onStart();
        }}
      >
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Sell</h1>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-base text-zinc-500">
            Cancel
          </button>
        </div>
        <p className="mt-2 text-sm text-zinc-500">
          Set the show first. Then each scan sells one unit from the bottom of the stack.
        </p>

        <label className="mt-8 block text-sm text-zinc-500" htmlFor="show-date">
          Date
        </label>
        <input
          id="show-date"
          type="date"
          required
          value={date}
          onChange={(event) => onDate(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg outline-none focus:border-zinc-900"
        />

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="show-channel">
          Channel
        </label>
        <input
          id="show-channel"
          value={channel}
          autoFocus
          placeholder="Tiktok second channel"
          onChange={(event) => onChannel(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg outline-none focus:border-zinc-900"
        />
        {savedChannels.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {savedChannels.map((saved) => (
              <button
                key={saved}
                type="button"
                onClick={() => onChannel(saved)}
                className={`rounded-full border px-4 py-2.5 text-sm ${
                  saved.toLowerCase() === channel.trim().toLowerCase()
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-300 bg-white"
                }`}
              >
                {saved}
              </button>
            ))}
          </div>
        )}

        <button
          type="submit"
          disabled={!canStart}
          className="mt-auto rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white disabled:bg-zinc-300"
        >
          Start scanning
        </button>
      </form>
    </main>
  );
}

function ScanConfirm({
  scan,
  onNext,
  onUndo,
}: {
  scan: SessionScan;
  onNext: () => void;
  onUndo?: () => void;
}) {
  const sold = scan.tone === "ok";

  return (
    <div
      className="flex h-full items-end justify-center overflow-y-auto bg-black/75 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
      role="dialog"
      aria-modal="true"
      onClick={onNext}
    >
      <div
        className="relative w-full max-w-sm rounded-3xl bg-white p-6 pt-12 text-zinc-900 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onNext}
          className="absolute top-2 right-2 flex size-11 items-center justify-center rounded-full text-zinc-500"
        >
          <X className="size-5" />
        </button>
        <p className={`text-sm font-semibold tracking-[0.16em] uppercase ${sold ? "text-emerald-700" : "text-red-600"}`}>
          {sold ? "Scanned" : "Not sold"}
        </p>
        <h2 className="mt-3 text-2xl font-semibold leading-tight">{scan.name}</h2>
        <p className="mt-2 text-base text-zinc-600">{scan.detail}</p>
        <button
          type="button"
          autoFocus
          onClick={onNext}
          className="mt-6 w-full rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
        >
          Scan next
        </button>
        {onUndo && (
          <button type="button" onClick={onUndo} className="mt-3 w-full py-2 text-sm text-zinc-500">
            Undo this scan
          </button>
        )}
      </div>
    </div>
  );
}

function RecentScans({
  scans,
  onUndo,
}: {
  scans: SessionScan[];
  onUndo?: () => void;
}) {
  return (
    <div className="max-h-28 overflow-y-auto border-t border-zinc-200 bg-white text-zinc-900">
      <p className="px-4 pt-3 text-xs font-medium tracking-wide text-zinc-400 uppercase">
        Recent scans
      </p>
      <ul>
        {scans.map((scan, index) => (
          <li
            key={scan.id}
            className={`flex items-start justify-between gap-3 px-4 py-2.5 ${
              index === 0 ? (scan.tone === "bad" ? "bg-red-50" : "bg-emerald-50") : ""
            }`}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{scan.name}</p>
              <p className={`text-xs ${scan.tone === "bad" ? "text-red-600" : "text-zinc-500"}`}>
                {scan.detail}
              </p>
            </div>
            {index === 0 && scan.tone === "ok" && onUndo && (
              <button type="button" onClick={onUndo} className="shrink-0 px-2 py-2 text-sm underline">
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SoldList({
  sales,
  nameFor,
  latestId,
  onUndo,
  queryActive = false,
}: {
  sales: Sale[];
  nameFor: (barcode: string) => string;
  latestId?: string;
  onUndo: () => void;
  queryActive?: boolean;
}) {
  if (sales.length === 0) {
    if (!queryActive) return null;
    return (
      <section className="mt-8">
        <h2 className="text-sm font-medium tracking-wide text-zinc-400 uppercase">
          Sold
        </h2>
        <p className="mt-3 text-sm text-zinc-500">No sold items match.</p>
      </section>
    );
  }

  const groups: { stream: string; sales: Sale[] }[] = [];
  for (const sale of sales) {
    const group = groups.find((entry) => entry.stream === sale.stream);
    if (group) group.sales.push(sale);
    else groups.push({ stream: sale.stream, sales: [sale] });
  }

  return (
    <section className="mt-8">
      <h2 className="text-sm font-medium tracking-wide text-zinc-400 uppercase">Sold</h2>
      <ul className="mt-3 space-y-4">
        {groups.map((group) => (
          <li key={group.stream} className="rounded-2xl border border-zinc-200 bg-white p-4">
            <p className="font-medium">{group.stream}</p>
            <ul className="mt-2 space-y-2">
              {group.sales.map((sale) => (
                <li key={sale.id} className="flex items-start justify-between gap-3 text-sm">
                  <span className="min-w-0 break-words">
                    {nameFor(sale.barcode)}
                    <span className="mt-0.5 block text-xs text-zinc-500">
                      {formatCents(sale.unitCostCents)} ·{" "}
                      {new Intl.DateTimeFormat("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      }).format(new Date(sale.soldAt))}
                    </span>
                  </span>
                  {sale.id === latestId && (
                    <button type="button" onClick={onUndo} className="shrink-0 px-2 py-2 text-sm text-zinc-500 underline">
                      Undo
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LotRow({
  lot,
  isBottom,
  onRemove,
  onUpdateCost,
  canRemove,
}: {
  lot: Lot;
  isBottom: boolean;
  onRemove: () => void;
  onUpdateCost: (quantity: number, totalCostCents: number) => void;
  canRemove: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [quantity, setQuantity] = useState(String(lot.quantity));
  const [totalPaid, setTotalPaid] = useState((lot.totalCostCents / 100).toFixed(2));
  const [error, setError] = useState("");
  const canEdit = lot.remaining === lot.quantity;
  const each = Math.round(lot.totalCostCents / lot.quantity);
  const when = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(lot.createdAt));

  const save = () => {
    const nextQuantity = parseQuantity(quantity);
    const nextCents = parseDollarsToCents(totalPaid);
    if (nextQuantity == null || nextCents == null) {
      setError("Enter a quantity and the total you paid.");
      return;
    }
    onUpdateCost(nextQuantity, nextCents);
    setEditing(false);
    setError("");
  };

  return (
    <li className="rounded-xl bg-zinc-50 px-3 py-3">
      {editing ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-500">
              Quantity
              <input
                value={quantity}
                inputMode="numeric"
                onChange={(event) => setQuantity(event.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
              />
            </label>
            <label className="text-xs text-zinc-500">
              Total paid
              <input
                value={totalPaid}
                inputMode="decimal"
                onChange={(event) => setTotalPaid(event.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
              />
            </label>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError("");
              }}
              className="rounded-lg px-3 py-2 text-sm text-zinc-500"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              className="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white"
            >
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium tabular-nums">
              {lot.remaining === lot.quantity
                ? `${lot.remaining} × ${formatCents(each)}`
                : `${lot.remaining} left of ${lot.quantity} · ${formatCents(each)}`}
            </p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {formatCents(lot.totalCostCents)} paid · {when}
            </p>
            {isBottom && (
              <p className="mt-1 text-xs font-medium text-zinc-800">Bottom · sells first</p>
            )}
          </div>
          <div className="flex items-center gap-1">
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-zinc-500"
              >
                Edit
              </button>
            )}
            {canRemove && (
              <button
                type="button"
                onClick={onRemove}
                aria-label="Remove this layer"
                className="flex size-11 items-center justify-center rounded-lg text-zinc-400"
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
