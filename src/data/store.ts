import { DATA_BASE } from "../config";
import { DEFAULT_SETTINGS, type Call, type Diff, type Manifest, type Meta, type Pii, type SellerRow, type Settings, type Visibility } from "./types";

async function getJson<T>(file: string): Promise<T | null> {
  try {
    const res = await fetch(`${DATA_BASE}/${file}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch { return null; }
}

export interface Loaded {
  meta: Meta | null;
  calls: Call[];
  sellers: SellerRow[];
  sellerColumns: string[];
  pii: Pii | null;
  settings: Settings;
  visibility: Visibility;
  manifest: Manifest | null;
  loadedAt: number;
}
export const DEFAULT_VISIBILITY: Visibility = { tabs: { overview: true, agents: true, stages: true, time: true, sellers: true, contact: true, quality: true } };

export async function loadAll(opts: { contacts: boolean; admin: boolean }): Promise<Loaded> {
  const [meta, calls, sellers, vis, settings, pii, manifest] = await Promise.all([
    getJson<Meta>("meta.json"),
    getJson<{ rows: Call[] }>("calls.json"),
    getJson<{ columns: string[]; rows: SellerRow[] }>("sellers.json"),
    getJson<Visibility>("visibility.json"),
    getJson<Partial<Settings>>("settings.json"),
    opts.contacts ? getJson<Pii>("pii.json") : Promise.resolve(null),
    opts.admin ? getJson<Manifest>("versions.json") : Promise.resolve(null),
  ]);
  return {
    meta, calls: calls?.rows ?? [], sellers: sellers?.rows ?? [], sellerColumns: sellers?.columns ?? [], pii, manifest,
    settings: { ...DEFAULT_SETTINGS, ...(settings ?? {}) }, loadedAt: Date.now(),
    visibility: { tabs: { ...DEFAULT_VISIBILITY.tabs, ...(vis?.tabs ?? {}) } },
  };
}
export const loadDiff = (id: string) => getJson<Diff>(`diffs/${id}.json`);
export const loadMeta = () => getJson<Meta>("meta.json");
