import { useCallback, useEffect, useMemo, useState } from "react";
import { TABS, type TabKey } from "./config";
import { getSession, loadUsers, setSession, toSession, type SessionUser } from "./auth";
import { DEFAULT_VISIBILITY, loadAll, type Loaded } from "./data/store";
import { NO_FILTERS, dateBounds, filterCalls, filterSellers, markRedials, sellerIndex, sellerViews, type Filters, type SellerView } from "./data/metrics";
import { DEFAULT_SETTINGS, type Call, type Settings, type User } from "./data/types";
import { UiCtx, type Ui } from "./components/UiContext";
import Login from "./components/Login";
import Header from "./components/Header";
import FilterBar from "./components/FilterBar";
import { CallsDrawer, SellersDrawer } from "./components/Overlays";
import { Center } from "./components/ui";
import AdminPanel from "./admin/AdminPanel";
import UploadTab from "./admin/UploadTab";
import { readToken } from "./admin/GitHubConnection";
import Overview from "./tabs/Overview";
import Agents from "./tabs/Agents";
import Stages from "./tabs/Stages";
import TimeByOutcome from "./tabs/TimeByOutcome";
import Sellers from "./tabs/Sellers";
import Contactability from "./tabs/Contactability";
import DataQuality from "./tabs/DataQuality";
import type { TabProps } from "./tabs/common";

const VIEWS: Record<Exclude<TabKey, "upload">, (p: TabProps) => JSX.Element> = { overview: Overview, agents: Agents, stages: Stages, time: TimeByOutcome, sellers: Sellers, contact: Contactability, quality: DataQuality };
type Drill = { kind: "calls"; title: string; sub?: string; calls: Call[] } | { kind: "sellers"; title: string; sub?: string; sellers: SellerView[] };

export default function App() {
  const [users, setUsers] = useState<User[] | null>(null);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<TabKey>("overview");
  const [adminView, setAdminView] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [token, setToken] = useState(readToken);

  const reloadUsers = useCallback(async () => { const u = await loadUsers(); setUsers(u); return u; }, []);
  useEffect(() => {
    (async () => {
      const u = await reloadUsers();
      const s = getSession();
      if (s && u) { const fresh = u.find((x) => x.email === s.email && x.active); if (fresh) setUser(toSession(fresh)); else setSession(null); }
      setUsersLoaded(true);
    })();
  }, [reloadUsers]);

  const isAdmin = user?.role === "admin";
  const reload = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setData(await loadAll({ contacts: user.canViewContacts, admin: user.role === "admin" }));
    setLoading(false);
  }, [user]);
  useEffect(() => { reload(); }, [reload]);

  const toast = useCallback((m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(null), 2600); }, []);
  const tabs = useMemo(() => [...TABS.filter((t) => isAdmin || (data?.visibility ?? DEFAULT_VISIBILITY).tabs[t.key] !== false), ...(isAdmin ? [{ key: "upload" as const, label: "Upload" }] : [])], [data, isAdmin]);
  useEffect(() => { if (tabs.length && !tabs.some((t) => t.key === tab)) setTab(tabs[0].key); }, [tabs, tab]);

  const settings: Settings = useMemo(() => ({ ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) }), [data]);
  // Redials are marked on the whole store (before filters), so a filter never turns a redial into a "first" call.
  const allCalls = useMemo(() => markRedials(data?.calls ?? [], settings.redialGapMin), [data, settings.redialGapMin]);
  const allSellers = data?.sellers ?? [];
  const idx = useMemo(() => sellerIndex(allSellers), [allSellers]);
  const calls = useMemo(() => filterCalls(allCalls, filters, idx), [allCalls, filters, idx]);
  const sellers = useMemo(() => filterSellers(allSellers, filters), [allSellers, filters]);
  const views = useMemo(() => sellerViews(sellers, calls, settings.attemptsN), [sellers, calls, settings.attemptsN]);
  const bounds = useMemo(() => dateBounds(allCalls), [allCalls]);

  const ui: Ui = useMemo(() => ({
    openCalls: (title, c, sub) => setDrill({ kind: "calls", title, calls: c, sub }),
    openSellers: (title, s, sub) => setDrill({ kind: "sellers", title, sellers: s, sub }),
    pii: data?.pii ?? null,
    canViewContacts: !!user?.canViewContacts,
    settings,
    sellerColumns: data?.sellerColumns ?? [],
    toast,
  }), [data, user, toast, settings]);

  if (!usersLoaded) return <Center title="Loading…" />;
  if (!user) return <Login users={users} onSignIn={(u) => { setSession(u); setUser(u); }} />;
  const signOut = () => { setSession(null); setUser(null); setData(null); setAdminView(false); setFilters(NO_FILTERS); };
  const meta = data?.meta;
  const empty = !meta || (!allCalls.length && !allSellers.length);

  let body: JSX.Element;
  if (adminView && isAdmin && data) body = <AdminPanel me={user} data={data} users={users} token={token} setToken={setToken} onReload={reload} onUsersChanged={reloadUsers} />;
  else if (!data) body = <Center title="Loading data…" />;
  else if (!tabs.length) body = <Center title="No tabs are available for this login" sub="Please contact the Netscribes team." />;
  else {
    const View = tab === "upload" ? null : VIEWS[tab];
    body = (
      <>
        <nav className="tabs" role="tablist">{tabs.map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} className={`tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>{t.label}</button>)}</nav>
        {tab === "upload" && isAdmin ? (
          <main style={{ padding: 24 }}><UploadTab data={data} token={token} setToken={setToken} who={user.email} onReload={reload} /></main>
        ) : empty || !meta ? (
          <Center title="No data published yet" sub={isAdmin ? "Open the Upload tab and upload a call report or a seller list." : "The dashboard will appear here once the first upload is published."} />
        ) : (
          <>
            <FilterBar filters={filters} setFilters={setFilters} calls={allCalls} sellers={allSellers} sellerColumns={data.sellerColumns} shown={calls.length} bounds={bounds} />
            <main style={{ padding: 24 }}>{View && <View calls={calls} allCalls={allCalls} sellers={sellers} views={views} hasList={allSellers.length > 0} idx={idx} meta={meta} filters={filters} settings={settings} />}</main>
          </>
        )}
      </>
    );
  }

  return (
    <UiCtx.Provider value={ui}>
      <Header user={user} meta={meta ?? null} adminView={adminView} onToggleAdmin={() => setAdminView((v) => !v)} onRefresh={reload} onSignOut={signOut} refreshing={loading} />
      {body}
      {drill?.kind === "calls" && <CallsDrawer title={drill.title} sub={drill.sub} calls={drill.calls} onClose={() => setDrill(null)} />}
      {drill?.kind === "sellers" && <SellersDrawer title={drill.title} sub={drill.sub} sellers={drill.sellers} onClose={() => setDrill(null)} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </UiCtx.Provider>
  );
}
