import { useState } from "react";
import GitHubConnection from "./GitHubConnection";
import Users from "./Users";
import Access from "./Access";
import Settings from "./Settings";
import type { SessionUser } from "../auth";
import type { Loaded } from "../data/store";
import type { User } from "../data/types";

type Sub = "settings" | "users" | "access";

/** Uploads live in the Upload tab; this panel keeps settings, users and client access. */
export default function AdminPanel({ me, data, users, token, setToken, onReload, onUsersChanged }: { me: SessionUser; data: Loaded; users: User[] | null; token: string; setToken: (t: string) => void; onReload: () => void; onUsersChanged: () => void }) {
  const [sub, setSub] = useState<Sub>("settings");
  const subs: [Sub, string][] = [["settings", "Settings"], ["users", "Users"], ["access", "Client access"]];
  return (
    <div style={{ padding: 24, display: "grid", gap: 14 }}>
      <GitHubConnection token={token} setToken={setToken} />
      <div className="seg" style={{ width: "fit-content" }}>{subs.map(([k, l]) => <button key={k} className={sub === k ? "on" : ""} onClick={() => setSub(k)}>{l}</button>)}</div>
      {sub === "settings" && <Settings token={token} settings={data.settings} calls={data.calls} onChanged={onReload} />}
      {sub === "users" && <Users token={token} users={users} me={me.email} onChanged={onUsersChanged} />}
      {sub === "access" && <Access token={token} visibility={data.visibility} onChanged={onReload} />}
    </div>
  );
}
