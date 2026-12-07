// ------------------------------------------------------------------
// Central config. Edit GITHUB.owner / GITHUB.repo once for your repo.
// No token is stored here: the admin pastes a fine-grained PAT in the
// Admin panel (kept in that browser's localStorage only).
// ------------------------------------------------------------------
export const GITHUB = {
  owner: "ns-adiraghavan",
  repo: "ajiosellerview",
  branch: "main",
  incoming: {
    calls: { data: "data/incoming/calls/latest.csv", meta: "data/incoming/calls/meta.json" },
    sellers: { data: "data/incoming/sellers/latest.csv", meta: "data/incoming/sellers/meta.json" },
  },
  restorePath: "data/incoming/restore.json",
  agentsPath: "data/agents.json",
  excludePath: "data/exclude.json",
  settingsPath: "public/data/settings.json",
  usersPath: "public/data/users.json",
  visibilityPath: "public/data/visibility.json",
  workflowFile: "refresh.yml",
};

export const APP = {
  title: "Seller Productivity Dashboard",
  retentionDays: 90,
};

/** Runtime JSON is served from here (nginx /data, or Vite public/data locally). */
export const DATA_BASE = "/data";

export const TABS = [
  { key: "overview", label: "Overview" },
  { key: "agents", label: "Agents" },
  { key: "stages", label: "Stages" },
  { key: "time", label: "Time by outcome" },
  { key: "sellers", label: "Sellers" },
  { key: "contact", label: "Contactability" },
  { key: "quality", label: "Data quality" },
] as const;
export type TabKey = (typeof TABS)[number]["key"] | "upload";
