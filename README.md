<p align="center">
  <img src="logo-animated.svg" alt="neox智能体" width="560">
</p>

<p align="center">
  <em>The cognitive OS that draws its own capability map</em><br>
  <code>neo-trixs.github.io</code> — the neox智能体 homepage
</p>

---

## What this is

The static site for **neox智能体** — an open-source, self-evolving cognitive operating
system in Rust (v0.34.0). The homepage is a live capability star map, not a marketing shell:
every planet is a capability module from `.neo/capability_registry.json`, the same registry the
topology gate reconciles against real code paths.

| Path | Content |
|------|---------|
| `index.html` | Capability star map: consciousness core, 8 code galaxies, 4 dimension nebulae, SEAL ring |
| `llms.txt` | Machine-readable summary for AI crawlers and answer engines |
| `robots.txt` / `sitemap.xml` | Crawl policy (AI agents explicitly allowed) and 21-page sitemap |
| `/guide/*` | Documentation built from the NeoTrix repo (getting started, CLI, desktop, rules) |
| `/api/*` | API, events and MCP ecosystem docs |
| `galaxy-3d-v1.html`, `product-landing-index.html` | Earlier visualisations, kept as reference |

## ## The star map is generated, not drawn by hand

```sh
# build the capability network from the registry
python3 tools/build_galaxy.py /path/to/NeoTrix galaxy.js
# → paste the one-line `const GALAXY = …` into index.html
```

`tools/build_galaxy.py` scans the capability modules and derives the nodes, their
capability tags and their dependency edges. The capability overview cards below the map
compute their counts from `GALAXY` at runtime, so the page cannot drift from its data.

## Local development

The guide and API pages are generated from `docs/` in the
[NeoTrix repository](https://github.com/neo-trixs/NeoTrix) with VitePress and committed here;
the homepage in this repo is plain HTML plus three.js and needs no build.

```sh
python3 -m http.server 8000      # preview the homepage and built docs
npm test                          # static gates + galaxy module tests
npm run bench                     # render-loop budget benchmark
```

`npm test` gates duplicate ids, tag balance, required anchors, a module syntax check, i18n
switching, search, wheel zoom and the reduced-motion configuration.

## Design and accessibility

The page follows Apple's Human Interface Guidelines where they apply to the web: an 11 px type
floor for functional labels, ≥ 4.5:1 contrast for body text (measured, not assumed), 44 px hit
targets, visible keyboard focus, a skip link, `prefers-reduced-motion`, `prefers-contrast` and
`prefers-reduced-transparency` fallbacks, and glass only on the floating functional layer — never
behind body text.
