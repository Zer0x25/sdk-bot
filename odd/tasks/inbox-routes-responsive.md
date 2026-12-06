# Responsive UX across remaining `/inbox/*` routes
Baseline: `odd/tasks/inbox-ux.md`; branch: `feat/inbox-responsive-ux`.

## Specs
- S1: “ahora queda replicar en las demas rutas inbox/*”

## Tasks
- T1 | S1 | `/contacts`, `/assistant` | in_progress | commit: TBD
- T2 | S1 | `/assistant/providers`, `/assistant/routing`, `/settings` | pending | commit: TBD
- T3 | S1 | `/system`, `/summary`, `/channels` | pending | commit: TBD

## Log
- L1: ahora queda replicar en las demas rutas inbox/*
- L2: Read-only route map from `apps/panel/web/src/app/App.tsx:31-67`: routes above are separate page experiences; `/inbox/` and `/:conversationId` remain the completed baseline. Existing route styles already contain some responsive/scroll behavior; inspect in-browser before deciding which targeted changes are needed. No new data-loading behavior is implied by this route-map evidence.
- L3: T1 added visual checks for 28 long contacts at 320px and 32 assistant profiles at 320/390/1440px. RED: an 80-character assistant profile key caused 170px of horizontal overflow in its list. Fix: allow the profile key code text to wrap anywhere. The contact mobile layout is a card list, so the test checks containment rather than expecting horizontal table scrolling. `npm run build` passed; focused Playwright on a fresh preview passed 2 relevant tests (2 project skips). Port 5201 served stale CSS after the build; validation used the fresh port 5202 preview. `git diff --check` passed. Risk: none; CSS is scoped to the requested assistant profile list and covered by the responsive regression test.
