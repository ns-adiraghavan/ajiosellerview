// Seller list parse for the upload preview. Mirrors scripts/sellers_build.py.
import { normPhone } from "./merge";
import type { Row, Table } from "./table";
import type { SellerMapping } from "../../data/types";

const PHONE_HDR = /phone|mobile|contact|number|\bmob\b|whatsapp/i;
const PRIVATE_HDR = /brand|name|e-?mail|mail|phone|mobile|contact|number|address|gst|pan\b|whatsapp|owner|person/i;

export function phoneShare(values: string[]): number {
  const vals = values.filter(Boolean);
  if (!vals.length) return 0;
  return vals.filter((v) => { const n = v.replace(/\D/g, "").length; return n >= 10 && n <= 13; }).length / vals.length;
}
export function detectPhoneColumn(t: Table): string | null {
  const share = Object.fromEntries(t.headers.map((h) => [h, phoneShare(t.rows.map((r) => r[h] ?? ""))]));
  const named = t.headers.filter((h) => PHONE_HDR.test(h) && share[h] >= 0.5);
  if (named.length) return named.reduce((a, b) => (share[b] > share[a] ? b : a));
  const best = t.headers.reduce<string | null>((a, b) => (a == null || share[b] > share[a] ? b : a), null);
  return best && share[best] >= 0.6 ? best : null;
}
export function defaultPrivate(t: Table, phone: string | null): string[] {
  return t.headers.filter((h) => h === phone || PRIVATE_HDR.test(h) || t.rows.slice(0, 200).some((r) => (r[h] ?? "").includes("@")));
}
export function resolveMapping(t: Table, remembered: SellerMapping | null): { mapping: SellerMapping | null; source: "remembered" | "detected" | null } {
  if (remembered && t.headers.includes(remembered.phone)) return { mapping: { phone: remembered.phone, private: remembered.private.filter((c) => t.headers.includes(c)) }, source: "remembered" };
  const phone = detectPhoneColumn(t);
  return phone ? { mapping: { phone, private: defaultPrivate(t, phone) }, source: "detected" } : { mapping: null, source: null };
}

/** sha1 of the row's sorted "col=value" pairs, first 12 hex chars (= sellers_build.row_hash). */
export async function rowHash(r: Row): Promise<string> {
  const s = Object.keys(r).filter((k) => !k.startsWith("_")).sort().map((k) => `${k}=${r[k]}`).join("\x1f");
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

/** Same keys as the pipeline: phone#n (n-th row on that number), or x:<hash> for rows without a valid phone. */
export async function keySellers(t: Table, phoneCol: string): Promise<{ rows: Record<string, Row>; shared: number; invalid: number; cleaned: number }> {
  const rows: Record<string, Row> = {};
  const seen = new Map<string, number>();
  let invalid = 0, cleaned = 0;
  for (const r of t.rows) {
    const raw = r[phoneCol] ?? "";
    const p = normPhone(raw);
    if (p) { const n = (seen.get(p) ?? 0) + 1; seen.set(p, n); rows[`${p}#${n}`] = r; if (/[^\d+\s\-()]/.test(raw)) cleaned++; }
    else { invalid++; let k = `x:${await rowHash(r)}`; while (rows[k]) k += "+"; rows[k] = r; }
  }
  return { rows, shared: [...seen.values()].filter((n) => n > 1).length, invalid, cleaned };
}
