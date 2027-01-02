import { breakLabel } from "@/dash/breakNumber";
import { ensurePresetCostLines, streamerCountLines } from "@/dash/streamParse";
import type { BreakStream, CostLine, Round } from "@/dash/streamTypes";
import {
  applyRoundPacks,
  type BreakPull,
  type LastUnmapped,
} from "@/turbo-inventory/breakStock";
import { applyInitialChannelSplit } from "@/turbo-inventory/locations";
import type { InventoryDatabase } from "@/turbo-inventory/types";

function stampLegacyBarcodes(costs: CostLine[], packSkus: Record<string, string>) {
  return costs.map((line) => {
    if (!line.preset || line.barcode) return line;
    const mapped = (packSkus[line.name] || "").trim();
    return mapped ? { ...line, barcode: mapped } : line;
  });
}

function packQty(line: CostLine, packs: Record<string, number>) {
  return Math.max(
    0,
    Math.floor(
      Number(packs[line.id] ?? packs[line.barcode || ""] ?? packs[line.name] ?? line.qty) ||
        0,
    ),
  );
}

/** Set a break's pack counts and pull the matching units from inventory. */
export function applyBreakPacks(
  stream: BreakStream,
  round: Round,
  packs: Record<string, number>,
  inventory: InventoryDatabase,
  packSkus: Record<string, string>,
) {
  const stamped = stampLegacyBarcodes(ensurePresetCostLines(round.costs), packSkus);
  const pulls: BreakPull[] = [];
  const lastUnmapped: LastUnmapped[] = [];
  const soldAt = new Date().toISOString();

  for (const line of streamerCountLines(stamped)) {
    const qty = packQty(line, packs);
    if (line.barcode) {
      pulls.push({ barcode: line.barcode, name: line.name, qty });
    } else if (qty > 0) {
      lastUnmapped.push({
        presetName: line.name,
        qty,
        streamId: stream.id,
        roundId: round.id,
        at: soldAt,
      });
    }
  }

  const ready = inventory.locationsReady
    ? inventory
    : applyInitialChannelSplit(inventory);
  const applied = applyRoundPacks(ready, {
    streamId: stream.id,
    streamName: stream.name,
    roundId: round.id,
    breakLabel: round.breakNumber != null ? breakLabel(round.breakNumber) : round.name,
    pulls,
    inventoryApplied: round.inventoryApplied,
    inventorySkus: round.inventorySkus,
    soldAt,
  });

  const costs = stamped
    .filter((line) => !(line.name === "Break cost" && !line.preset))
    .map((line) => {
      if (!line.preset) return line;
      const qty = packQty(line, packs);
      const cost = line.barcode ? applied.lineCosts[line.barcode] : undefined;
      if (cost?.mapped) {
        return {
          ...line,
          qty,
          unitPrice: 0,
          fifo: true,
          fifoCostCents: cost.fifoCostCents,
          fifoUnitCosts: cost.fifoUnitCosts,
          amount: Math.round(cost.fifoCostCents) / 100,
        };
      }
      return { ...line, qty, fifo: false, amount: line.amount };
    });

  const next: Round = {
    ...round,
    costs,
    inventoryApplied: applied.inventoryApplied,
    inventorySkus: applied.inventorySkus,
  };
  return {
    round: next,
    database: applied.database,
    lastUnmapped: [...applied.lastUnmapped, ...lastUnmapped],
  };
}
