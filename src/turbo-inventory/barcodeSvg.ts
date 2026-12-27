const EAN_L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const EAN_G = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];
const EAN_R = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];
const EAN_PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

const CODE128 = [
  "11011001100",
  "11001101100",
  "11001100110",
  "10010011000",
  "10010001100",
  "10001001100",
  "10011001000",
  "10011000100",
  "10001100100",
  "11001001000",
  "11001000100",
  "11000100100",
  "10110011100",
  "10011011100",
  "10011001110",
  "10111001100",
  "10011101100",
  "10011100110",
  "11001110010",
  "11001011100",
  "11001001110",
  "11011100100",
  "11001110100",
  "11101101110",
  "11101001100",
  "11100101100",
  "11100100110",
  "11101100100",
  "11100110100",
  "11100110010",
  "11011011000",
  "11011000110",
  "11000110110",
  "10100011000",
  "10001011000",
  "10001000110",
  "10110001000",
  "10001101000",
  "10001100010",
  "11010001000",
  "11000101000",
  "11000100010",
  "10110111000",
  "10110001110",
  "10001101110",
  "10111011000",
  "10111000110",
  "10001110110",
  "11101110110",
  "11010001110",
  "11000101110",
  "11011101000",
  "11011100010",
  "11011101110",
  "11101011000",
  "11101000110",
  "11100010110",
  "11101101000",
  "11101100010",
  "11100011010",
  "11101111010",
  "11001000010",
  "11110001010",
  "10100110000",
  "10100001100",
  "10010110000",
  "10010000110",
  "10000101100",
  "10000100110",
  "10110010000",
  "10110000100",
  "10011010000",
  "10011000010",
  "10000110100",
  "10000110010",
  "11000010010",
  "11001010000",
  "11110111010",
  "11000010100",
  "10001111010",
  "10100111100",
  "10010111100",
  "10010011110",
  "10111100100",
  "10011110100",
  "10011110010",
  "11110100100",
  "11110010100",
  "11110010010",
  "11011011110",
  "11011110110",
  "11110110110",
  "10101111000",
  "10100011110",
  "10001011110",
  "10111101000",
  "10111100010",
  "11110101000",
  "11110100010",
  "10111011110",
  "10111101110",
  "11101011110",
  "11110101110",
  "11010000100",
  "11010010000",
  "11010011100",
  "1100011101011",
];

function barsToSvg(bits: string, label: string) {
  const barWidth = 2;
  const quiet = 10;
  const height = 72;
  const width = (bits.length + quiet * 2) * barWidth;
  let x = quiet * barWidth;
  const rects: string[] = [];
  for (const bit of bits) {
    if (bit === "1") {
      rects.push(
        `<rect x="${x}" y="0" width="${barWidth}" height="${height}" fill="#111"/>`,
      );
    }
    x += barWidth;
  }
  const safe = label
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + 22}" viewBox="0 0 ${width} ${height + 22}" role="img" aria-label="${safe}"><rect width="100%" height="100%" fill="#fff"/>${rects.join("")}<text x="${width / 2}" y="${height + 16}" text-anchor="middle" font-family="ui-monospace, Consolas, monospace" font-size="12" fill="#111">${safe}</text></svg>`;
}

function ean13Bits(code13: string) {
  const digits = code13.split("").map(Number);
  const parity = EAN_PARITY[digits[0]];
  let bits = "101";
  for (let i = 0; i < 6; i++) {
    const digit = digits[i + 1];
    bits += parity[i] === "L" ? EAN_L[digit] : EAN_G[digit];
  }
  bits += "01010";
  for (let i = 7; i < 13; i++) bits += EAN_R[digits[i]];
  bits += "101";
  return bits;
}

function code128Bits(value: string) {
  const codes = [104];
  for (const char of value) {
    const code = char.charCodeAt(0) - 32;
    if (code < 0 || code > 95) {
      throw new Error("Barcode has characters Code 128 cannot print.");
    }
    codes.push(code);
  }
  let checksum = codes[0];
  for (let i = 1; i < codes.length; i++) checksum += codes[i] * i;
  codes.push(checksum % 103);
  codes.push(106);
  return codes.map((code) => CODE128[code]).join("");
}

export function barcodeKind(raw: string): "ean13" | "upca" | "code128" {
  const digits = raw.replace(/\D/g, "");
  if (digits === raw && digits.length === 13) return "ean13";
  if (digits === raw && digits.length === 12) return "upca";
  return "code128";
}

export function barcodeSvg(raw: string) {
  const value = raw.trim();
  if (!value) throw new Error("Missing barcode.");
  const kind = barcodeKind(value);
  if (kind === "ean13") return barsToSvg(ean13Bits(value), value);
  if (kind === "upca") return barsToSvg(ean13Bits(`0${value}`), value);
  return barsToSvg(code128Bits(value), value);
}
