# CG Compare — S V T V P & Associates LLP

Capital gains computation comparing the **old (pre-23.07.2024, indexation)** and **new (post-23.07.2024)** provisions, by residential status, with a one-page client PDF summary and a detailed computation.

Static web app — no server, no build step. Hosted on Netlify from this repository (every push to `main` publishes).

## Files
| File | Purpose |
|---|---|
| `index.html` | Page layout and styles (firm navy / gold design) |
| `engine.js` | Calculation engine and PDF layouts (shared with the Claude version and desktop app) |
| `renderer.js` | Screen logic: inputs, results, downloads, email, history |
| `web-api.js` | Browser storage (IndexedDB) for history and saved PDFs; backup export/import |
| `jspdf.umd.min.js` | jsPDF 2.5.1 (PDF generation, bundled locally) |
| `fonts/` | Inter and Playfair Display (bundled; no external requests) |
| `netlify.toml` | Netlify publish settings and security headers |

## Scope
Individuals and HUFs; transfers dated 01-04-2023 to 31-03-2027; land/building, listed equity / equity MF, unlisted shares, debt / specified MF, listed bonds and other listed securities, other assets. Section references follow the date of transfer (Income-tax Act, 1961 up to 31-03-2026; Income-tax Act, 2025 from 01-04-2026). CII 2026-27 = 384.

Not computed: marginal relief on surcharge, interest u/s 234B/234C, foreign-currency computation for non-residents (flagged in the notes on each computation).

## Data
All computations and PDFs stay in the user's browser (IndexedDB). Nothing is sent to any server. Use **Export backup** / **Import backup** to keep a copy or move to another computer.

## Updating the law
Rates, thresholds, CII and section numbers are in `engine.js` (`CII`, `SEC`, `slabCfg`). Bump `VERSION` in `engine.js` on every change — it prints on each PDF.
