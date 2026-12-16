/**
 * Computes a deterministic 8-character uppercase hex receipt number
 * from the SHA-256 digest of `(sql + String(value))` using Web Crypto.
 */
export async function computeReceiptNumber(sql: string, value: number): Promise<string> {
  const input = new TextEncoder().encode(`${sql}|${String(value)}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", input);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 4; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex.toUpperCase();
}
