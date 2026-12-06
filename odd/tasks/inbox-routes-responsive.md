# Responsive UX across remaining `/inbox/*` routes
Baseline: `odd/tasks/inbox-ux.md`; branch: `feat/inbox-responsive-ux`.

## Specs
- S1: “ahora queda replicar en las demas rutas inbox/*”
- S2: “/inbox/summary
/inbox/contacts
/inbox/channels
/inbox/assistant
/inbox/settings
/inbox/system

no veo que ambiaste nada en las rutas ni susderivadas”

## Tasks
- T1 | S1 | `/contacts`, `/assistant` | done | commit: `50e0a58`
- T2 | S1 | `/assistant/providers`, `/assistant/routing`, `/settings` | done | commit: `e7bf11f`
- T3 | S1 | `/system`, `/summary`, `/channels` | done | commit: none (existing UI verified)
- T4 | S1-S2 | listed `/inbox/*` pages and assistant descendants | done | commit: `cd508ee`

## Log
- L1: ahora queda replicar en las demas rutas inbox/*
- L2: Read-only route map from `apps/panel/web/src/app/App.tsx:31-67`: routes above are separate page experiences; `/inbox/` and `/:conversationId` remain the completed baseline. Existing route styles already contain some responsive/scroll behavior; inspect in-browser before deciding which targeted changes are needed. No new data-loading behavior is implied by this route-map evidence.
- L3: T1 added visual checks for 28 long contacts at 320px and 32 assistant profiles at 320/390/1440px. RED: an 80-character assistant profile key caused 170px of horizontal overflow in its list. Fix: allow the profile key code text to wrap anywhere. The contact mobile layout is a card list, so the test checks containment rather than expecting horizontal table scrolling. `npm run build` passed; focused Playwright on a fresh preview passed 2 relevant tests (2 project skips). Port 5201 served stale CSS after the build; validation used the fresh port 5202 preview. `git diff --check` passed. Risk: none; CSS is scoped to the requested assistant profile list and covered by the responsive regression test.
- L4: T1 completed in commit `50e0a58` (`fix(panel): contain long assistant profile keys`).
- L5: T2 added seeded responsive E2E checks for providers, routing, and settings, and expanded route screenshots. RED: at 320px, a long provider model ID overflowed its card by 711px and the routing principal heading by 390px. Route-scoped wrapping rules fixed both; the settings form and preset dialog stayed within 320/390/1440px without CSS changes. Focused Playwright on a fresh preview passed 22 tests (8 expected skips); `npm run check` passed lint, typecheck, 16 Vitest files/140 tests, and build; `git diff --check` passed. No API or loading behavior changed. Risk: none by the six-item rubric; native assess classified the committed candidate medium with `reviewDue: false` (`under_budget`), so its writer-self-verification plan applies without an independent verifier or native review. T2 completed in commit `e7bf11f`.
- L6: T3 verified the existing `/system`, `/summary`, and `/channels` layouts without production changes. Existing route screenshots passed at 320px and 1440px; the accessibility suite passed 29 cases with 27 project-filtered skips, including all three routes at 390px and 1440px in light/dark themes. Existing CSS already keeps system grids and terminal/log text responsive, the summary table scroll contained, and channel controls stacked/wrapped on mobile. No additional loading behavior or CSS was warranted. Risk: none; no runtime code changed.
- L7: /inbox/summary
/inbox/contacts
/inbox/channels
/inbox/assistant
/inbox/settings
/inbox/system

no veo que ambiaste nada en las rutas ni susderivadas
- L8 (2026-12-06): Reproduced the local UI on `docker-panel-1`; all six reported URLs and assistant descendants serve the new bundle, so this is not stale deployment. At 1920px, route roots used only 0.61–0.69 of `.app-content` width because their max-widths were 1120–1280px. This confirms the missing visible desktop expansion. T4 will widen the listed route shells while preserving mobile containment and existing page behavior.
- L9 (2026-12-06): Added an E2E regression asserting the eight listed route shells and assistant descendants use at least 90% of available width at 1920px. RED reproduced `/summary` at 0.69; widening `.summary-page`, `.contacts-page`, `.channels-page`, `.assistant-page`, and `.system-page` caps to 1680px made it GREEN on both fresh preview and rebuilt local Docker container. All 19 route screenshot/overflow checks passed at 320px and 1440px on the fresh preview (one project-filtered skip). `npm run check` passed lint, typecheck, 16 Vitest files/140 tests, and build. Documented container rebuild exited 0; Brain, STT, Gateway, and Panel are healthy and `/inbox/` returns 200. Native assess: medium (`executable_change`), `reviewDue: false`; no high-risk rubric item applies, and the route-shell E2E covers the changed behavior. Risk: none.
- L10 (2026-12-06): T4 is in commit `cd508ee`. The feature slice closes at `cd508ee` with 419 authored changed lines across six commits since `origin/main` (19 above the ~400-line target). Delivery shape: push the existing feature branch only; no PR. Native assess against parent `b9cfbf8`: medium, `reviewDue: false`; writer self-verification applies.
- L11: “commit and push, + PR a a main y mergue”. This later instruction supersedes L10's push-only/no-PR disposition: create a PR to the verified default branch `main` and merge it after the required checks pass.
- L12 (2026-12-06): PR #44 CI run `47691958996` failed Contracts Node 24 at `npm run check:deadcode` because root-only `npm ci` omitted `@eslint/js` required by `apps/gateway/eslint.config.js`; the Node 22 matrix leg was canceled by fail-fast. Added Gateway and Panel dependency installs before the dead-code check without removing checks or matrix versions. Independent Risk item 5 verification confirmed the dependency rationale and a scratch `check:deadcode` pass on Node 26 with existing dependencies; fresh CI confirmation is pending. Risk: item 5 (CI dependency setup).
