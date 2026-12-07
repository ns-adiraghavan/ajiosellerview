import { useState } from "react";
import { Card, Tag } from "../components/ui";
import { verifyToken } from "../lib/github";

export const TOKEN_KEY = "sp_pat";
export const readToken = () => { try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; } };

export default function GitHubConnection({ token, setToken }: { token: string; setToken: (t: string) => void }) {
  const [input, setInput] = useState("");
  const [login, setLogin] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true); setErr("");
    try { const l = await verifyToken(input.trim()); setLogin(l); setToken(input.trim()); try { localStorage.setItem(TOKEN_KEY, input.trim()); } catch { /* ignore */ } setInput(""); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  const forget = () => { setToken(""); setLogin(null); try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } };
  return (
    <Card title="GitHub connection" sub="Needed to preview against stored data and to publish. Use a fine-grained token limited to this one repository (Contents: read & write, Actions: read). It is kept in this browser only.">
      {token ? (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><Tag tone="good">Token saved{login ? ` · ${login}` : ""}</Tag><button className="btn sm" onClick={forget}>Remove token from this browser</button></div>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div className="field" style={{ flex: "1 1 320px" }}><input className="plain" type="password" autoComplete="off" placeholder="github_pat_…" value={input} onChange={(e) => setInput(e.target.value)} /></div>
          <button className="btn primary" disabled={!input.trim() || busy} onClick={connect}>{busy ? "Checking…" : "Connect"}</button>
        </div>)}
      {err && <div className="callout bad" style={{ marginTop: 10 }}>{err}</div>}
    </Card>
  );
}
