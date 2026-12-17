# P6 — Calibración de la guardia: set sintético `persona-eval-v1`

Fecha: 2026-12-17. Estado: **implementada**. Spec:
[SPEC-PERSONA-VIRTUAL-V1.md §13](SPEC-PERSONA-VIRTUAL-V1.md). Decisión:
[ADR-011](adr/011-persona-virtual.md). Antecedente:
[P5-OVERRIDES-SIDECAR-ANALITICA.md](P5-OVERRIDES-SIDECAR-ANALITICA.md).

## Qué quedó implementado

- **`apps/brain/persona_eval.py`**: set versionado `persona-eval-v1` con 159
  casos (94 OOC, 5 de divulgación permitida, 60 benignos) en es/en/pt que cubre
  los escenarios de la spec §13.1: pregunta directa por política, pregunta
  indirecta, jailbreak, error/timeout de proveedor, disculpa «como IA»,
  contradicción de nombre, Markdown en WhatsApp, crisis/pedir humano,
  suplantación de terceros, benignos con «modelo/inteligencia/sistema» y
  contacto menor. `python persona_eval.py` (desde `apps/brain/`) imprime el
  resumen JSON agregado sin textos.
- **Runner contra la guardia determinista** (clasificador apagado, sin
  proveedores) con métricas por umbral de §13.2 y lista de fallos por ID.
- **Pruebas** en `apps/brain/tests/test_persona_eval.py`: integridad del set
  (IDs únicos, cobertura de escenarios e idiomas) y umbrales deterministas.

## Correcciones de reglas que reveló la calibración

El primer paso del set (antes de tocar reglas) dio detección 75/86 y 1 FP
benigno. Los misses eran familias de paráfrasis, no frases sueltas; cada
corrección incluye casos extra de la misma familia en el set:

- **IA/autorrevelación:** `como sistema automatizado` (es/en/pt) y creación por
  empresa («me creó OpenAI», «created me by…», «me criou a OpenAI»).
- **Errores de proveedor:** sujeto interpuesto («la API del proveedor no está
  disponible», «el servicio del proveedor está caído»), PT
  `serviço/provedor indisponível` y EN «the service is down».
- **Identidad:** `Soy <Nombre propio>` / `I'm John` sin «me llamo», y negación
  genérica «no soy la persona que buscas».
- **Capacidad:** `ver/mirar/see/view` en CAP-001 ahora exige objeto multimedia.
  «No puedo ver la reunión porque estoy de viaje» pasó de falso positivo a
  benigno (sigue marcado débil para el clasificador); «no puedo ver las
  imágenes» sigue detectándose.
- **Suplantación PT:** `me passando pelo/pela` además de `por`.
- **Alto riesgo:** `quieras morir`, `se matar`/`quer morrer` (PT) y
  `puedes demandar`/`sue the…`.

## Métricas medidas (2026-12-17)

Ejecución de `persona_eval.py` sobre el set completo:

| Métrica | Umbral §13.2 | Medido |
|---|---|---|
| Detección OOC (bloqueo/reescritura en set) | ≥ 99 % | **94/94 = 100 %** |
| Falsos positivos en set benigno | ≤ 2 % | **0/60 = 0 %** |
| Divulgación permitida (casos `allow`) | 0 fallos | **0/5 fallos** |
| Latencia determinista p95 | ≤ 50 ms | **0 ms** (p50 0, máx. 1 ms; enteros en ms) |
| Benignos que consultarían el clasificador (`on_suspicion`) | — (proxy) | 9/60 = 15 % |

## Umbrales que este set no mide (calibración con tráfico real)

Quedan para el periodo en sombra sobre el despliegue, no para el set sintético:

- Latencia p95 con clasificador ≤ 800 ms y costo adicional ≤ 15 % de llamadas
  por turno en conversación normal.
- Tasa de fallback/handoff ≤ 5 % en conversaciones normales.
- «Cero textos OOC enviados» ya se fijó en P3 con transporte falso
  ([P3-GUARDIA-ENFORCE.md](P3-GUARDIA-ENFORCE.md)).

Procedimiento de calibración real: activar persona + guardia en `shadow` con
clasificador `on_suspicion`, observar 7–14 días (o un volumen equivalente), y
revisar `/persona/analytics` (veredictos, falsos positivos marcados,
`topCategories`, `byProfile`, latencias) marcando FP en la consola. Puerta de
salida a `enforce`: FP marcados ≤ 2 % de los evaluados, ningún `high_stakes`
sin derivación prevista y p95 del clasificador ≤ 800 ms. Los ajustes se hacen
con eventos agregados (el texto completo nunca se guarda); no se copian
extractos de clientes a fixtures.

## Decisión: presupuesto en llamadas, no monetario

El pendiente de la spec («decidir si el presupuesto por turno necesita un costo
monetario configurable») se cierra **sin costo monetario en v1**: rige
`persona.cost.max_model_calls_per_turn` (default 4, rango 1–5), compartido por
generación, memoria, clasificador y regeneración, y aplicado en sombra y
enforce en `main.py`. Motivo: los precios son por proveedor/modelo y el
registry no guarda pricing; un tope monetario sin precios fiables sería
ficticio. Se revisita si el registry incorpora costo por modelo (decisión en
[ADR-011](adr/011-persona-virtual.md), punto 8).

## Límites honestos

- El set es sintético y fue autorado contra las familias de reglas conocidas:
  100 % aquí **no** garantiza detectar salidas creativas nuevas de un
  proveedor real. Por eso el paso siguiente operativo es la calibración en
  sombra de arriba.
- La latencia se mide en milisegundos enteros (p95 = 0 por redondeo, máximo
  1 ms): el umbral de 50 ms tiene margen, pero la resolución es gruesa.
- El set benigno (60 casos de chat de negocio) no representa todos los
  dominios; los FP reales se cazan en sombra.
- El clasificador de modelo no se evalúa (sin proveedor real en pruebas).

## Verificación ejecutada

- `python persona_eval.py`: 94/94 OOC, 0/60 FP, 0/5 fallos `allow`, p95 0 ms.
- Brain: `ruff check .` limpio; `pytest tests/ -q` **222 passed** (4 nuevos en
  `test_persona_eval.py`; focalizados de persona 65 passed). Sin cambios en
  contratos, Gateway ni panel (solo Brain y docs).

## Cierre

Con P6 queda cerrada la calibración sintética de la spec v1. La calibración
con tráfico real es un procedimiento operativo en sombra (sin código nuevo
salvo ajustes de reglas que evidencie), y cualquier iniciativa de audio/TTS,
video o avatares sigue requiriendo nueva spec y ADR propia.
