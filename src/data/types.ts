/** Agent Disposition Name: accepted = Interested, rejected = Not Interested, callback = Callback Requested,
 *  rnr = Ringing Not Responding, cpd = Call Picked Disconnected, nrso = Not Reachable Switched Off,
 *  untagged = blank, other = a name outside these six. Display labels: OUTCOME_LABEL. */
export type Outcome = "accepted" | "rejected" | "callback" | "rnr" | "cpd" | "nrso" | "untagged" | "other";
export type NcBucket = "unreachable" | "declined" | "noanswer" | "other";
export type Exclusion = "test" | "excludeList" | "agentMobile";

/** One row of public/data/calls.json (no phone numbers or notes: those are in pii.json). */
export interface Call {
  id: string;
  /** IST calendar date, yyyy-mm-dd. */
  date: string | null;
  time: string | null;
  hour: number | null;
  agent: string | null;
  connected: boolean;
  status: string;
  /** Agent OnCallTime (else Inbound Duration, else Call Duration), seconds. */
  agentSec: number;
  /** Outbound Duration, seconds; 0 when blank or not connected. */
  talkSec: number;
  outcome: Outcome;
  disp: string | null;
  nc: NcBucket | null;
  reason: string | null;
  hangup: string | null;
  circle: string | null;
  operator: string | null;
  /** Phone id: joins calls to sellers; the number itself is pii.phones[pid]. */
  pid: number | null;
  excl: Exclusion | null;
  flags: string[];
  /** Set in the browser (markRedials): placed within settings.redialGapMin of the previous call to the same number that day. */
  redial?: boolean;
}

export interface SellerRow { key: string; pid: number | null; attrs: Record<string, string>; flags: string[] }

export interface Pii {
  phones: Record<string, string>;
  notes: Record<string, string>;
  sellerColumns: string[];
  sellers: Record<string, Record<string, string>>;
}

export interface StoreInfo {
  versionId: string; ts: string; uploader?: string | null; filename?: string | null; rows: number;
  dateRange?: [string, string] | null; excluded?: number; agentMobiles?: number;
  columns?: string[]; privateColumns?: string[]; phoneColumn?: string | null;
}
export interface Meta { versionId: string; generatedAt: string; dataAsOf: string | null; calls: StoreInfo | null; sellers: StoreInfo | null }

export interface SellerMapping { phone: string; private: string[] }
export interface Settings {
  quickDropSec: number;
  /** Separate attempts in one day needed before a never-connected seller counts as Unreachable. */
  attemptsN: number;
  /** A call to the same number within this many minutes of the previous one is a back-to-back redial. */
  redialGapMin: number;
  rejectionNoteKeywords: string[];
  sellerColumns: SellerMapping | null;
}
export const DEFAULT_SETTINGS: Settings = { quickDropSec: 15, attemptsN: 3, redialGapMin: 30, rejectionNoteKeywords: [], sellerColumns: null };

export type InputKind = "calls" | "sellers";
export interface VersionEntry {
  id: string; type: "upload" | "restore" | "newlist"; restoredFrom?: string; ts: string; uploader?: string | null;
  filename: string; note: string; file: string; state: string; sha256: string; size: number; rows: number;
  dateRange?: [string, string] | null; year?: string | null;
  merge?: { new: number; backfill: number; conflict: number; unchanged: number; appliedBackfill: boolean; appliedOverwrite: boolean };
  diff: { added: number; removed: number; changed: number; cells: number };
}
export interface StoreManifest { activeId: string | null; versions: VersionEntry[] }
export interface Manifest { retentionDays: number; calls: StoreManifest; sellers: StoreManifest }

export interface DiffRow {
  kind: "added" | "removed" | "changed"; key: string; id: string;
  changes?: { f: string; o: unknown; n: unknown }[];
  info?: Record<string, string | null>;
}
export interface Diff {
  id: string; vs: string | null;
  summary: { added: number; removed: number; changed: number; cells: number; unchanged: number; fields: Record<string, number> };
  rows: DiffRow[]; truncated: boolean;
}

export type Role = "admin" | "client";
export interface User {
  id: string; email: string; name: string; role: Role; canViewContacts: boolean; active: boolean;
  salt: string; hash: string; iter: number; createdAt?: string;
}
export interface Visibility { tabs: Record<string, boolean> }
