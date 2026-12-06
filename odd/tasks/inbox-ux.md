# Inbox UX improvements

This feature improves the existing conversations inbox without changing its data/API contracts.
The original request and implementation evidence are preserved below for resumable work.

## Specs

- S1: “actulemtnee se ve pequeña en pantalala de PC , deberia poder crecetr mas”
- S2: “hay bug visuales de desborde., saltos de linea, paginas muy largas”
- S3: “listas sin contencion dentro de una ventana de visualizacion ojala de scroll infinito con carga smart”
- S4: “tambine seguir mejorando la visual en pantallas mobiles”

## Tasks

- T1 — Improve the existing inbox layout and list/thread presentation against S1–S4; keep changes within inbox behavior and preserve existing API cursor/loading semantics. Route: gentle-ai-worker. Commit: `f425814`.

## Log

- L1: ayudame a mejorar la UI/UX de la inbox/ , actulemtnee se ve pequeña en pantalala de PC , deberia poder crecetr mas, y hay bug visuales de desborde., saltos de linea, paginas muy largas, listas sin contencion dentro de una ventana de visualizacion ojala de scroll infinito con carga smart, tambine seguir mejorando la visual en pantallas mobiles,
- L2: Existing implementation evidence: F4.4 already constrains inbox list/history to their own scroll areas and uses IntersectionObserver cursor pagination; this work is a visual/responsive refinement and must not regress those behaviors. See docs/F4.4-LISTAS-INFINITAS.md and the bounded inbox map in this session.
- L3 (2026-12-06): Visual regression coverage reproduced the list staying 336px wide at 1280px. Inbox CSS now scales the conversation column from 336px up to 440px, wraps the channel filter when the filter row is tight, and contains long thread headings. The Playwright fixture checks 1280/1440/1920 desktop and 320/390 mobile sizes, long messages, list/history viewport scrolling and filter visibility. The focused browser test passes; `cd apps/panel && npm run check` passes (16 files, 140 tests, lint, typecheck and build). Full Playwright suite was still running at this point.
- L4 (2026-12-06): The first full E2E run had 109 passes and four U3 performance-test timeouts because its fixture had `automationMode: human` with `ownerId: null`, leaving the composer disabled; it also hard-coded port 5201 instead of the isolated `PANEL_BASE_URL`. The test now follows that URL, explicitly asserts the composer is enabled, and assigns the mock conversation to actor `a1`. The RED was reproduced at the enabled-state assertion; isolated U3 passed with LCP 316ms, CLS 0, and no INP entry in headless (lower-bound only). The full rerun passed: 113 passed, 111 skipped, 1m19s. Across the four desktop U3 variants, LCP was 664/376/844/628ms, CLS 0; headless produced no INP entry (lower-bound only). `cd apps/panel && npm run check` passes lint, typecheck, 140/140 tests, and build. `git diff --check` passes.
- L5 (2026-12-06): T1 implementation, regression tests, and project/task evidence are committed locally as `f425814` (`feat(panel): improve responsive inbox layout`) on `feat/inbox-responsive-ux`; no push.
- L6 (2026-12-06): Native ASSESS of committed candidate `f425814` against parent `7fb125ebcb30b01d0b8821f837647ad465d34835` returned medium risk (`executable_change`, `global.css`) and `reviewDue: false` (`under_budget`). The plan retained writer self-verification and required no independent verifier or native review capture.
