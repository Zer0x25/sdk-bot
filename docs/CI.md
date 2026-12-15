# GitHub Actions: flujo, auditoría 2026-12-14 y merge queue

Estado del pipeline del repo (público, cuenta personal `Zer0x25`) y registro de
la auditoría del 2026-12-14 con métricas, decisiones y cómo remediar. Cifras
medidas sobre los runs de ese día; no son eternas: ver «Cómo remediar».

## Flujo actual

| Workflow | Disparo | Qué hace |
|---|---|---|
| `CI` (`ci.yml`) | PR a `main` (+ `workflow_dispatch` manual) | `changes` (filtro por paths) + Contracts (Node 26, sin matriz), Gateway (26), Brain ×2 y STT ×2 (Python 3.12/3.13), Panel E2E, Docker (build+Trivy+smoke) y agregador `CI gate` |
| `Nightly (main)` (`nightly.yml`) | `schedule` 03:23 UTC + dispatch | Suites planas de `main` como señal de salud + baselines de cobertura con artefacto (sin gate) |
| `CodeQL` (`codeql.yml`) | push a `main`, PRs, `schedule` semanal, dispatch | Escaneo security-and-quality (JS/TS y Python); checks informativos, no requeridos |
| `Release Please` | push a `main` + dispatch | PR de release desde commits convencionales; al crear release, despacha imágenes |
| `Release images (GHCR)` | dispatch con tag | Construye brain/gateway/stt, gate Trivy, publica con SBOM/provenance |

Protección de `main` (snapshot 2026-12-14, protección clásica; sin rulesets):
el contexto **`CI gate`** como único check requerido (agregador del workflow:
pasa si ningún job falló/canceló; los saltados por el filtro de paths cuentan
como OK), `strict: true` (la PR debe estar al día con `main` antes de
mergear), sin revisión obligatoria (mantenedor único: el autor no puede
aprobar su PR) y `enforce_admins: false`. El flujo «sin bypass» (PR → gate en
verde → merge) es convención de trabajo sobre esa protección: técnicamente un
admin podría saltarla; es decisión consciente. Antes de este agregador se
exigían los 10 contextos de job individualmente, lo que impedía saltar jobs
en PRs solo-docs.

El filtro (`changes`, dorny/paths-filter) decide por paths qué jobs corren:
`contracts` con paquetes/apps raíz, `gateway` con gateway+panel+contratos+
`deploy/linux`, `brain`/`stt` solo con su app, `panel-e2e` con panel+
contratos, `docker` con `apps/**`+contratos+`deploy/docker`+`brain/**`.
Conservador a propósito: cualquier cambio en `.github/workflows/**` fuerza
todos los jobs, y `workflow_dispatch` también. Una PR solo-docs corre solo
`changes` + `CI gate`. La migración de la protección (10 contextos → solo
`CI gate`, mismo `strict`) se aplicó por API tras mergear el workflow y se
verificó con esta misma PR solo-docs, en la que únicamente deben correr
`changes` y `CI gate` (CodeQL corre por su propio workflow, sin paths).

Todas las actions van pineadas por SHA con comentario de versión y Dependabot
(`github-actions`, semanal) las mantiene al día. Sin `pull_request_target`.

## Funciones de seguridad y calidad activadas (2026-12-14)

Activadas por API sobre el repo público (Free; verificadas con GET posterior):

- **Secret scanning** + **push protection**: alertas en la pestaña Security y
  bloqueo de pushes con secretos conocidos. Este repo guarda secretos fuera
  de git (`brain/.env`, sesiones); la protección cubre un despiste futuro.
- **Dependabot alerts** (alertas de vulnerabilidad) y **security updates**
  (PRs automáticas de seguridad): además de los bumps semanales ya
  configurados en `.github/dependabot.yml`.
- **Private vulnerability reporting**: canal privado para reportar
  vulnerabilidades (botón en Advisories; los reportes llegan como advisories
  en borrador solo visibles para mantenedores). Tiene endpoint dedicado
  `GET/PUT /repos/{owner}/{repo}/private-vulnerability-reporting` y **no**
  forma parte de `security_and_analysis` (un PATCH ahí no tiene efecto;
  verificado). Quedó fuera del inventario inicial de esta auditoría y se
  añadió al detectarlo después (`enabled: false → true`).
- **Dependency graph**: automático en repos públicos (visible en
  Insights → Dependency graph); no aparece en `security_and_analysis`.
- **CodeQL** (`codeql.yml`, advanced setup): suite `security-and-quality`
  para `javascript-typescript` y `python` en PRs, push a `main` y barrido
  semanal. El alta por API `code-scanning/default-setup` devolvió 404 en
  este repo (verificado dos veces; el GET sí responde `not-configured`), así
  que se eligió la vía versionada, revisable por PR. Sus checks no son
  requeridos: alertan, no bloquean (la puerta sigue siendo la CI de arriba).
- **Permisos por defecto de Actions en `read`**: todos los workflows declaran
  su bloque `permissions:`. La casilla «Allow GitHub Actions to create and
  approve pull requests» permanece **activada a propósito**: Release Please la
  necesita para crear la PR de release. Desactivarla el 2026-12-14 (junto al
  cambio a `read`) rompió tres runs seguidos en push a `main`
  (`GitHub Actions is not permitted to create or approve pull requests`);
  restaurada y verificada con la release 0.14.0 el mismo día.
- **`delete_branch_on_merge`**: las ramas de PR se borran al mergear (antes
  se limpiaban a mano en cada cierre).
- **Wiki y Discussions**: habilitadas (`has_wiki`, `has_discussions`). La
  documentación canónica sigue en `docs/` del repo (versionada y revisada);
  la wiki es solo índice público enlazado, no copia. No se puede inicializar
  por `git push` (`Repository not found` hasta crear la primera página desde
  la web); quedó sembrada así, con una página `Home` de enlaces a `docs/CI.md`,
  `SESSION-STATE.md`, `ROADMAP.md` y el README.

No disponibles en el Free de este repo (quedaron `disabled` tras pedirlas o
fuera de alcance): patrones no-provider y validity checks de secret
scanning, GitHub Advanced Security, la merge queue (ver estudio abajo) y
Copilot (pago). GitHub Pages está disponible en repos públicos pero no se
activó: no hay propósito de publicación y gran parte de `docs/` es registro
interno de ingeniería. Los Projects nuevos son a nivel de usuario/organización:
no hay nada que activar por repo.

## Triaje de alertas de CodeQL (2026-12-14)

Primer barrido completo sobre `main`: **98 alertas abiertas** (19 error, 55
warning, 24 note; ~63 JS + 35 Python). Clasificación tras inspeccionar el
código de cada grupo de seguridad; el detalle de la ejecución queda en
`SESSION-STATE.md`.

**Corregido en código** (esta unidad):

- `js/incomplete-html-attribute-sanitization` ×11: `esc()` del panel legacy
  no escapaba comillas y se interpola en atributos (`data-key="..."`); ahora
  escapa `"` y `'`.
- `py/empty-except` ×8: limpiezas con `except …: pass` convertidas a
  `contextlib.suppress` con la misma excepción acotada (sin cambio de
  semántica).
- `py/unused-import` ×6: `pytest` y `_message` retirados en tests; los cuatro
  de `main.py` son re-exports deliberados para `test_instance_lock.py`,
  declarados ahora en `__all__` (ruff ya no necesita los `noqa`).
- `js/useless-assignment-to-local` ×5 (uno en `conversation-load.js`
  conservando el `await archive.ready`), `js/trivial-conditional` ×1
  (redundancia tras guarda en `internalBusPairing`), y
  `js/superfluous-trailing-arguments` ×1.

**Descartado por API con motivo documentado** (tras el merge y el re-análisis
de `main`, que cierra solo lo corregido):

- `false_positive`: `js/file-access-to-http` ×20 (uploads previstos al brain
  interno con endpoint fijo), `js/user-controlled-bypass` ×10 (el actor viene
  verificado de la frontera firmada), `py/path-injection` ×5 (regex
  `[a-z0-9_\-]+` antes de cada sink), `py/unused-global-variable` ×3 (las
  variables sí se leen), `js/request-forgery` ×1 (origen interno fijo + guarda
  de origen), `py/bind-socket-all-network-interfaces` ×1 (sonda de puerto;
  el host real por defecto es `127.0.0.1`), `py/weak-sensitive-data-hashing`
  ×1 (sha256 con sal aleatoria por proceso, clave de cache solo en memoria) y
  `js/weak-cryptographic-algorithm` ×1 (sha1 exigido por la spec UUIDv5).
- `wont_fix`: `js/file-system-race` ×8 (TOCTOU sobre directorios de estado
  locales en proceso único), `js/stack-trace-exposure` ×2 +
  `py/stack-trace-exposure` ×2 (mensajes de error, sin trazas, solo a clientes
  autenticados de la frontera interna) y `js/trivial-conditional` ×3 del
  panel legacy (guardas defensivas en código en retirada; no se toca lógica
  legacy a ciegas).
- `used_in_tests`: `py/import-and-import-from` ×5, `py/mixed-returns` ×2,
  `py/overly-permissive-file` ×2.

Ejecutado y verificado el 2026-12-14: el re-análisis en `main` tras el merge
cerró exactamente las 32 alertas corregidas (98 → 66; CodeQL también acepta
el `__all__` de `main.py`), y las 66 restantes se descartaron por API con el
motivo de su grupo. Estado final: **0 abiertas**, 32 `fixed`, 66 `dismissed`
con comentario justificativo visible en la pestaña Security.

## Línea base medida (2026-12-14)

Últimos 100 runs de CI: 71 success / 24 failure / 4 cancelled / 1
`action_required`. La mayoría de fallos son históricos (matriz antigua de
Gateway en Node 22, grupos de Dependabot que rompían a propósito) o de
dependencias que fallan de verdad. En los últimos 40: 33 success / 5 failure /
1 cancelled / 1 `action_required`. Duración de pared: mediana ~3,7 min, p90
~9,4 min; ~16 job-min por PR (repo público: sin coste de minutos; el coste es
latencia de merge).

Tiempos por paso (run 49354015029) y medias de job (6 runs):

- **Gateway** (media 4,2 min): `npm test` 100 s; el paso de cobertura
  `continue-on-error` añadía **143 s** duplicando la suite instrumentada, sin
  gate ni artefacto (solo logs).
- **Brain 3.12** (media 3,0 min) vs **3.13** (1,3 min): con `--cov`, pytest
  tardaba 173 s en 3.12 y 58 s en 3.13 en el mismo run, separación sistemática
  en las 6 muestras. Causa no aislada; la cobertura salió de las PRs igual.
- **Panel E2E**: los tests siempre ~75 s; `playwright install --with-deps`
  tardaba 28 s en runs normales y **444 s / 784 s** en dos outliers. El log
  del run lento muestra la causa en `apt`: descargas de 1 a 98 s por `.deb`
  desde el mirror de Ubuntu (uno de 3,7 MB tardó 98 s). Cachear navegadores
  no lo arregla (las deps del SO no son cacheables; la propia doc de
  Playwright lo desaconseja en Linux).
- **Docker** (2,5 min): builds 33+21+30 s y tres escaneos Trivy ~12 s en
  secuencial, sin cache buildx.
- **Contracts/STT**: ~0,4 min por pata; baratos.

Dos runs de la rama de Release Please (49349292258 y 49242810739) terminaron
en «failure» a los ~10 min **sin ningún job**, y otro quedó `action_required`
(49195010762). El `ci.yml` en esos SHA es idéntico al actual (válido), así que
no fue un YAML roto: encaja con la aprobación del primer run en PRs creadas
por el bot con `GITHUB_TOKEN`. Mitigación vigente: aprobar el run por API.
Alternativa no adoptada: secret `RELEASE_PLEASE_TOKEN` (PAT de usuario;
eliminaría la aprobación a cambio de rotar un secreto; el workflow ya lo
soporta vía `secrets.RELEASE_PLEASE_TOKEN || github.token` y hoy el repo no
tiene ningún secret configurado).

## Cambios de esta auditoría (lote P1)

1. **`permissions: contents: read` en `ci.yml`.** El default del repo para
   `GITHUB_TOKEN` es `write` (verificado por API); ningún paso de CI escribe.
2. **`timeout-minutes`** en `contracts` (10) y `brain` (15), que no tenían
   (default de GitHub: 360 min ante un cuelgue).
3. **Cobertura fuera de las PRs.** Gateway y Brain ya no corren `--cov` en CI
   de PR; las baselines viven en `nightly.yml` sobre `main`: suites planas
   como gate del nightly (señal de salud post-merge, que antes no existía) y
   corridas con cobertura `continue-on-error` con salida en el resumen del
   run y artefacto (30 días). Sin pérdida de gate: la cobertura nunca tuvo
   gate en las PRs. Impacto esperado: el suelo de la PR pasa a ser el job
   Docker (~2,5 min); p50 estimado ~3,9 → ~2,5 min (pendiente de medir tras
   el merge).
4. **E2E en contenedor oficial** `mcr.microsoft.com/playwright:v1.66.0-noble`
   (debe seguir a `@playwright/test` del panel, hoy 1.66.0): sin paso `apt`,
   elimina la varianza del mirror. Como artefacto en fallo: `test-results/`
   (trazas retenidas por config) y `playwright-report/`, 7 días.
5. **Dependabot ignora `python >= 3.14` en Docker** (sintaxis Bundler): sin
   wheels de `onnxruntime` para cp314/cp315, cualquier subida rompe el build
   del STT (era la PR #89). Reevaluar cuando existan wheels.

Verificaciones del lote: los cuatro YAML parsean; el dispatch de prueba del
nightly no puede lanzarse antes del merge (la API exige el workflow en la
rama por defecto), así que se verificó tras mergear con
`gh workflow run nightly.yml`. El propio CI de la PR validó el job E2E en
contenedor. Medido en las dos primeras PRs tras el cambio (runs 49371331557
y 49372295055): Gateway 1m38-1m46s (antes media 4,2 min), Brain 3.12
0m47-1m15s (antes 3,0 min: casi todo su sobrecoste era `--cov`), E2E en
contenedor 1m37-1m52s sin outliers de `apt`; el job crítico pasó a ser
Docker (~3 min, sin cambios en esta unidad). El nightly despachado en
`main` (runs 49372118419 y 49373039314 —este ya con `upload-artifact` v7 de
la PR #96—) terminó `success` con ambos artefactos de cobertura.

## Merge queue: estudio y veredicto

**No disponible para este repo.** Evidencia (2026-12-14): dos intentos de
`POST /repos/Zer0x25/sdk-bot/rulesets` con enforcement `disabled` y regla
`merge_queue` (payload completo: `ALLGREEN`, builds 5, grupo 1-5, método
MERGE, timeout 15) devolvieron `422 Invalid rule 'merge_queue': ` (detalle
vacío). Como control, una ruleset solo con `deletion` sí se creó (id
29512631, deshabilitada) y se borró: la API de rulesets funciona; lo
rechazado es específicamente `merge_queue`. Es coherente con la
documentación de GitHub: el merge queue está disponible en repos públicos
**de organizaciones** y privados Enterprise; este repo es público pero de
cuenta personal. Las sondas quedaron borradas (`GET rulesets` → `[]`).

Si el repo pasara a una organización, la migración sería:

1. Añadir a `ci.yml` el trigger `merge_group` (hoy no se añadió: sería
   configuración muerta sin elegibilidad) y ajustar el grupo de
   `concurrency` para que los runs de cola no se cancelen entre sí
   (`github.event.merge_group.head_sha` como clave).
2. Crear la ruleset de `main` con `merge_queue` + `required_status_checks`
   (los mismos 10 contextos; `strict: false`, lo sustituye la propia cola) y
   retirar la protección clásica para no soltar el `strict` manual.
3. Probar con una pareja de PRs pequeñas (p. ej. dos de Dependabot): la cola
   debe construir el grupo, reportar checks sobre `merge_group` y mergear
   sin `update-branch`.

Alternativa sin cambiar de dueño: mantener el tren actual. Su coste por
merge secuencial es un ciclo CI extra (~4 min de latencia; minutos gratis en
repo público), asumible en solitario. No se justifica transferir la
propiedad solo por esto.

## No implementado (revisitar si cambia el contexto)

- **Saltar jobs en PRs solo-docs: hecho** (2026-12-14). Filtro por paths +
  agregador `CI gate` como único contexto requerido (ver «Flujo actual»).
  La migración de la protección se aplicó tras mergear el workflow y se
  verificó con una PR solo-docs de prueba.
- **Cache buildx y publicación por digest: hecho** (2026-12-14). El job
  Docker de CI usa `docker buildx build` con cache `type=gha` (`mode=max`),
  y `release-images.yml` hace un solo build por imagen: sube por digest con
  SBOM/provenance y cache GHA, Trivy escanea el digest y solo entonces se
  crean los tags con `imagetools create`. Entre la subida y el escaneo el
  digest es extraíble por quien lo conozca; los tags de release nunca
  apuntan a una imagen sin escanear. Pendiente de medición: el efecto de la
  cache se ve a partir del segundo run con ella sembrada.
- **`RELEASE_PLEASE_TOKEN`** para eliminar las aprobaciones de primer run de
  la PR de release (ver arriba). El workflow ya lo soporta
  (`secrets.RELEASE_PLEASE_TOKEN || github.token`); falta el paso manual del
  operador: crear un fine-grained PAT sobre este repo con permisos
  Contents/Issues/Pull requests/Actions en *read-write*, guardarlo con
  `gh secret set RELEASE_PLEASE_TOKEN` y rotarlo cuando caduque. A cambio,
  las PRs de release pasan a autoría del usuario y no necesitan aprobación.
- **Endurecer la protección** (`enforce_admins: true` o migrar a ruleset con
  los mismos checks): hoy el «sin bypass» es convención; cambiarlo es una
  decisión de proceso, no técnica.
- **Firma de imágenes (cosign)**: ya hay SBOM + provenance; firmar sería
  endurecimiento opcional de la cadena de suministro.
- **Grupos Dependabot más finos** para `baileys`/`undici`: un grupo
  minor-patch roto bloquea al resto de su grupo (histórico de undici en
  diciembre). Solo si se repite.

## Cómo remediar

Últimos runs y un run concreto con tiempos por job y por paso:

```bash
gh run list --workflow CI --limit 20
gh run view <run-id> --json jobs -q '.jobs[] | "\(.name) \(.conclusion)"'
# Por paso: la vista web del run, o la API de jobs del run.
gh api repos/Zer0x25/sdk-bot/actions/runs/<run-id>/jobs \
  --jq '.jobs[] | "\(.name): \([.steps[] | select(.started_at) | (.name + " " + ((.completed_at|fromdateiso8601) - (.started_at|fromdateiso8601) | tostring) + "s")] | join(", "))"'
```

## Pendiente tras el merge

- Comparar p50/p90 de PRs una semana después con la línea base de arriba
  (las primeras muestras ya muestran Gateway/Brain/E2E muy por debajo; el
  pull de la imagen del contenedor es ahora el término variable del E2E).
- Confirmar en la primera corrida semanal de Dependabot tras el cambio que
  ya no abre la PR de `python:3.15-slim` (el `ignore` de Docker); la #89
  quedó cerrada con la causa el mismo día del merge.
