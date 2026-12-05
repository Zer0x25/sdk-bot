# ADR-007 — Durabilidad de la configuración en vivo

Estado: aceptada (2026-12-05)
Contexto: U1–U5 de `docs/PLAN-MEJORA-AJUSTES-UI.md`.

## Contexto

`GET/PATCH /api/v1/config` mantiene overrides en memoria del proceso Gateway
(`configRegistry._runtime`). Al reiniciar el Gateway se pierden; la auditoría
también es en memoria (máx. 500 entradas). La UI ya lo declara de forma
explícita y ofrece copiar o descargar un fragmento para `.env.tuning`.

Las claves con `restartRequired: true` se leen al arrancar y siguen siendo de
solo lectura en el panel.

## Decisión

1. **Corto plazo (vigente):** los overrides y la auditoría son efímeros. La UI
   lo dice y ofrece el fragmento `.env.tuning`. No se finge persistencia.
2. **Persistencia:** solo con una ADR nueva que cubra store durable atómico
   (JSON/SQLite), carga al arranque, precedencia `env > store > tuning >
   default`, inventario en `factoryReset`, retención de auditoría y
   migración. No se implementa dentro de una unidad de UI.
3. **Claves con reinicio:** permanecen solo lectura; no se promete edición
   staged sin diseño de configuración pendiente y aplicación al arranque.

## Consecuencias

- El panel nunca implica que un cambio en vivo sobrevive al reinicio.
- Un corte de Gateway posterior requiere volver a aplicar el fragmento.
- La auditoría sirve para la sesión actual; para histórico durable hace falta
  la ADR de persistencia.