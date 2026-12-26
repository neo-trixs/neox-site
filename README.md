# neox · GateProof — site

Static site for **neox** / **GateProof** (v0.35.0): a recomputable delivery-gates
audit, sold in three fixed-scope tiers. No framework, no build step for the landing
page: plain HTML, inline critical CSS, and a small inline script at the end of each page (no extra request).

| Path | Content |
|------|---------|
| `index.html` | English homepage (default) — offer, recomputable reads, pricing, limits, contact |
| `zh/index.html` | Chinese homepage (`hreflang="zh-CN"`) |
| `evidence/index.html` | English evidence page rendered from `data/experiments/*.json` |
| `zh/evidence/index.html` | Chinese evidence page |
| inline `<script id="site-js">` in `index.html` / `zh/index.html` | Language-aware UI: plan selection, attribution, visit counters, feedback widget, form submit. Kept identical in both pages. |
| `cloudflare/` | Cloudflare Worker API (`/api/visit`, `/api/event`, `/api/message`, `/api/feedback`, `/api/stats`, `/health`) + D1 schema |
| `llms.txt`, `sitemap.xml`, `robots.txt` | Crawler surfaces |
| `starmap.html` | Capability star map (archived interactive visualisation) |

## Facts shown on the page

All public numbers have one source of truth in the Neo repository and a command
that reproduces them:

```sh
make -s gates-fast                          # 231 roster: 194 judged, 0 red, 4 env-blocked, 33 skips (~3.2s)
grep -c '\.route("/api' crates/neo-neox-cli/src/serve_opencode.rs   # 47
python3 tools/build_evidence.py --check     # evidence page must match raw JSON byte for byte
```

## Develop and verify

```sh
npm test                         # responsive + interaction + worker + site tests
node tools/check_responsive.mjs  # 390 / 768 / 1280 checks and screenshots
python3 tools/build_evidence.py  # rebuild evidence/index.html from data/experiments/
```

## Deploy

Push to `main` on `neo-trixs/neox-site`, then deploy the site root to Cloudflare Pages
(`neox-site`) and the `cloudflare/` service (`neox-api`) with Wrangler.
