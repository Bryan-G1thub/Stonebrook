export function normalizeBarcode(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 14) return digits;
  return raw.trim();
}

/** Same physical code, whether the scanner sends 12, 13, or 14 digits. */
export function barcodeKey(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8) return raw.trim();
  const body = digits.length > 14 ? digits.slice(-14) : digits;
  return body.replace(/^0+/, "") || "0";
}

export function barcodesMatch(stored: string, scanned: string) {
  const storedKey = barcodeKey(stored);
  const scannedKey = barcodeKey(scanned);
  if (!storedKey || !scannedKey) return false;
  if (storedKey === scannedKey) return true;
  const scannedDigits = scanned.replace(/\D/g, "");
  return storedKey.length >= 8 && scannedDigits.includes(storedKey);
}

/** Scanners disagree on a leading zero, so try the 12-digit UPC and the 13-digit EAN. */
/** UPC-A check digit for an 11-digit body. */
export function upcACheckDigit(body11: string) {
  if (!/^\d{11}$/.test(body11)) throw new Error("UPC-A body must be 11 digits");
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const n = Number(body11[i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidUpcA(code: string) {
  if (!/^\d{12}$/.test(code)) return false;
  return upcACheckDigit(code.slice(0, 11)) === code[11];
}

/** Internal UPC-A: prefix 29 + 9-digit payload + valid check digit. */
export function generateInternalUpcA(existing: Iterable<string> = []) {
  const taken = new Set(
    [...existing].map((code) => code.replace(/\D/g, "")),
  );
  for (let attempt = 0; attempt < 50; attempt++) {
    const payload = String(Math.floor(Math.random() * 1_000_000_000)).padStart(
      9,
      "0",
    );
    const body = `29${payload}`;
    const code = `${body}${upcACheckDigit(body)}`;
    if (!taken.has(code)) return code;
  }
  throw new Error("Could not generate a unique internal UPC");
}

const SKU_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateInternalSku(existing: Iterable<string> = []) {
  const taken = new Set([...existing].map((sku) => sku.toUpperCase()));
  for (let attempt = 0; attempt < 50; attempt++) {
    let body = "";
    for (let i = 0; i < 6; i++) {
      body += SKU_ALPHABET[Math.floor(Math.random() * SKU_ALPHABET.length)];
    }
    const sku = `SKU-${body}`;
    if (!taken.has(sku)) return sku;
  }
  throw new Error("Could not generate a unique SKU");
}

export function barcodeLookupCandidates(raw: string) {
  const digits = raw.replace(/\D/g, "");
  const candidates: string[] = [];
  const add = (value: string) => {
    if (/^\d{8,14}$/.test(value) && !candidates.includes(value)) candidates.push(value);
  };

  add(digits);
  if (digits.length === 13 && digits.startsWith("0")) add(digits.slice(1));
  if (digits.length === 12) add(`0${digits}`);
  if (digits.length === 14 && digits.startsWith("0")) add(digits.replace(/^0+/, ""));

  return candidates;
}
