# Plan de modernización — SDK-Bot

Fecha: 2026-12-13. Origen: auditoría de prácticas de desarrollo sobre el estado
F11 (ver `SESSION-STATE.md`). Una unidad revisable por sesión, con commit local
al cerrar cada unidad probada (política de `AGENTS.md`). Publicar/desplegar
sigue siendo una acción separada y explícita.

## Diagnóstico en una frase

El producto está maduro (F0–F11 cerradas, contratos, SQLite durable, bandeja
con control humano seguro), pero la **cadena de suministro y la CI reproducen
solo una parte** de lo que se valida en local: no hay build Docker ni E2E de
navegador ni tests STT en CI, no se mide cobertura, las dependencias de Python
del brain van sin fijar y no hay protección de ramas codificada.

Lo que ya es moderno y **no** se toca: contratos OpenAPI/JSON Schema con tipos
generados, ADR-001…010, SQLite como autoridad única del gateway, outbox/inbox
idempotentes, Release Please, puertas jscpd/knip/complejidad (U7), load test
de 1M mensajes y ensayos de restauración. Tampoco se introduce Redis/Kafka/
Postgres: se descartaron en ADR-002/005 para este alcance de réplica única.

## Unidades

### M1 — CI completa y cobertura baseline (cerrada 2026-12-13)

- Job `docker`: construye gateway, brain y STT; smoke de arranque de brain/STT
  (`/health`) y de artefactos del gateway (bundle del panel presente).
- Job `panel-e2e`: Playwright con Chromium empaquetado
  (`PLAYWRIGHT_CHANNEL=chromium`) en vez del Chrome del host.
- Job `stt`: tests nuevos de contrato HTTP del servidor STT sin descargar el
  modelo (health, audio vacío 400, oversize 413).
- Cobertura sin gate todavía: gateway con `node --test
  --experimental-test-coverage` (nativo, sin dependencias) y brain con
  `pytest-cov`. La primera corrida fija el baseline; el gate llega en M3.
- Aceptación: los tres jobs nuevos en verde en la primera ejecución de CI;
  baseline de cobertura registrado aquí.

### M2 — Cadena de suministro reproducible (cerrada 2026-12-13)

- Dependabot para npm (raíz, gateway, panel), pip (brain, stt), docker y
  GitHub Actions, con cadencia semanal y agrupación.
- Actions fijadas por SHA (`pinact` o manual) e imágenes base por digest.
- Brain: `pyproject.toml` + lock con `uv` (hashes) para Linux/Docker/CI;
  `requirements-termux.txt` se conserva como excepción documentada.
- Aceptación: `pip install` desde lock reproduce el entorno de CI; Dependabot
  abre PRs agrupadas que pasan CI.

### M3 — Calidad bloqueante progresiva y DX local (cerrada 2026-12-13)

- knip bloqueante tras quemar el baseline (0 archivos muertos; exports/tipos
  sin uso con umbral decreciente).
- Complejidad: `warn` → gate con presupuesto por fichero (empezar por el router
  de conversaciones, máx. 270).
- `.pre-commit-config.yaml` (framework único para Node+Python): ruff, eslint,
  typecheck rápido, `git diff --check`; `.editorconfig` y Prettier para los
  ficheros que aún no cubre ESLint.
- Aceptación: un commit malo se caza en local antes del push; CI no repite
  trabajo ya hecho en pre-commit (solo verificación).

### M4 — Deuda estructural restante (cerrada 2026-12-13, con diferidos explícitos)

- U4b: separar `routeApi` y la máquina de pairing/QR de `internalBus.js`
  (1057 LOC; ver `AUDIT-CODIGO-V1.md` §3 y `SESSION-STATE.md`).
- Migración TypeScript incremental del gateway: `checkJs: true` por dominio,
  empezando por `services/conversations/`; el servidor JS del panel después.
- Retirar el panel legacy (`/`) cuando `/inbox` sea la ruta por defecto y la
  paridad F7.6 esté aceptada; retirar los JSON restantes cuando su corte a
  SQLite tenga evidencia equivalente a F5.
- Aceptación: sin cambio observable de contratos; misma suite verde por unidad.

### M5 — Operación y gobernanza (cerrada 2026-12-13)

- Publicación de imágenes en GHCR ligada al merge del PR de Release Please,
  con SBOM adjunto y escaneo de vulnerabilidades en CI (Trivy).
- Endpoint de métricas exportable desde el `statusServer` (formato Prometheus)
  y webhook de alerta de backup **configurado** en el despliegue real.
- `CODEOWNERS`, `SECURITY.md` y protección de la rama `main` con checks
  obligatorios codificados/documentados.
- Validación de plataformas con checklist repetible: Windows y Termux con
  evidencia fechada por release, no solo en Linux.
- Aceptación: una release publica imagen+SBOM sin pasos manuales; `main` no
  admite merges con CI roja.

## Orden y límites

M1 → M2 → M3 → M4 → M5. Cada unidad actualiza este plan, el estado de sesión y
el backlog si aparece un defecto. Ninguna unidad cambia comportamiento
observable salvo M5 (publicación), que es aditiva.

## Registro

- **Undici 8 y gateway solo Node 26 (2026-12-14)**: cerrado el desbloqueo que
  quedó pendiente tras la migración de runtimes. El gateway sube a
  `undici 8.14.1` (pin exacto) y declara `engines.node >=26`; Dependabot
  pierde el `ignore: undici >=8` de #61. A cambio, el soporte de Node 22/24
  del gateway se suelta: la matriz del job gateway queda solo en `26` (la
  cobertura baseline se reubica a esa pata), los `setup-node` de brain y
  panel-e2e suben a 26, y la protección de `main` pasa a 10 contextos
  requeridos vía API. Contratos mantiene su matriz 22.13/24/26 (no usa
  undici; su mínimo sigue siendo el suelo de `node:sqlite`). Mínimos
  documentados alineados: README raíz, AGENTS (spike como prueba de suelo y
  descripción real de matrices) y Termux (`setup-termux.sh` exige >=26 y su
  README avisa de que `nodejs-lts` debe resolver 26+; la validación en
  dispositivo sigue pendiente). Verificación local bajo Node 26.13:
  `npm run spike:sqlite` OK y check del gateway 689/689 con undici 8,
  incluido BUG-037 (descarga real de Baileys con dispatcher externo, que en
  Node 22/24 era el fallo de la PR #51). YAML/prettier/sintaxis validados.
- **Migración de runtimes Node 26/Python 3.13 (2026-12-14, pasos A+B)**:
  fuera del plan M1–M5, a petición del operador tras su
  cierre. **Paso A** (PR #69): matrices de CI con Node 26 (contracts/gateway)
  y Python 3.13 (brain/stt, nuevas matrices); la protección de `main` pasa a
  12 contextos requeridos (actualizada vía API antes del merge). **Paso B**:
  bases Docker a `node:26-bookworm-slim` (v26.15.0, 3 etapas) y
  `python:3.13-slim` (3.13.18) con digest; en brain/stt se desinstala
  pip/setuptools tras instalar dependencias (el runtime no los usa), lo que
  elimina el inventario vendored viejo del pip de la base 3.13
  (msgpack/urllib3/setuptools) y deja el gate Trivy en exit 0 en las tres
  imágenes sin tocar `.trivyignore` para ellas (la lista M5 queda revisada
  para el digest de Node 26). Preflight: check del gateway bajo Node 26.13 en
  local 689/689 y pip con hashes limpio en 3.13 para brain y STT. En la
  validación apareció un bug **preexistente** y ajeno a la migración
  (transcripciones STT rotas desde el bump #59: faster-whisper 1.2.1 pasa
  `metadata_errors` a `av.open` y av 19.1.0 no lo acepta; registrado como
  BUG-103, fix en su propia unidad). Pendiente tras el merge: rebuild y
  revisión en vivo del stack local ya con Node 26, y desbloquear undici ≥8
  en Dependabot (el `ignore` de #61 solo tenía sentido en Node 22/24).
- **Panel server `@ts-check` (2026-12-14)**: cerrado el diferido (a) de M4 por
  completo. Los cuatro ficheros del servidor del panel (`index.js`,
  `proxy.js`, `webApp.js`, `identity.js`) ya llevaban `// @ts-check`, pero el
  script `typecheck` del panel solo cubría `web/` — la directiva no mordía en
  ningún sitio. Nuevo `apps/panel/tsconfig.server.json` calcado del jsconfig
  del gateway (`checkJs: false` con opt-in por fichero, `strictNullChecks`,
  tipos de node) y el script `typecheck` corre ambos proyectos, así que
  `panel:check` del gateway (y con él el job de CI) lo hereda sin tocar
  workflows. Verificado con sonda: un error deliberado se detecta (y se
  revierte); sobre el código actual el chequeo pasa con 0 errores. Panel
  check y gateway check (689/689) en verde. Del diferido de M4 quedan (b)
  retirar el panel legacy tras la paridad F7.6 y (c) JSON→SQLite por fichero.
- **Worker `@ts-check` (2026-12-14)**: cerrado el diferido (a) de M4 en su
  mitad de gateway: `services/conversations/worker.js` (1835 líneas, dispatch
  central del archivo) pasa a chequeo con solo 13 errores iniciales en las
  categorías ya vistas en el slice de M4 — anotación `bigint | null` en
  `previousInBatch`, tipo del `metadata` de `legacyResumeRouting` con los
  opcionales `phoneNumber`/`lid`, casts `(/** @type {any} */ (error)).code`
  como en `attachments.js`, y un guard de arranque con alias const de
  `parentPort` para que el narrowing llegue al handler (sin cambio de
  comportamiento: un worker sin parent port ya fallaba en su primer
  `postMessage`). Check completo del gateway: 689/689. Queda diferido el
  `@ts-check` del servidor JS del panel, en su propia unidad.
- **M5 (2026-12-13)**: cerrada. **Métricas**: `GET /metrics` en el status
  server con formato Prometheus (solo numéricos y etiquetas de enum
  cerrado; `formatPrometheus` exportado y testeado). **Publicación**:
  `.github/workflows/release-images.yml` publica gateway/brain/stt en GHCR
  (tags `vX.Y.Z`, `X.Y.Z` y `latest`) con SBOM y provenance de BuildKit,
  disparado desde `release-please.yml` tras crear la release (los eventos
  con `GITHUB_TOKEN` no disparan workflows) y lanzable a mano con un tag;
  construye desde el ref del tag. **Gate Trivy** en CI (job Docker) y antes
  de publicar: CRITICAL+HIGH solo con fix disponible, `exit-code: '1'`;
  para llegar a verde se aplicó `apt upgrade` en las etapas runtime de las
  tres imágenes, se subieron `python-multipart` (0.0.34) y `fastapi`
  (0.168.0) en STT, y los 34 CVE de librerías empaquetadas en la imagen base
  de Node quedaron en `.trivyignore` con revisión atada al digest (verificado
  en local: las tres imágenes escanean exit 0). **Gobernanza**: `CODEOWNERS`
  (mantenedor único, sin review obligatoria), `SECURITY.md` (canal privado,
  solo `main` soportada) y protección de `main` aplicada vía API: los 8 jobs
  de CI como checks requeridos con strict, sin force-push ni borrado, y
  `enforce_admins: false` para no bloquear el flujo directo del mantenedor
  (los merges por PR —Release Please y Dependabot— sí quedan gated).
  **Plataformas**: `docs/VALIDACION-PLATAFORMAS.md` con checklist por
  release y registro con evidencia fechada (Termux/Windows quedan
  «pendiente» honestos hasta ejecutarlos; no se marcan por analogía).
  El webhook de alerta de backup ya existía (`deploy/backup`); configurarlo
  en el despliegue real requiere la URL que elija el operador — el runbook
  y el health-check ya avisan cuando falta, y no se inventa un destino.
- **M4 (2026-12-13)**: cerrada en su parte ejecutable; dos elementos quedan
  diferidos con condición explícita (abajo). Hecho: **U4b** —
  `internalBusPairing.js` (`createPairingBus`: máquina QR/pairing, rate-limit,
  reset/restart, notifyAdmin) e `internalBusRoutes.js` (`createLegacyRouter`
  con el antiguo `routeApi`, complejidad 72 con presupuesto);
  `internalBus.js` queda en ~200 líneas de transporte/wiring con la misma
  superficie pública. Y **`@ts-check` en todo `services/conversations/`**
  (25 módulos; solo faltaba en `worker.js`) con la lib del jsconfig a ES2024.
  Gate completo del gateway: 688/688, typecheck limpio, gates de raíz en
  verde. **Diferido con condición**: (a) `@ts-check` en `worker.js` (1835
  líneas; unidad propia con el dispatch como frontera) y en el servidor JS
  del panel; (b) retirar el panel legacy (`/`) — la condición del plan era
  que `/inbox` fuera default y la paridad F7.6 estuviera aceptada, y el
  inventario F7.6 aún lista funciones solo-legacy (métricas de diagnóstico,
  búsqueda por teléfono/LID, contactos sin conversación), así que retirarlo
  ahora perdería funciones; (c) migrar los JSON restantes
  (contactos/settings/campañas) a SQLite: exige un corte con la evidencia de
  F5 para cada fichero, no un refactor de sesión. Los tres quedan como
  trabajo futuro con su condición, no como olvido.
- **M3 (2026-12-13)**: cerrada. Gates bloqueantes con presupuesto: knip
  (`scripts/check-knip-baseline.js` + `knip-baseline.json`: 0 ficheros
  muertos, 68 exports, 42 tipos, deps/unresolved/duplicates a 0, 1 binario)
  y complejidad ciclomática del gateway
  (`scripts/check-complexity-baseline.js` + `complexity-baseline.json`:
  umbral 40, 13 ficheros con presupuesto individual, máx. 270 en
  `sessionApiConversations.js`). Ambos scripts corren en el job `contracts`
  de CI y se probaron en negativo (bajar un tope => exit 1). Los topes solo
  bajan al refactorizar. DX local: `.pre-commit-config.yaml` (higiene de
  ficheros, ruff-check del brain v0.17.7 —sin ruff-format, que reformatearía
  29 ficheros—, eslint de gateway/panel sobre lo staged, typecheck del
  gateway, prettier `--check` en json/yaml), `.editorconfig` por zonas y
  `.prettierrc.json` + prettier en devDependencies raíz. Probado con
  `uvx pre-commit run` sobre ficheros reales (ruff/eslint/typecheck en
  verde; el fixer de espacios corrigió `brain/main.py` y
  `gateway/services/pipeline.js`) y en negativo (un JS con error de sintaxis
  y un Python con import sin uso son cazados). La CI mantiene lint/typecheck
  como verificación: el hook es comodidad local, no la puerta.
- **M2 (2026-12-13)**: cerrada. Dependabot semanal (npm raíz/gateway/panel, uv
  en brain, pip en stt, github-actions y docker; minor/patch agrupados) en
  `.github/dependabot.yml`. Actions fijadas por SHA (versiones en uso, con
  comentario de versión para que Dependabot las actualice) e imágenes base
  por digest (`python:3.12-slim@sha256:5b5fe80…`, `node:22-bookworm-slim@sha256:bb1bfa8…`).
  Brain: `pyproject.toml` + `uv.lock` como fuente; `requirements.txt` (36
  paquetes) y `requirements-dev.txt` (45) son exportaciones pip con hashes
  que Docker, el launcher y Windows siguen consumiendo sin cambios; CI
  comprueba `uv lock --check` y que las exportaciones están al día (uv fijado
  por versión). `requirements-termux.txt` intacto. Verificado: venv nuevo con
  `pip install -r requirements-dev.txt` (ruff limpio, 41 tests de muestra) y
  build Docker del brain con fastapi 0.168.0 (la del lock). **Nota de flujo**:
  un PR de Dependabot del ecosistema `uv` actualiza el lock pero no los
  txt exportados; hay que regenerarlos en la misma rama (comando en la
  cabecera de `dependabot.yml`) para que el job del brain pase.
  **Confirmado en GitHub**: la corrida #282 de la rama de release quedó
  8/8 success (incluidos el job del brain con `uv` y el Docker con digest).
  Lección de flujo: el dispatch manual de CI justo tras pushear lo cancela el
  dispatch de Release Please por el grupo `ci-dispatch` compartido; la
  verificación tras un push es la corrida de la rama de release, sin dispatch
  manual inmediato. Dependabot abrió varias PRs en su primera pasada, así
  que se añadió `open-pull-requests-limit` por ecosistema (3 en npm/uv;
  2 en pip, github-actions y docker).
- **M1 (2026-12-13)**: cerrada. Jobs `docker`, `panel-e2e` y `stt` añadidos a
  CI y verificados en local con los mismos comandos (build de las tres
  imágenes, smoke `/health` de brain/STT, un proyecto Playwright con Chromium
  empaquetado y los tests de STT sin modelo). Baseline de cobertura:
  gateway **87,00% líneas / 76,49% ramas / 83,81% funciones** sobre 688 tests
  (el agregado incluye los propios tests; el detalle por fichero sale en el
  paso de CI) y brain **86%** (4905 líneas, 155 tests). El paso de cobertura
  del gateway es no bloqueante (`continue-on-error`) hasta M3. **Confirmado
  en GitHub**: la corrida #278 falló solo en Panel E2E (el `webServer` de
  Playwright agotaba 120 s: Vite enlazaba a `localhost`/IPv6 y Playwright
  sondeaba `127.0.0.1`), el fix `008b8d7` fijó `--host 127.0.0.1`, y la
  corrida #279 quedó **8/8 success**. Durante esa confirmación se detectaron
  además dos dispatch de CI en paralelo para el mismo commit (#279 manual en
  `main` y #280 de Release Please en su rama, con grupos de concurrencia por
  ref distintos); `2d57dbe` comparte un único grupo para todo
  `workflow_dispatch` conservando el grupo por PR. Durante la
  medición se corrigieron dos fragilidades de tests (lectura SSE sin deadline
  efectivo y ventanas QR de 60 ms) que colgaban la corrida con instrumentación:
  ver BUG-102 en el backlog.
