"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { MoreVertical, Trash2, X } from "lucide-react";
import { ThemeToggle } from "@/dash/theme";
import SoldHistory from "./SoldHistory";
import MoveHistory from "./MoveHistory";
import InventoryNav, { type InventoryNavId } from "./InventoryNav";
import { inventoryAuth, isFirebaseConfigured } from "@/turbo-inventory/firebase";
import { formatCents, parseDollarsToCents, parseQuantity } from "@/turbo-inventory/money";
import {
  addStockLocation,
  applyInitialChannelSplit,
  locationLabel,
  otherLocations,
  sellLocations,
  STOCK_LOCATIONS,
  transferStock,
} from "@/turbo-inventory/locations";
import {
  bottomLot,
  lotLocation,
  newestFirst,
  stockCostCents,
  unitsOnHand,
} from "@/turbo-inventory/stack";
import { barcodesMatch, normalizeBarcode } from "@/turbo-inventory/barcode";
import { OFF_STREAM_CHANNEL, removeUnits, sellOneUnit, undoSale } from "@/turbo-inventory/sell";
import {
  cacheDatabaseLocally,
  generateId,
  migrateSharedInventory,
  hasInventory,
  transactDatabase,
  upsertProduct,
  watchInventory,
} from "@/turbo-inventory/storage";
import {
  emptyDatabase,
  type InventoryDatabase,
  type Lot,
  type Product,
  type StockLocation,
} from "@/turbo-inventory/types";
import { compressImageToJpegDataUrl } from "@/turbo-inventory/compressImage";
import {
  generateInternalSku,
  generateInternalUpcA,
} from "@/turbo-inventory/barcode";
import { looseInventoryMatch } from "@/turbo-inventory/names";
import { barcodeLabelSvg } from "@/turbo-inventory/printBarcode";
import Scanner from "./Scanner";

function repairBlankBarcodeLots(database: InventoryDatabase): InventoryDatabase {
  const blankLots = database.lots.filter((lot) => !lot.barcode.trim());
  if (blankLots.length === 0) return database;
  const barcode = generateInternalUpcA([
    ...database.products.map((product) => product.barcode),
    ...database.lots.map((lot) => lot.barcode),
  ]);
  const sku = generateInternalSku(
    database.products.map((product) => product.sku || "").filter(Boolean),
  );
  const existing = database.products.find((product) => !product.barcode.trim());
  return {
    ...database,
    lots: database.lots.map((lot) =>
      lot.barcode.trim() ? lot : { ...lot, barcode },
    ),
    sales: database.sales.map((sale) =>
      sale.barcode.trim() ? sale : { ...sale, barcode },
    ),
    products: upsertProduct(
      database.products.filter((product) => product.barcode.trim()),
      barcode,
      existing?.name?.trim() || "Unnamed product",
      existing?.imageUrl,
      sku,
    ),
  };
}

type Step =
  | "list"
  | "add-choice"
  | "scan"
  | "details"
  | "no-barcode"
  | "sell"
  | "sell-scan";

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

type InventoryView =
  | "all"
  | "main"
  | "turbo-tcg"
  | "auctions"
  | "sold"
  | "history"
  | "stock";

function stockView(
  view: InventoryView,
): "all" | "main" | "turbo-tcg" | "auctions" {
  if (view === "main" || view === "turbo-tcg" || view === "auctions") return view;
  return "all";
}

function countKey(location: StockLocation): "main" | "turbo" | "auctions" {
  if (location === "turbo-tcg") return "turbo";
  if (location === "auctions") return "auctions";
  return "main";
}

export default function SourcingApp({
  view = "all",
}: {
  view?: InventoryView;
}) {
  const place = stockView(view);
  const locationFilter: StockLocation | undefined =
    place === "all" ? undefined : place;
  const [database, setDatabase] = useState<InventoryDatabase>(emptyDatabase);
  const [loaded, setLoaded] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("list");
  const [barcode, setBarcode] = useState("");
  const [stockQuery, setStockQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [addReturn, setAddReturn] = useState<"list" | "add-choice">("list");
  const [lastSold, setLastSold] = useState<{ batchId: string; text: string } | null>(null);
  const [sessionScans, setSessionScans] = useState<SessionScan[]>([]);
  const [confirmScan, setConfirmScan] = useState<SessionScan | null>(null);
  const [printItem, setPrintItem] = useState<{
    name: string;
    barcode: string;
    sku: string | null;
  } | null>(null);
  const databaseRef = useRef(database);
  databaseRef.current = database;
  const splitTried = useRef(false);

  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setLoadError("Firebase is not configured on this server.");
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(inventoryAuth(), (next) => {
      setUser(next);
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
    }, 20000);
    void migrateSharedInventory(user.uid).catch(() => {});
    const unsubscribe = watchInventory(
      (remote) => {
        window.clearTimeout(slow);
        if (!hasInventory(remote) && !migrated) {
          migrated = true;
          void migrateSharedInventory(user.uid)
            .then((migratedDb) => {
              setDatabase(migratedDb);
              cacheDatabaseLocally(migratedDb);
            })
            .catch(() => setDatabase(emptyDatabase()));
          setLoaded(true);
          setLoadError(null);
          return;
        }
        cacheDatabaseLocally(remote);
        setDatabase(remote);
        setLoaded(true);
        setLoadError(null);
        if (remote.lots.some((lot) => !lot.barcode.trim())) {
          void transactDatabase(repairBlankBarcodeLots).then((fixed) => {
            cacheDatabaseLocally(fixed);
            setDatabase(fixed);
          });
        }
        if (
          hasInventory(remote) &&
          !remote.locationsReady &&
          !splitTried.current
        ) {
          splitTried.current = true;
          void transactDatabase((current) =>
            current.locationsReady
              ? current
              : applyInitialChannelSplit(current),
          )
            .then((split) => {
              cacheDatabaseLocally(split);
              setDatabase(split);
            })
            .catch(() =>
              setNotice("Couldn't split Main and Turbo TCG inventory."),
            );
        }
      },
      (error) => {
        window.clearTimeout(slow);
        const code = "code" in error ? String(error.code) : "";
        setLoadError(
          code === "permission-denied"
            ? "Signed in, but Firestore refused shared inventory. Open Firestore, then Rules, and publish the updated firestore.rules so signed-in users can read and write workspaces/{id}/inventory."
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
    setDatabase((current) => recipe(current));
    void transactDatabase(recipe)
      .then((next) => {
        databaseRef.current = next;
        setDatabase(next);
      })
      .catch((error) => {
        const code =
          typeof error === "object" && error && "code" in error
            ? String(error.code)
            : "";
        setLoadError(
          code === "permission-denied"
            ? "Firestore refused the inventory write. Publish the updated firestore.rules."
            : "Couldn't save inventory.",
        );
      });
  }, []);

  const productsOnHand = useMemo(() => {
    const stocked = database.lots.filter(
      (lot) =>
        (lot.remaining > 0 || lot.remaining < 0 || lot.shortage) &&
        (locationFilter == null || lotLocation(lot) === locationFilter),
    );
    const barcodes = new Set(stocked.map((lot) => lot.barcode));
    return [...barcodes]
      .map((code) => {
        const product = database.products.find((entry) => entry.barcode === code);
        const lots = database.lots.filter(
          (lot) =>
            lot.barcode === code &&
            (locationFilter == null || lotLocation(lot) === locationFilter),
        );
        return {
          barcode: code,
          name: product?.name?.trim() || "Unnamed product",
          imageUrl: product?.imageUrl || null,
          imageManual: Boolean(product?.imageManual),
          sku: product?.sku || null,
          lots,
        };
      })
      .filter((product) => unitsOnHand(product.lots) !== 0)
      .sort((a, b) => {
        const aLatest = newestFirst(a.lots)[0]?.createdAt ?? "";
        const bLatest = newestFirst(b.lots)[0]?.createdAt ?? "";
        return bLatest.localeCompare(aLatest);
      });
  }, [database, locationFilter]);

  const filteredProductsOnHand = useMemo(() => {
    const q = stockQuery.trim();
    if (!q) return productsOnHand;
    return productsOnHand.filter((product) => looseInventoryMatch(product, q));
  }, [productsOnHand, stockQuery]);

  const knownProducts = useMemo(() => {
    const byBarcode = new Map<
      string,
      {
        barcode: string;
        name: string;
        sku: string | null;
        imageUrl: string | null;
        onHand: number;
      }
    >();
    for (const product of database.products) {
      const code = product.barcode.trim();
      if (!code) continue;
      byBarcode.set(code, {
        barcode: code,
        name: product.name?.trim() || "Unnamed product",
        sku: product.sku || null,
        imageUrl: product.imageUrl || null,
        onHand: unitsOnHand(database.lots, code, locationFilter),
      });
    }
    for (const lot of database.lots) {
      const code = lot.barcode.trim();
      if (!code || byBarcode.has(code)) continue;
      byBarcode.set(code, {
        barcode: code,
        name: "Unnamed product",
        sku: null,
        imageUrl: null,
        onHand: unitsOnHand(database.lots, code, locationFilter),
      });
    }
    return [...byBarcode.values()].sort((a, b) => {
      if (a.onHand !== b.onHand) return b.onHand - a.onHand;
      return a.name.localeCompare(b.name);
    });
  }, [database, locationFilter]);

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(null), 3200);
    return () => window.clearTimeout(timer);
  }, [success]);

  const addLot = (input: {
    name: string;
    quantity: number;
    totalCostCents: number;
    barcode?: string;
    barcodeOverride?: string;
    sku?: string | null;
    imageUrl?: string | null;
  }) => {
    const id = generateId();
    const createdAt = new Date().toISOString();
    const scanCode = (input.barcodeOverride || input.barcode || barcode).trim();
    if (!scanCode) {
      setNotice("Couldn't save that product — missing barcode.");
      return;
    }
    update((current) => {
      const code =
        current.products.find((item) => barcodesMatch(item.barcode, scanCode))
          ?.barcode ??
        current.lots.find((item) => barcodesMatch(item.barcode, scanCode))
          ?.barcode ??
        scanCode;
      const lot: Lot = {
        id,
        barcode: code,
        quantity: input.quantity,
        remaining: input.quantity,
        totalCostCents: input.totalCostCents,
        createdAt,
        location: addStockLocation(place),
      };
      return {
        ...current,
        products: upsertProduct(
          current.products,
          code,
          input.name,
          input.imageUrl,
          input.sku,
        ),
        lots: [...current.lots, lot],
      };
    });
    setNotice(null);
    setSuccess(
      `Added ${input.quantity} × ${input.name} for ${formatCents(input.totalCostCents)}.`,
    );
    setStep("list");
  };

  const saveProductDetails = (
    code: string,
    name: string,
    imageUrl: string | null,
  ) => {
    update((current) => {
      const existing = current.products.find((product) => product.barcode === code);
      return {
        ...current,
        products: upsertProduct(
          current.products,
          code,
          name,
          imageUrl,
          existing?.sku,
          true,
        ),
      };
    });
  };

  const setProductImage = useCallback(
    (code: string, imageUrl: string | null) => {
      update((current) => {
        const existing = current.products.find(
          (product) => product.barcode === code,
        );
        if (!existing) {
          return {
            ...current,
            products: upsertProduct(current.products, code, code, imageUrl),
          };
        }
        if (existing.imageManual) return current;
        if ((existing.imageUrl || null) === imageUrl) return current;
        return {
          ...current,
          products: upsertProduct(
            current.products,
            code,
            existing.name,
            imageUrl,
            existing.sku,
          ),
        };
      });
    },
    [update],
  );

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

  const consumeFrom = sellLocations(place, databaseRef.current.locationsReady);

  const removeFromStock = (code: string, qty: number, note: string) => {
    const soldAt = new Date().toISOString();
    const batchId = generateId();
    const result = removeUnits(
      databaseRef.current,
      code,
      qty,
      note,
      soldAt,
      batchId,
      undefined,
      consumeFrom,
    );
    if (result.status !== "removed") {
      setNotice(
        result.status === "short"
          ? `Only ${result.onHand} of ${result.name} on hand.`
          : result.status === "empty"
            ? `${result.name} is already gone.`
            : "Couldn't remove that stock.",
      );
      return false;
    }
    databaseRef.current = result.database;
    setDatabase(result.database);
    void transactDatabase((current) => {
      const again = removeUnits(
        current,
        code,
        qty,
        note,
        soldAt,
        batchId,
        undefined,
        sellLocations(place, current.locationsReady),
      );
      return again.status === "removed" ? again.database : current;
    }).catch(() => setNotice("Couldn't save that removal."));
    setNotice(
      `Removed ${result.removed} × ${result.name} · ${note.trim()} · ${result.remaining} left.`,
    );
    return true;
  };

  const openSell = () => {
    setNotice(null);
    setLastSold(null);
    setSessionScans([]);
    setConfirmScan(null);
    setStep("sell");
  };

  const sellFromStock = (code: string, qty: number, note: string) => {
    const soldAt = new Date().toISOString();
    const batchId = generateId();
    const sale = { date: todayInputValue() };
    const result = removeUnits(
      databaseRef.current,
      code,
      qty,
      note,
      soldAt,
      batchId,
      sale,
      sellLocations(place, databaseRef.current.locationsReady),
    );
    if (result.status !== "removed") {
      return result.status === "short"
        ? `Only ${result.onHand} on hand.`
        : "Couldn't sell that stock.";
    }
    databaseRef.current = result.database;
    setDatabase(result.database);
    void transactDatabase((current) => {
      const again = removeUnits(
        current,
        code,
        qty,
        note,
        soldAt,
        batchId,
        sale,
        sellLocations(place, current.locationsReady),
      );
      return again.status === "removed" ? again.database : current;
    })
      .then((next) => {
        databaseRef.current = next;
        setDatabase(next);
        if (!next.sales.some((entry) => entry.batchId === batchId)) {
          setLastSold(null);
        }
      })
      .catch(() => setLoadError("Couldn't save inventory."));
    setLastSold({
      batchId,
      text: `Sold ${result.removed} × ${result.name} · ${result.remaining} left`,
    });
    return null;
  };

  const undoLastSold = () => {
    if (!lastSold) return;
    const entry = databaseRef.current.sales.find(
      (item) => item.batchId === lastSold.batchId,
    );
    if (entry) update((current) => undoSale(current, entry.id));
    setLastSold(null);
  };

  const handleSellScan = (raw: string) => {
    const activeShow = { date: todayInputValue(), channel: OFF_STREAM_CHANNEL };
    const code = normalizeBarcode(raw);
    const id = generateId();
    const soldAt = new Date().toISOString();
    const result = sellOneUnit(
      databaseRef.current,
      code,
      activeShow,
      id,
      soldAt,
      sellLocations(place, databaseRef.current.locationsReady),
    );
    if (result.status === "sold") {
      databaseRef.current = result.database;
      setDatabase(result.database);
      void transactDatabase((current) => {
        const again = sellOneUnit(
          current,
          code,
          activeShow,
          id,
          soldAt,
          sellLocations(place, current.locationsReady),
        );
        return again.status === "sold" ? again.database : current;
      });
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
      <main className="flex min-h-dvh items-center justify-center inv-page text-sm text-zinc-400">
        Loading...
      </main>
    );
  }

  if (!user) {
    if (loadError) {
      return (
        <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center inv-page px-4 text-zinc-900">
          <h1 className="text-xl font-semibold">Inventory is offline</h1>
          <p className="mt-3 text-sm leading-6 text-zinc-600">{loadError}</p>
        </main>
      );
    }
    return <SignIn />;
  }

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center inv-page px-4 text-zinc-900">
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

  if (view === "sold") {
    return (
      <SoldHistory
        database={database}
        latestId={database.sales[0]?.id}
        onUndo={undoLatest}
      />
    );
  }

  if (view === "history") {
    return <MoveHistory database={database} />;
  }

  if (step === "sell") {
    return (
      <SellStock
        products={productsOnHand
          .map((product) => ({
            barcode: product.barcode,
            name: product.name,
            sku: product.sku,
            imageUrl: product.imageUrl,
            onHand: unitsOnHand(product.lots),
          }))
          .filter((product) => product.onHand > 0)}
        lastSold={lastSold?.text ?? null}
        onSell={sellFromStock}
        onUndo={undoLastSold}
        onScan={() => {
          setLastSold(null);
          setConfirmScan(null);
          setStep("sell-scan");
        }}
        onClose={() => {
          if (lastSold) setNotice(lastSold.text);
          setStep("list");
        }}
      />
    );
  }

  if (step === "sell-scan") {
    return (
      <Scanner
        continuous
        hardwareFirst
        title="Scan to sell"
        onClose={() => setStep("sell")}
        onScan={(code) => {
          // Next gun scan dismisses the confirm and sells the new code.
          if (confirmScan) setConfirmScan(null);
          handleSellScan(code);
        }}
        header={
          <button
            type="button"
            onClick={() => setStep("sell")}
            className="px-4 pt-1 pb-3 text-left text-base text-white/70"
          >
            Pick from stock list
          </button>
        }
        paused={false}
        panel={
          sessionScans.length > 0 ? (
            <RecentScans scans={sessionScans} onUndo={database.sales[0] ? undoLatest : undefined} />
          ) : null
        }
        overlay={
          confirmScan ? (
            <ScanConfirm
              scan={confirmScan}
              autoDismissMs={1600}
              onNext={() => setConfirmScan(null)}
              onUndo={confirmScan.tone === "ok" && database.sales[0] ? undoLatest : undefined}
            />
          ) : null
        }
      />
    );
  }

  if (step === "add-choice") {
    return (
      <AddToInventory
        products={knownProducts}
        onCancel={() => setStep("list")}
        onScan={() => {
          setAddReturn("add-choice");
          setStep("scan");
        }}
        onPick={(code) => {
          setBarcode(code);
          setNotice(null);
          setAddReturn("add-choice");
          setStep("details");
        }}
        onNewPack={() => {
          setAddReturn("add-choice");
          setStep("no-barcode");
        }}
      />
    );
  }

  if (step === "no-barcode") {
    return (
      <NoBarcodeForm
        products={database.products}
        onCancel={() => setStep(addReturn)}
        onSave={(input) => {
          setBarcode(input.barcode);
          addLot({ ...input, barcodeOverride: input.barcode });
        }}
      />
    );
  }

  if (step === "scan") {
    return (
      <Scanner
        onClose={() => setStep(addReturn)}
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
    const addAt = addStockLocation(place);
    const existingLots = database.lots.filter(
      (lot) => lot.barcode === barcode && lotLocation(lot) === addAt,
    );
    const bottom = bottomLot(database.lots, barcode, addAt);
    return (
      <ReceiptForm
        barcode={barcode}
        knownName={known?.name ?? ""}
        onHand={unitsOnHand(existingLots)}
        bottom={bottom}
        onRescan={() => setStep("scan")}
        onCancel={() => setStep(addReturn)}
        onSave={addLot}
      />
    );
  }

  return (
    <main className="min-h-dvh bg-white text-zinc-900">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-8 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[calc(7.5rem+env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link
              href="/turbo"
              className="text-xs font-medium tracking-[0.16em] text-zinc-500 uppercase"
            >
              ← Dash
            </Link>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">
              {place === "main"
                ? "Main inventory"
                : place === "turbo-tcg"
                  ? "Turbo TCG inventory"
                  : place === "auctions"
                    ? "Auctions inventory"
                    : "Inventory"}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => void signOut(inventoryAuth())}
              className="rounded-lg px-3 py-2 text-sm text-zinc-500"
            >
              Sign out
            </button>
          </div>
        </div>

        <InventoryNav current={place as InventoryNavId} />

        {place === "all" && database.locationsReady ? (
          <p className="mt-3 text-sm text-zinc-500">
            Main {unitsOnHand(database.lots, undefined, "main")} · Turbo TCG{" "}
            {unitsOnHand(database.lots, undefined, "turbo-tcg")} · Auctions{" "}
            {unitsOnHand(database.lots, undefined, "auctions")}
          </p>
        ) : null}

        {database.shortages.length > 0 && (
          <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p className="font-semibold">Shortages</p>
            <ul className="mt-2 space-y-2">
              {database.shortages.slice(0, 8).map((event) => (
                <li key={event.id}>
                  {event.qtyShort} short · {event.productName} ({event.barcode}) ·{" "}
                  {event.presetName} · {event.streamName} {event.breakLabel} ·{" "}
                  on hand {event.onHandBefore} → {event.onHandAfter} ·{" "}
                  {new Date(event.at).toLocaleString()}
                </li>
              ))}
            </ul>
          </div>
        )}

        <dl className="mt-8 grid gap-3 sm:grid-cols-2 md:max-w-lg">
          <div className="ops-card rounded-3xl p-4">
            <dt className="text-[11px] tracking-[0.16em] text-zinc-500 uppercase">On hand</dt>
            <dd className="turbo-num mt-2 text-3xl text-zinc-900">
              {unitsOnHand(database.lots, undefined, locationFilter)}
            </dd>
          </div>
          <div className="ops-card rounded-3xl p-4">
            <dt className="text-[11px] tracking-[0.16em] text-zinc-500 uppercase">Cost of stock</dt>
            <dd className="turbo-num mt-2 text-3xl text-zinc-900">
              {formatCents(stockCostCents(database.lots, locationFilter))}
            </dd>
          </div>
        </dl>

        {success ? (
          <div className="pointer-events-none fixed inset-x-0 top-[max(1rem,env(safe-area-inset-top))] z-50 flex justify-center px-4">
            <p
              role="status"
              className="rounded-2xl bg-emerald-600 px-5 py-3 text-center text-sm font-medium text-white shadow-lg"
            >
              {success}
            </p>
          </div>
        ) : null}

        {notice && (
          <p className="mt-4 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-white">{notice}</p>
        )}

        {productsOnHand.length > 0 ? (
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
              className="inv-search w-full rounded-2xl px-4 py-3 text-base outline-none"
            />
          </label>
        ) : null}

        {productsOnHand.length === 0 ? (
          <p className="mt-16 text-center text-sm text-zinc-500">
            {place === "all"
              ? database.sales.length > 0
                ? "Nothing left on hand."
                : "Nothing sourced yet. Scan the first barcode."
              : `Nothing on hand in ${locationLabel(place)}.`}
          </p>
        ) : filteredProductsOnHand.length === 0 ? (
          <p className="mt-8 text-center text-sm text-zinc-500">
            No stock matches “{stockQuery.trim()}”.
          </p>
        ) : (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filteredProductsOnHand.map((product) => (
              <ProductStack
                key={product.barcode}
                barcode={product.barcode}
                name={product.name}
                imageUrl={product.imageUrl}
                imageManual={product.imageManual}
                sku={product.sku}
                lots={product.lots}
                locationCounts={
                  place === "all" && database.locationsReady
                    ? {
                        main: unitsOnHand(database.lots, product.barcode, "main"),
                        turbo: unitsOnHand(
                          database.lots,
                          product.barcode,
                          "turbo-tcg",
                        ),
                        auctions: unitsOnHand(
                          database.lots,
                          product.barcode,
                          "auctions",
                        ),
                      }
                    : null
                }
                moveFrom={
                  database.locationsReady
                    ? place === "all"
                      ? "main"
                      : place
                    : null
                }
                onMove={(qty, from, to) => {
                  const available = Math.max(
                    0,
                    unitsOnHand(databaseRef.current.lots, product.barcode, from),
                  );
                  if (qty <= 0 || qty > available) {
                    setNotice(`Only ${available} on hand in ${locationLabel(from)}.`);
                    return false;
                  }
                  update((current) =>
                    transferStock(current, {
                      barcode: product.barcode,
                      qty,
                      from,
                      to,
                      note: `Moved to ${locationLabel(to)}`,
                    }),
                  );
                  setNotice(
                    `Moved ${qty} × ${product.name} from ${locationLabel(from)} to ${locationLabel(to)}.`,
                  );
                  return true;
                }}
                onSaveDetails={(name, url) =>
                  saveProductDetails(product.barcode, name, url)
                }
                onImage={(url) => setProductImage(product.barcode, url)}
                onAddStock={() => {
                  setBarcode(product.barcode);
                  setNotice(null);
                  setAddReturn("list");
                  setStep("details");
                }}
                onRemove={removeLot}
                onRemoveStock={(qty, note) =>
                  removeFromStock(product.barcode, qty, note)
                }
                onPrint={() =>
                  setPrintItem({
                    name: product.name,
                    barcode: product.barcode,
                    sku: product.sku,
                  })
                }
                onUpdateCost={updateLotCost}
                canRemove={(lotId) => !database.sales.some((sale) => sale.lotId === lotId)}
              />
            ))}
          </ul>
        )}

      </div>

      <div className="inv-bar fixed inset-x-0 bottom-0 px-4 sm:px-8 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-2 sm:gap-3">
          <button
            type="button"
            onClick={openSell}
            className="inv-primary rounded-2xl py-4 text-base font-medium"
          >
            Sell
          </button>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setSuccess(null);
              setAddReturn("add-choice");
              setStep("add-choice");
            }}
            className="inv-ghost rounded-2xl px-2 py-4 text-sm font-medium sm:text-base"
          >
            Add to inventory
          </button>
        </div>
      </div>
      {printItem ? (
        <PrintBarcodeSheet
          item={printItem}
          onClose={() => setPrintItem(null)}
        />
      ) : null}
    </main>
  );
}

function PrintBarcodeSheet({
  item,
  onClose,
}: {
  item: { name: string; barcode: string; sku: string | null };
  onClose: () => void;
}) {
  let svg = "";
  let error = "";
  try {
    svg = barcodeLabelSvg(item.barcode);
  } catch (caught) {
    error =
      caught instanceof Error ? caught.message : "Couldn't build that barcode.";
  }

  return (
    <div className="barcode-print-root fixed inset-0 z-40 flex items-end justify-center bg-zinc-950/40 p-4 sm:items-center print:static print:bg-white print:p-0">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .barcode-print-root, .barcode-print-root * { visibility: visible !important; }
          .barcode-print-root { position: absolute !important; inset: 0 !important; background: white !important; }
        }
      `}</style>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl print:max-w-none print:rounded-none print:shadow-none">
        <div className="print:hidden">
          <p className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase">
            Print barcode
          </p>
        </div>
        <div className="mt-4 text-center">
          <h2 className="text-lg font-semibold leading-snug">{item.name}</h2>
          {item.sku ? (
            <p className="mt-1 text-xs text-zinc-500">{item.sku}</p>
          ) : null}
          {error ? (
            <p className="mt-4 text-sm text-red-600">{error}</p>
          ) : (
            <div
              className="mt-4 flex justify-center"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          )}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-300 py-3 text-sm font-medium"
          >
            Close
          </button>
          <button
            type="button"
            disabled={Boolean(error)}
            onClick={() => window.print()}
            className="rounded-xl bg-zinc-900 py-3 text-sm font-medium text-white disabled:bg-zinc-300"
          >
            Print
          </button>
        </div>
      </div>
    </div>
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
    <main className="min-h-dvh inv-page text-zinc-900">
      <form
        onSubmit={submit}
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase">
            Inventory
          </p>
          <ThemeToggle />
        </div>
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
  const [eachPaid, setEachPaid] = useState("");
  const [totalPaid, setTotalPaid] = useState("");
  const [priceMode, setPriceMode] = useState<"each" | "total">("each");
  const [lookup, setLookup] = useState<"saved" | "loading" | "found" | "missing">(
    knownName ? "saved" : "loading",
  );
  const [error, setError] = useState("");
  const nameTouched = useRef(false);
  const priceRef = useRef<HTMLInputElement>(null);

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
    if (lookup === "found" || lookup === "saved") priceRef.current?.focus();
  }, [lookup]);

  const parsedQuantity = parseQuantity(quantity);
  const eachCents = parseDollarsToCents(eachPaid);
  const totalCents = parseDollarsToCents(totalPaid);
  const resolvedTotal =
    priceMode === "each" && parsedQuantity != null && eachCents != null
      ? parsedQuantity * eachCents
      : totalCents;
  const resolvedEach =
    priceMode === "total" && parsedQuantity != null && totalCents != null
      ? Math.round(totalCents / parsedQuantity)
      : eachCents;

  const syncFromEach = (nextEach: string, qty = parsedQuantity) => {
    setEachPaid(nextEach);
    setPriceMode("each");
    const cents = parseDollarsToCents(nextEach);
    if (qty != null && cents != null) {
      setTotalPaid((cents * qty / 100).toFixed(2));
    }
  };

  const syncFromTotal = (nextTotal: string, qty = parsedQuantity) => {
    setTotalPaid(nextTotal);
    setPriceMode("total");
    const cents = parseDollarsToCents(nextTotal);
    if (qty != null && cents != null && qty > 0) {
      setEachPaid((cents / qty / 100).toFixed(2));
    }
  };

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
    if (resolvedTotal == null) {
      setError(
        priceMode === "each"
          ? "Enter the price each, like 110."
          : "Enter the total you paid, like 440.",
      );
      return;
    }
    onSave({ name: nextName, quantity: parsedQuantity, totalCostCents: resolvedTotal });
  };

  return (
    <main className="min-h-screen inv-page text-zinc-900">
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
          {lookup === "found" && "Name is filled in. Enter quantity and price each (or total)."}
          {lookup === "missing" &&
            "This barcode is not in the catalog yet. Type the name once and it will stick for next time."}
          {lookup === "saved" &&
            "This barcode is already saved. Enter quantity and price each (or total)."}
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
              onClick={() => {
                const next = Math.max(1, (parsedQuantity ?? 1) - 1);
                setQuantity(String(next));
                if (priceMode === "each" && eachCents != null) {
                  setTotalPaid(((eachCents * next) / 100).toFixed(2));
                } else if (priceMode === "total" && totalCents != null) {
                  setEachPaid((totalCents / next / 100).toFixed(2));
                }
              }}
              className="h-12 w-12 rounded-xl border border-zinc-300 bg-white text-xl"
              aria-label="Decrease quantity"
            >
              −
            </button>
            <input
              inputMode="numeric"
              value={quantity}
              onChange={(event) => {
                const next = event.target.value;
                setQuantity(next);
                setError("");
                const qty = parseQuantity(next);
                if (priceMode === "each" && eachCents != null && qty != null) {
                  setTotalPaid(((eachCents * qty) / 100).toFixed(2));
                } else if (priceMode === "total" && totalCents != null && qty != null) {
                  setEachPaid((totalCents / qty / 100).toFixed(2));
                }
              }}
              className="h-12 min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white text-center text-lg tabular-nums outline-none focus:border-zinc-900"
              aria-label="Quantity"
            />
            <button
              type="button"
              onClick={() => {
                const next = Math.min(100_000, (parsedQuantity ?? 0) + 1);
                setQuantity(String(next));
                if (priceMode === "each" && eachCents != null) {
                  setTotalPaid(((eachCents * next) / 100).toFixed(2));
                } else if (priceMode === "total" && totalCents != null) {
                  setEachPaid((totalCents / next / 100).toFixed(2));
                }
              }}
              className="h-12 w-12 rounded-xl border border-zinc-300 bg-white text-xl"
              aria-label="Increase quantity"
            >
              +
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <label className="block text-sm text-zinc-500" htmlFor="each-paid">
            Price each
            <input
              id="each-paid"
              ref={priceRef}
              inputMode="decimal"
              value={eachPaid}
              placeholder="110.00"
              onChange={(event) => {
                syncFromEach(event.target.value);
                setError("");
              }}
              className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg tabular-nums outline-none focus:border-zinc-900"
            />
          </label>
          <label className="block text-sm text-zinc-500" htmlFor="total-paid">
            Total paid
            <input
              id="total-paid"
              inputMode="decimal"
              value={totalPaid}
              placeholder="440.00"
              onChange={(event) => {
                syncFromTotal(event.target.value);
                setError("");
              }}
              className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg tabular-nums outline-none focus:border-zinc-900"
            />
          </label>
        </div>
        <p className="mt-2 text-sm text-zinc-500">
          {parsedQuantity == null || resolvedTotal == null || resolvedEach == null
            ? "Example: 4 × $110 each → total $440. Edit either field; the other follows."
            : `${parsedQuantity} × ${formatCents(resolvedEach)} = ${formatCents(resolvedTotal)}`}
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
  imageUrl,
  imageManual,
  sku,
  lots,
  onSaveDetails,
  onImage,
  onAddStock,
  onRemove,
  onRemoveStock,
  onPrint,
  onUpdateCost,
  canRemove,
  locationCounts,
  moveFrom,
  onMove,
}: {
  barcode: string;
  name: string;
  imageUrl: string | null;
  imageManual: boolean;
  sku: string | null;
  lots: Lot[];
  onSaveDetails: (name: string, imageUrl: string | null) => void;
  onImage: (imageUrl: string | null) => void;
  onAddStock: () => void;
  onRemove: (lot: Lot) => void;
  onRemoveStock: (qty: number, note: string) => boolean;
  onPrint: () => void;
  onUpdateCost: (lotId: string, quantity: number, totalCostCents: number) => void;
  canRemove: (lotId: string) => boolean;
  locationCounts?: { main: number; turbo: number; auctions: number } | null;
  moveFrom?: StockLocation | null;
  onMove?: (qty: number, from: StockLocation, to: StockLocation) => boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [draftImage, setDraftImage] = useState<string | null>(imageUrl);
  const [imageBroken, setImageBroken] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [editError, setEditError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [removeQty, setRemoveQty] = useState("1");
  const [removeNote, setRemoveNote] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveQty, setMoveQty] = useState("1");
  const [moveSource, setMoveSource] = useState<StockLocation>(moveFrom || "main");
  const [moveDest, setMoveDest] = useState<StockLocation>(
    otherLocations(moveFrom || "main")[0] || "turbo-tcg",
  );
  const [moveError, setMoveError] = useState("");
  const removeFormRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const ordered = newestFirst(lots);
  const bottom = bottomLot(lots, barcode);
  const onHand = unitsOnHand(lots);

  useEffect(() => {
    setDraftName(name);
    setDraftImage(imageUrl);
  }, [name, imageUrl]);

  useEffect(() => {
    setImageBroken(false);
  }, [imageUrl, name]);

  useEffect(() => {
    if (!removing) return;
    removeFormRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [removing]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [menuOpen]);

  useEffect(() => {
    if (imageUrl || imageManual || !name.trim()) return;
    let cancelled = false;
    const controller = new AbortController();
    fetch(
      `/api/turbo-inventory/tcg-image?q=${encodeURIComponent(name)}`,
      { signal: controller.signal },
    )
      .then((response) => response.json())
      .then((data: { imageUrl?: string | null }) => {
        if (!cancelled && data.imageUrl) onImage(data.imageUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
    // Auto-fill only when the product has no picture and the user has not set one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barcode, name, imageUrl, imageManual]);

  const startEdit = () => {
    setDraftName(name);
    setDraftImage(imageUrl);
    setEditError("");
    setEditing(true);
  };

  const saveDetails = () => {
    const next = draftName.trim();
    if (!next) {
      setEditError("Enter a product name.");
      return;
    }
    if (compressing) {
      setEditError("Wait for the picture to finish.");
      return;
    }
    onSaveDetails(next, draftImage);
    setEditing(false);
  };

  return (
    <li className="inv-card relative flex h-full flex-col rounded-2xl p-4">
      <div className="absolute top-3 right-3" ref={menuRef}>
        <button
          type="button"
          aria-label={`More actions for ${name}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="flex size-10 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
        >
          <MoreVertical className="size-5" />
        </button>
        {menuOpen ? (
          <div
            role="menu"
            className="absolute right-0 z-10 mt-1 min-w-40 rounded-xl border border-zinc-200 bg-white py-1 shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onPrint();
              }}
              className="block w-full px-3 py-2.5 text-left text-sm text-zinc-800 hover:bg-zinc-100"
            >
              Print barcode
            </button>
          </div>
        ) : null}
      </div>
      <div className="flex items-start gap-3 pr-8">
        <div className="inv-well flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl">
          {(editing ? draftImage : imageUrl) && !imageBroken ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={(editing ? draftImage : imageUrl) || ""}
              alt=""
              className="size-full object-contain"
              onError={() => setImageBroken(true)}
            />
          ) : (
            <span className="text-[10px] tracking-wide text-zinc-400 uppercase">
              No img
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {editing ? (
            <GrowingTextarea
              value={draftName}
              ariaLabel={`Name for ${barcode}`}
              focus
              onChange={(event) => setDraftName(event.target.value)}
              className="inv-search w-full rounded-lg px-2 py-1.5 text-base font-semibold leading-snug outline-none sm:text-lg"
            />
          ) : (
            <button
              type="button"
              onClick={startEdit}
              className="w-full text-left text-base font-semibold leading-snug sm:text-lg"
            >
              {name}
            </button>
          )}
          <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
            {sku ? `${sku} · ${barcode}` : barcode}
          </p>
          <div className="mt-1 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={startEdit}
              className="text-xs font-medium text-zinc-600 underline"
            >
              Edit details
            </button>
            <button
              type="button"
              onClick={onAddStock}
              className="text-xs font-medium text-zinc-600 underline"
            >
              Add stock
            </button>
            {onHand > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setRemoving(true);
                  setRemoveQty("1");
                  setRemoveNote("Sold elsewhere");
                  setRemoveError("");
                }}
                className="text-xs font-medium text-red-600/80 underline"
              >
                Remove
              </button>
            ) : null}
            {onMove && moveFrom && onHand > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const from =
                    locationCounts && locationCounts[countKey(moveFrom)] <= 0
                      ? STOCK_LOCATIONS.find(
                          (location) => locationCounts[countKey(location)] > 0,
                        ) || moveFrom
                      : moveFrom;
                  setMoveSource(from);
                  setMoveDest(otherLocations(from)[0] || "main");
                  setMoving(true);
                  setMoveQty("1");
                  setMoveError("");
                  setRemoving(false);
                }}
                className="text-xs font-medium text-zinc-600 underline"
              >
                Move
              </button>
            ) : null}
          </div>
        </div>
      </div>
      {editing && (
        <div className="mt-3 rounded-xl inv-lot px-3 py-3">
          <label className="block text-xs text-zinc-500">
            Picture
            <input
              type="file"
              accept="image/*"
              className="mt-1 block w-full text-sm"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setCompressing(true);
                setEditError("");
                void compressImageToJpegDataUrl(file)
                  .then((url) => {
                    setDraftImage(url);
                    setImageBroken(false);
                  })
                  .catch(() => setEditError("Couldn't read that picture."))
                  .finally(() => setCompressing(false));
              }}
            />
          </label>
          {compressing && (
            <p className="mt-2 text-xs text-zinc-500">Saving picture…</p>
          )}
          {draftImage && (
            <button
              type="button"
              onClick={() => {
                setDraftImage(null);
                setImageBroken(false);
              }}
              className="mt-2 text-xs font-medium text-zinc-500 underline"
            >
              Remove picture
            </button>
          )}
          {editError && (
            <p className="mt-2 text-xs text-red-600">{editError}</p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={compressing}
              onClick={saveDetails}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:bg-zinc-300"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraftName(name);
                setDraftImage(imageUrl);
                setEditError("");
              }}
              className="rounded-lg px-3 py-1.5 text-sm text-zinc-500"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <p
        className={`mt-3 text-sm font-medium ${
          onHand < 0 ? "text-red-700" : "text-zinc-700"
        }`}
      >
        {onHand < 0 ? `shortage · ${onHand} on hand` : `${onHand} on hand`}
        {bottom
          ? ` · bottom price ${formatCents(Math.round(bottom.totalCostCents / bottom.quantity))}`
          : ""}
      </p>
      {locationCounts ? (
        <p className="mt-1 text-xs text-zinc-500">
          Main {locationCounts.main} · Turbo TCG {locationCounts.turbo} · Auctions{" "}
          {locationCounts.auctions}
        </p>
      ) : null}
      {moving && onMove ? (
        <div className="mt-3 rounded-xl inv-lot px-3 py-3">
          <p className="text-sm font-medium text-zinc-900">
            Move to {locationLabel(moveDest)}
          </p>
          {locationCounts ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {STOCK_LOCATIONS.map((location) => (
                <button
                  key={location}
                  type="button"
                  onClick={() => {
                    setMoveSource(location);
                    if (location === moveDest) {
                      setMoveDest(otherLocations(location)[0] || "main");
                    }
                  }}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                    moveSource === location
                      ? "bg-zinc-900 text-white"
                      : "bg-white text-zinc-700 ring-1 ring-zinc-200"
                  }`}
                >
                  From {locationLabel(location)}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {otherLocations(moveSource).map((location) => (
              <button
                key={location}
                type="button"
                onClick={() => setMoveDest(location)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                  moveDest === location
                    ? "bg-zinc-900 text-white"
                    : "bg-white text-zinc-700 ring-1 ring-zinc-200"
                }`}
              >
                To {locationLabel(location)}
              </button>
            ))}
          </div>
          <label className="mt-3 block text-xs text-zinc-500">
            Quantity
            <input
              value={moveQty}
              inputMode="numeric"
              onChange={(event) => setMoveQty(event.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
            />
          </label>
          {moveError ? (
            <p className="mt-2 text-xs text-red-600">{moveError}</p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                const qty = parseQuantity(moveQty);
                const available = locationCounts
                  ? locationCounts[countKey(moveSource)]
                  : onHand;
                if (qty == null || qty <= 0) {
                  setMoveError("Enter how many to move.");
                  return;
                }
                if (qty > available) {
                  setMoveError(
                    `Only ${available} on hand in ${locationLabel(moveSource)}.`,
                  );
                  return;
                }
                if (onMove(qty, moveSource, moveDest)) {
                  setMoving(false);
                  setMoveError("");
                }
              }}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white"
            >
              Move
            </button>
            <button
              type="button"
              onClick={() => {
                setMoving(false);
                setMoveError("");
              }}
              className="rounded-lg px-3 py-1.5 text-sm text-zinc-500"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {removing ? (
        <div
          ref={removeFormRef}
          className="mt-3 scroll-mb-28 rounded-xl bg-red-50/80 px-3 py-3 ring-1 ring-red-100"
        >
          <p className="text-sm font-medium text-red-950">Remove from stock</p>
          <p className="mt-1 text-xs text-red-900/70">
            Pulls oldest units first. Add a note so you remember why.
          </p>
          <label className="mt-3 block text-xs text-zinc-500">
            Quantity
            <input
              value={removeQty}
              inputMode="numeric"
              onChange={(event) => setRemoveQty(event.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {["Sold elsewhere", "Gave it away", "Damaged / lost"].map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setRemoveNote(reason)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                  removeNote === reason
                    ? "bg-zinc-900 text-white"
                    : "bg-white text-zinc-700 ring-1 ring-zinc-200"
                }`}
              >
                {reason}
              </button>
            ))}
          </div>
          <label className="mt-2 block text-xs text-zinc-500">
            Note
            <input
              value={removeNote}
              onChange={(event) => setRemoveNote(event.target.value)}
              placeholder="Sold elsewhere, gave it away…"
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
            />
          </label>
          {removeError ? (
            <p className="mt-2 text-xs text-red-600">{removeError}</p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                const qty = parseQuantity(removeQty);
                const note = removeNote.trim();
                if (qty == null || qty <= 0) {
                  setRemoveError("Enter how many to remove.");
                  return;
                }
                if (qty > onHand) {
                  setRemoveError(`Only ${onHand} on hand.`);
                  return;
                }
                if (!note) {
                  setRemoveError("Add a note, like sold elsewhere or gave it away.");
                  return;
                }
                if (onRemoveStock(qty, note)) {
                  setRemoving(false);
                  setRemoveError("");
                }
              }}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-sm text-white"
            >
              Remove
            </button>
            <button
              type="button"
              onClick={() => {
                setRemoving(false);
                setRemoveError("");
              }}
              className="rounded-lg px-3 py-1.5 text-sm text-zinc-500"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <ol className="mt-3 flex-1 space-y-2">
        {ordered.map((lot) => (
          <LotRow
            key={lot.id}
            lot={lot}
            showLocation={Boolean(locationCounts)}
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

type SellProduct = {
  barcode: string;
  name: string;
  sku: string | null;
  imageUrl: string | null;
  onHand: number;
};

function AddToInventory({
  products,
  onCancel,
  onScan,
  onPick,
  onNewPack,
}: {
  products: SellProduct[];
  onCancel: () => void;
  onScan: () => void;
  onPick: (barcode: string) => void;
  onNewPack: () => void;
}) {
  const [query, setQuery] = useState("");
  const matches = products.filter((product) => looseInventoryMatch(product, query));

  return (
    <main className="min-h-dvh inv-page text-zinc-900">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Add to inventory</h1>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-base text-zinc-500"
          >
            Cancel
          </button>
        </div>
        <input
          type="search"
          aria-label="Search products"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search name, SKU, or barcode"
          autoFocus
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="inv-search mt-5 w-full rounded-2xl px-4 py-3 text-base outline-none"
        />
        <button
          type="button"
          onClick={onScan}
          className="mt-3 w-full rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
        >
          Scan barcode
        </button>
        <button
          type="button"
          onClick={onNewPack}
          className="inv-ghost mt-3 w-full rounded-2xl py-4 text-base font-medium"
        >
          New pack or promo
        </button>
        {matches.length === 0 ? (
          <p className="mt-10 text-center text-sm text-zinc-500">
            {products.length === 0
              ? "No products yet. Scan a barcode or add a new pack."
              : "No products match."}
          </p>
        ) : (
          <ul className="mt-5 space-y-2">
            {matches.map((product) => (
              <li key={product.barcode}>
                <button
                  type="button"
                  onClick={() => onPick(product.barcode)}
                  className="inv-card flex w-full items-center gap-3 rounded-2xl p-3 text-left"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg inv-well">
                    {product.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={product.imageUrl} alt="" className="size-full object-contain" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-snug">{product.name}</span>
                    <span className="mt-0.5 block text-xs text-zinc-500 tabular-nums">
                      {product.onHand} on hand
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

function SellStock({
  products,
  lastSold,
  onSell,
  onUndo,
  onScan,
  onClose,
}: {
  products: SellProduct[];
  lastSold: string | null;
  onSell: (barcode: string, qty: number, note: string) => string | null;
  onUndo: () => void;
  onScan: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const matches = products.filter((product) => looseInventoryMatch(product, query));

  const pick = (barcode: string) => {
    setPicked(picked === barcode ? null : barcode);
    setQty("1");
    setNote("");
    setError("");
  };

  return (
    <main className="min-h-dvh inv-page text-zinc-900">
      <div className="mx-auto max-w-lg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Sell</h1>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-base text-zinc-500">
            Done
          </button>
        </div>
        <p className="mt-1 text-sm text-zinc-500">
          Pick what you sold and it comes off stock.
        </p>

        {lastSold ? (
          <div role="status" className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <span className="min-w-0">{lastSold}</span>
            <button type="button" onClick={onUndo} className="shrink-0 px-2 py-1 font-medium underline">
              Undo
            </button>
          </div>
        ) : null}

        <div className="mt-4 flex gap-2">
          <input
            type="search"
            aria-label="Search stock to sell"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, SKU, or barcode"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
          />
          <button
            type="button"
            onClick={onScan}
            className="shrink-0 rounded-xl border border-zinc-300 bg-white px-4 text-sm font-medium"
          >
            Scan
          </button>
        </div>

        {matches.length === 0 ? (
          <p className="mt-10 text-center text-sm text-zinc-500">
            {products.length === 0 ? "Nothing on hand to sell." : "No stock matches."}
          </p>
        ) : (
          <ul className="mt-4 space-y-2">
            {matches.map((product) => {
              const open = picked === product.barcode;
              return (
                <li key={product.barcode} className="inv-card rounded-2xl">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => pick(product.barcode)}
                    className="flex w-full items-center gap-3 p-3 text-left"
                  >
                    <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg inv-well">
                      {product.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={product.imageUrl} alt="" className="size-full object-contain" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium leading-snug">{product.name}</span>
                      <span className="mt-0.5 block text-xs text-zinc-500 tabular-nums">
                        {product.onHand} on hand
                      </span>
                    </span>
                  </button>
                  {open ? (
                    <form
                      className="space-y-3 border-t border-zinc-100 p-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const count = parseQuantity(qty);
                        if (count == null) {
                          setError("Enter how many you sold.");
                          return;
                        }
                        if (count > product.onHand) {
                          setError(`Only ${product.onHand} on hand.`);
                          return;
                        }
                        const failed = onSell(product.barcode, count, note);
                        if (failed) {
                          setError(failed);
                          return;
                        }
                        setPicked(null);
                        setQuery("");
                      }}
                    >
                      <div className="grid grid-cols-[6rem_1fr] gap-2">
                        <label className="block text-xs text-zinc-500">
                          Quantity
                          <input
                            value={qty}
                            inputMode="numeric"
                            onChange={(event) => {
                              setQty(event.target.value);
                              setError("");
                            }}
                            className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base text-zinc-900"
                          />
                        </label>
                        <label className="block text-xs text-zinc-500">
                          Note (optional)
                          <input
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            placeholder="eBay, in person…"
                            className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base text-zinc-900"
                          />
                        </label>
                      </div>
                      {error ? <p className="text-xs text-red-600">{error}</p> : null}
                      <button
                        type="submit"
                        className="inv-primary w-full rounded-xl py-3 text-sm font-medium"
                      >
                        Sell and remove from stock
                      </button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}

function ScanConfirm({
  scan,
  onNext,
  onUndo,
  autoDismissMs,
}: {
  scan: SessionScan;
  onNext: () => void;
  onUndo?: () => void;
  autoDismissMs?: number;
}) {
  const sold = scan.tone === "ok";

  useEffect(() => {
    if (!autoDismissMs) return;
    const id = window.setTimeout(onNext, autoDismissMs);
    return () => window.clearTimeout(id);
  }, [autoDismissMs, onNext, scan.id]);

  return (
    <div
      className="pointer-events-none flex h-full items-end justify-center overflow-y-auto bg-black/40 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
      role="status"
      aria-live="polite"
    >
      <div
        className="pointer-events-auto relative w-full max-w-sm rounded-3xl bg-white p-6 pt-12 text-zinc-900 shadow-2xl"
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
        <p className="mt-4 text-sm text-zinc-400">
          Scan the next UPC whenever you’re ready.
        </p>
        <button
          type="button"
          onClick={onNext}
          className="mt-4 w-full rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white"
        >
          OK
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

function LotRow({
  lot,
  showLocation,
  isBottom,
  onRemove,
  onUpdateCost,
  canRemove,
}: {
  lot: Lot;
  showLocation?: boolean;
  isBottom: boolean;
  onRemove: () => void;
  onUpdateCost: (quantity: number, totalCostCents: number) => void;
  canRemove: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [quantity, setQuantity] = useState(String(lot.quantity));
  const eachDefault = (lot.totalCostCents / lot.quantity / 100).toFixed(2);
  const [eachPaid, setEachPaid] = useState(eachDefault);
  const [totalPaid, setTotalPaid] = useState((lot.totalCostCents / 100).toFixed(2));
  const [priceMode, setPriceMode] = useState<"each" | "total">("each");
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
    const eachCents = parseDollarsToCents(eachPaid);
    const totalCents = parseDollarsToCents(totalPaid);
    const nextCents =
      priceMode === "each" && nextQuantity != null && eachCents != null
        ? nextQuantity * eachCents
        : totalCents;
    if (nextQuantity == null || nextCents == null) {
      setError("Enter quantity and price each (or total).");
      return;
    }
    onUpdateCost(nextQuantity, nextCents);
    setEditing(false);
    setError("");
  };

  return (
    <li className="inv-lot rounded-xl px-3 py-3">
      {editing ? (
        <div className="space-y-2">
          <label className="block text-xs text-zinc-500">
            Quantity
            <input
              value={quantity}
              inputMode="numeric"
              onChange={(event) => {
                const next = event.target.value;
                setQuantity(next);
                const qty = parseQuantity(next);
                const eachCents = parseDollarsToCents(eachPaid);
                const totalCents = parseDollarsToCents(totalPaid);
                if (priceMode === "each" && qty != null && eachCents != null) {
                  setTotalPaid(((eachCents * qty) / 100).toFixed(2));
                } else if (priceMode === "total" && qty != null && totalCents != null) {
                  setEachPaid((totalCents / qty / 100).toFixed(2));
                }
              }}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-500">
              Price each
              <input
                value={eachPaid}
                inputMode="decimal"
                onChange={(event) => {
                  const next = event.target.value;
                  setEachPaid(next);
                  setPriceMode("each");
                  const cents = parseDollarsToCents(next);
                  const qty = parseQuantity(quantity);
                  if (qty != null && cents != null) {
                    setTotalPaid(((cents * qty) / 100).toFixed(2));
                  }
                }}
                className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-2 py-2 text-base"
              />
            </label>
            <label className="text-xs text-zinc-500">
              Total paid
              <input
                value={totalPaid}
                inputMode="decimal"
                onChange={(event) => {
                  const next = event.target.value;
                  setTotalPaid(next);
                  setPriceMode("total");
                  const cents = parseDollarsToCents(next);
                  const qty = parseQuantity(quantity);
                  if (qty != null && cents != null) {
                    setEachPaid((cents / qty / 100).toFixed(2));
                  }
                }}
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
                setQuantity(String(lot.quantity));
                setEachPaid(eachDefault);
                setTotalPaid((lot.totalCostCents / 100).toFixed(2));
                setPriceMode("each");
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
              {showLocation ? `${locationLabel(lotLocation(lot))} · ` : ""}
              {formatCents(lot.totalCostCents)} paid · {when}
            </p>
            {isBottom && (
              <p className="mt-1 text-xs font-medium text-emerald-700">
                Bottom · sells first
              </p>
            )}
          </div>
          <div className="flex items-center gap-1">
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600"
              >
                Edit
              </button>
            )}
            {canRemove && (
              <button
                type="button"
                onClick={onRemove}
                aria-label="Remove this layer"
                className="flex size-11 items-center justify-center rounded-lg text-red-500/80 hover:bg-red-50 hover:text-red-600"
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

function NoBarcodeForm({
  products,
  onCancel,
  onSave,
}: {
  products: Product[];
  onCancel: () => void;
  onSave: (input: {
    name: string;
    quantity: number;
    totalCostCents: number;
    barcode: string;
    sku?: string | null;
    imageUrl?: string | null;
  }) => void;
}) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const parsedQuantity = parseQuantity(quantity);
  const eachCents = parseDollarsToCents(price);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName) {
      setError("Enter a product name.");
      return;
    }
    if (compressing) {
      setError("Wait for the picture to finish.");
      return;
    }
    if (parsedQuantity == null) {
      setError("Quantity has to be at least 1.");
      return;
    }
    if (eachCents == null) {
      setError("Enter the price each, like 7.");
      return;
    }

    setBusy(true);
    const barcodes = [
      ...products.map((product) => product.barcode),
    ];
    const skus = products.map((product) => product.sku || "").filter(Boolean);
    onSave({
      name: nextName,
      quantity: parsedQuantity,
      totalCostCents: parsedQuantity * eachCents,
      barcode: generateInternalUpcA(barcodes),
      sku: generateInternalSku(skus),
      imageUrl,
    });
  };

  return (
    <main className="min-h-screen inv-page text-zinc-900">
      <form
        onSubmit={submit}
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">New pack or promo</h1>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-base text-zinc-500"
          >
            Cancel
          </button>
        </div>
        <p className="mt-2 text-sm text-zinc-500">
          Name it, add a picture, and save. A UPC and SKU are created for you.
        </p>

        <label className="mt-6 block text-sm text-zinc-500" htmlFor="nb-name">
          Name
        </label>
        <input
          id="nb-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          placeholder="30th Celebration Pack"
          autoComplete="off"
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg outline-none focus:border-zinc-900"
        />

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="nb-photo">
          Picture
        </label>
        <input
          id="nb-photo"
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setCompressing(true);
            setError("");
            void compressImageToJpegDataUrl(file)
              .then(setImageUrl)
              .catch(() => setError("Couldn't compress that picture."))
              .finally(() => setCompressing(false));
          }}
          className="mt-1 block w-full text-sm"
        />
        {compressing && (
          <p className="mt-2 text-sm text-zinc-500">Saving picture…</p>
        )}
        {imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt=""
            className="mt-2 h-24 w-24 rounded-xl object-contain ring-1 ring-zinc-200"
          />
        )}

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="nb-qty">
          Quantity
        </label>
        <input
          id="nb-qty"
          inputMode="numeric"
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg outline-none focus:border-zinc-900"
        />

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="nb-price">
          Price each
        </label>
        <input
          id="nb-price"
          inputMode="decimal"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          placeholder="7.00"
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-lg outline-none focus:border-zinc-900"
        />

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={busy || compressing}
          className="mt-auto rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white disabled:bg-zinc-300"
        >
          Add to stack
        </button>
      </form>
    </main>
  );
}
