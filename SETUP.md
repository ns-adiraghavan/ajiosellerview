# Seller Productivity Dashboard - setup

Tata Tele call reports vs a seller list. Same structure, login model, Action trigger pattern and theme as `ajiodb`.

## 1. Push to GitHub (Windows, no Git needed)
1. Create a fine-grained PAT for `ns-adiraghavan/ajiosellerview` (Contents: read & write, Actions: read, Workflows: read & write).
2. In PowerShell from this folder: `powershell -ExecutionPolicy Bypass -File .\deploy\push-to-github.ps1` and type the token at the prompt.
3. Revoke that token afterwards. Import the repo in Vercel (framework: Vite) for testing.

## 2. Settings
- Repo > Settings > Actions > General: Workflow permissions = **Read and write**.
- Edit `src/config.ts` only if the owner/repo differs.
- First logins (change them from Admin panel > Users, then delete the seeds):
  `sellerview@netscribes.com` / `SellerView@2026` (admin), `sellerviewclient@netscribes.com` / `SellerClient@2026` (client).

## 3. Uploading
Upload tab (admins) > paste the PAT once > two cards: **Seller list** and **Call report**. Either can be uploaded at any time, in any order.
1. Choose the file. The browser reads it and compares it with the stored data: New / Backfill / Conflict / Unchanged / Excluded.
2. Seller list only: confirm the phone column and which columns are private (remembered for next time).
3. Tick or untick *Apply backfills* and *Apply overwrites for conflicts*; download the cell-by-cell CSV if needed. Commit.
4. The Action merges it (~1-2 min) and stores a version with a cell-level diff. Rows missing from a newer file are never deleted.
- **Start new list** (seller card) replaces the list with another campaign's list; the old one stays in History.
- **History / Restore** per input. Versions older than 90 days are pruned (the live one never is).
- Admin panel > Settings: quick-drop seconds, N attempts, rejection keywords, agent alias map (`data/agents.json`), exclude list (`data/exclude.json`).

## 4. Production on nginx / EC2
- `npm ci && npm run build`, copy `dist/*` to `/var/www/sellerview`, use `deploy/nginx.conf` (set the real subdomain, add TLS).
- Optional auto-sync: repo secrets `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`, `EC2_TARGET_DIR` (=/var/www/sellerview).

## 5. Security - read this
Login is client-side (demo grade), as in ajiodb. `users.json` (password hashes) and `pii.json` (phones, brands, emails, call notes) are static files; anyone who knows the URL can fetch them. Before sharing outside Netscribes put nginx `auth_request` / basic auth in front of `/data/pii.json` and `/data/users.json`. Keep the GitHub repo **private**: `data/` holds the raw uploads and the exclude list. Never commit test inputs by hand (`.gitignore` blocks loose csv/xlsx at the root).

## 6. Tests
`py -I scripts/test_pipeline.py` (add `ACCEPT_CALLS=<csv> ACCEPT_SELLERS=<xlsx>` to print aggregates for real files) and `npx tsx scripts/test_metrics.ts`.
