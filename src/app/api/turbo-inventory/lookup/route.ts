import { NextRequest, NextResponse } from "next/server";
import { barcodeLookupCandidates } from "@/turbo-inventory/barcode";

const cache = new Map<string, string | null>();

export async function GET(request: NextRequest) {
  const candidates = barcodeLookupCandidates(request.nextUrl.searchParams.get("barcode") ?? "");
  if (candidates.length === 0) {
    return NextResponse.json({ name: null });
  }

  for (const code of candidates) {
    const cached = cache.get(code);
    if (cached) return NextResponse.json({ name: cached });
    if (cached === null) continue;

    const result = await lookupUpcItemDb(code);
    if (!result.definitive) continue;

    cache.set(code, result.name);
    if (result.name) {
      for (const other of candidates) cache.set(other, result.name);
      return NextResponse.json({ name: result.name });
    }
  }

  return NextResponse.json({ name: null });
}

async function lookupUpcItemDb(barcode: string) {
  try {
    const response = await fetch(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${barcode}`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) return { name: null, definitive: false };

    const data = (await response.json()) as {
      items?: { title?: string }[];
    };
    return { name: cleanName(data.items?.[0]?.title), definitive: true };
  } catch {
    return { name: null, definitive: false };
  }
}

function cleanName(value: string | undefined) {
  const name = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!name) return null;
  return name.slice(0, 160);
}
