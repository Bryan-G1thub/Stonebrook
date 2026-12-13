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
