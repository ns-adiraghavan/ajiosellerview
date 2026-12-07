import { useState } from "react";
import UploadCard from "./UploadCard";
import Versions from "./Versions";
import GitHubConnection from "./GitHubConnection";
import type { Loaded } from "../data/store";
import type { InputKind } from "../data/types";

/** Upload tab (admins only): two independent cards side by side, then the history of the one picked. */
export default function UploadTab({ data, token, setToken, who, onReload }: { data: Loaded; token: string; setToken: (t: string) => void; who: string; onReload: () => void }) {
  const [hist, setHist] = useState<InputKind | null>(null);
  return (
    <div className="grid">
      {!token && <GitHubConnection token={token} setToken={setToken} />}
      <div className="up-cards">
        {(["sellers", "calls"] as const).map((k) => (
          <UploadCard key={k} kind={k} token={token} meta={data.meta} manifest={data.manifest} settings={data.settings} who={who} onDone={onReload} onHistory={() => setHist(hist === k ? null : k)} />
        ))}
      </div>
      {hist && <Versions kind={hist} token={token} manifest={data.manifest} meta={data.meta} who={who} onDone={onReload} />}
    </div>
  );
}
