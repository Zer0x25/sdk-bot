# Cierre F11 — Memoria contextual integrada + operación (backup/monitor)
Feature: cierre-f11-operacion. Spec base: docs/SPEC-MEMORIA-CONTEXTUAL-V1.md (M-01..M-20), docs/F11.1-MEMORIA-CONTEXTUAL.md.
Estado: en curso. F11.1 (contratos/tablas/repositorios) ya implementada; faltan F11.2-F11.5 y operación.

## Specs
S1: "proponme mejoras para la app, y su funcionalidad final,"
S2: "me gustan tus recomendacoin, hazlo"
S3: Completar F11.2: mantenimiento incremental coalescido, una llamada por ciclo, y resumen vivo reescribible con presupuesto.
S4: Completar F11.3: wiki de hechos con evidencia, FTS5, supersesión/retracción, cuotas, limpieza, olvido selectivo y expiración de evidencia.
S5: Completar F11.4: `memory.search` local de solo lectura, plan/final reanudable, integración con GenerateReply y presupuesto de llamadas.
S6: Completar F11.5: inspección mínima, métricas, evaluaciones sintéticas versionadas y activación gradual.
S7: Drill de backup/restore ensayado y monitoreo mínimo de salud (canales, STT, brain, proveedores, disco) sin declarar soportada plataforma no probada.

## Tasks
T1 (S4, brain) FTS5/BM25 en search_facts + expiración de evidencia + cuotas duras. Ruta: inline (workers no disponibles: modelo Codex no soportado). Commit: 2024a95.
T2 (S3, brain+gateway) Endpoint de mantenimiento (1 llamada modelo -> validar -> apply_maintenance) + scheduler coalescido en gateway (umbral/inactividad/resolución, idempotente, no bloquea respuesta). Ruta: inline. Commit: 48a7e44 (endpoint brain) + 07c1ca7 (scheduler gateway).
T3 (S5, brain+gateway) Snapshot capa 2 en GenerateReply + memory.search plan/final reanudable (máx 1 búsqueda, 2 llamadas). Ruta: inline. Commit: 48a7e44.
T4 (S6) Inspección/métricas + evals sintéticas versionadas + flag de activación gradual (default seguro). Ruta: inline. Commit: 48a7e44 (stats/evals/flag).
T5 (S7) Script drill backup/restore sobre fixture temporal + chequeo de salud agregado + runbook/evidencia. Ruta: inline. Commit: 07c1ca7.
T6 (S1-S7) Cierre: actualizar ROADMAP/SESSION-STATE/BACKLOG, checks completos, evidencia. Ruta: parent. Commit: este commit de cierre documental.

## Log
L1: "proponme mejoras para la app, y su funcionalidad final,"
L2: "me gustan tus recomendacoin, hazlo" — aprobación de la recomendación: cerrar F11 y sumar drill de backup/restore con monitoreo de salud antes de features nuevas.
L3: Evidencia de cierre: brain ruff limpio + 155 tests en verde (31 contexto, 7 endpoints, 6 evals f11-eval-v1); gateway `npm run check` exit 0 con 686 tests (lint sin errores, typecheck limpio, panel incluido). Slice: 1853 lineas en 3 commits de codigo sobre origin/main; se registra el limite excedido y la forma de entrega se decide al publicar.
L4: Limite abierto declarado: la purga del gateway aun no emite expire-evidence; el endpoint y el repo estan probados. Activacion apagada por defecto (`BRAIN_CONTEXT_ENABLED=0`).
