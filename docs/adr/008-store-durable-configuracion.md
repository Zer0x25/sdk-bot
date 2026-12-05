# ADR-008 — Store durable de configuración

Estado: aceptada (2026-12-05)
Complementa: ADR-007.

## Contexto

Los overrides de `PATCH /v1/config` y la auditoría eran en memoria (ADR-007).
El fragmento `.env.tuning` es persistencia manual. Se pidió persistencia
automática que haga útil `Restaurar` (volver al valor persistido de base).

## Decisión

1. Store JSON atómico en `gateway/data/config-store.json`
   (`SDK_CONFIG_STORE_PATH`, inventario de `factoryReset`).
   Formato `{version, configVersion, overrides, audit}`; escritura tmp+rename,
   modo 0600.
2. Carga al arrancar: overrides y auditoría (máx. 500) restauran estado y
   versión. Archivo corrupto o versión desconocida => store vacío, sin bloquear
   el arranque.
3. Precedencia intacta: `env > runtime(store) > tuning > default`. El origen
   sigue mostrándose como `runtime` (en vivo), ahora durable.
4. `Restaurar` elimina el override del store y vuelve al valor de
   tuning/default; queda auditado y persistido.
5. En tests (`SDK_BOT_TEST=1`) sin ruta explícita no persiste.
6. Reset de fábrica incluye el store; el coordinador lo borra.

## Consecuencias

- Los cambios sobreviven al reinicio del Gateway sin pasos manuales.
- `.env.tuning` sigue siendo la vía para valores versionados y compartidos.
- La auditoría es durable pero acotada a 500 entradas.