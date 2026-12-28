# neox · GateProof — site

Static site for **neox** / **GateProof** (v20261227.1214.0): a recomputable delivery-gates
audit, sold in three fixed-scope tiers. No framework, no build step for the landing
page: plain HTML, inline critical CSS, and a small inline script at the end of each page
(no extra request).

| Path | Content |
|------|---------|
| `index.html` | English homepage (default) — offer, recomputable reads, pricing, limits, contact |
| `zh/index.html` | Chinese homepage (`hreflang="zh-CN"`) |
| `evidence/index.html` | English evidence page rendered from experiment JSON served by the data API |
| `zh/evidence/index.html` | Chinese evidence page |
| inline `<script id="site-js">` in `index.html` / `zh/index.html` | Language-aware UI: plan selection, attribution, visit counters, feedback widget, form submit. Kept identical in both pages. |
| `cloudflare/` | Cloudflare Worker API (`/api/visit`, `/api/event`, `/api/message`, `/api/feedback`, `/api/stats`, `/health`) + read-only data routes (`/data`, `/data/evidence.json`, `/data/experiments/<name>.json`) + D1 schema/migrations |
| `_redirects` | Legacy `/evidence.json` and `/data/experiments/*` redirects to the data API |
| `tools/` | Verification/collection scripts: `verify_numbers.mjs`, `metrics.mjs`, `build_evidence.py`, `collect_evidence.py`, `publish_site_data.py`, `build_galaxy.py` |
| `llms.txt`, `sitemap.xml`, `robots.txt` | Crawler surfaces |
| `starmap.html` | Capability star map (archived interactive visualisation) |

## Site data lives in Cloudflare D1, not in this repository

`evidence.json` and the raw experiment files were moved out of the repo (they are
gitignored now). Cloudflare D1 table `site_data` stores them and the Worker serves them
read-only:

- `GET https://api.neox.loc.cc/data` — list of keys (no bodies)
- `GET https://api.neox.loc.cc/data/evidence.json`
- `GET https://api.neox.loc.cc/data/experiments/<name>.json`

The Worker sends ETag/304, CORS for `https://neox.loc.cc`, and
`Cache-Control: public, max-age=300`. Tooling uses `NEOX_DATA_BASE` to override the API
base (default `https://api.neox.loc.cc`).

Publishing or refreshing the data:

```sh
# after tools/collect_evidence.py --neo <repo> --skip-boot writes a gitignored evidence.json
CLOUDFLARE_API_TOKEN=... python3 tools/publish_site_data.py
CLOUDFLARE_API_TOKEN=... python3 tools/publish_site_data.py --check
python3 tools/build_evidence.py            # rebuild evidence/index.html from API
python3 tools/build_evidence.py --check    # evidence page must match raw JSON byte for byte
```

## Facts shown on the page (recorded 2026-12-28, Neo main commit 5721d6941)

All public numbers have one source of truth in the Neo repository and a command
that reproduces them:

```sh
python3 plugins/scripts/ops/nt_version.py current           # 20261227.1214.0
make -s gates-fast   # fast roster 102: 65 judged, 0 red, 4 undetermined (env), 33 registered skips (~1.3s)
                     # 397 registered gates total
grep -c '\.route("/api' crates/neo-neox-cli/src/serve_opencode.rs   # 49
cargo test --locked -p neo-neox-cli   # 366 passed / 1 failed / 2 ignored
```

The one recorded test failure is `neo_p54_parity` (`permission_denied` serve/opencode
differ from the tui baseline); it is reported honestly on the public page rather than
hidden.

## Develop and verify

```sh
node tests/setup.mjs
node tests/html-check.mjs            # static HTML/JSON-LD/landing checks
node tools/verify_numbers.mjs        # page numbers must equal API evidence latest
node --test cloudflare/worker.test.mjs
# site tests and responsive checks start a browser; do not run them in automation
# environments that forbid test browsers.
```

## Deploy

- Static site: Cloudflare Pages project `neox-site` (custom domains `neox.loc.cc`,
  `www.neox.loc.cc`, production branch `main`), direct upload. Deploy the site root
  (tracked files, excluding `.git`/`node_modules`/`tests/tmp`/`.wrangler`) with the
  Pages Direct Upload REST API (upload-token → check-missing → upload → upsert-hashes →
  create deployment with manifest, plus `_redirects` as a file part).
- Worker: Cloudflare Worker `neox-site-data` (`cloudflare/worker.js`), D1 binding
  `DB`, secret `ADMIN_TOKEN`, cron `17 1 * * *`. Deploy via Workers multipart upload
  with `keep_bindings: ["secret_text"]` so the secret binding is preserved.
- Git remote `neo-trixs/neox-site` on `main` should stay in sync with what is deployed;
  the site remains deployable without a GitHub push through the Pages API.
