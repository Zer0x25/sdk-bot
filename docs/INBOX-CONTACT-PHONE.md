# BUG-096 — teléfono exacto en la ficha de bandeja

Fecha: 2026-12-03. Desplegado en Docker; la sesión de WhatsApp se conservó.

## Problema

La ficha derecha de la bandeja no mostraba el número de contacto cuando la
conversación ya tenía `displayName`. El DTO solo publicaba `identityFallback`,
que está reservado a conversaciones sin nombre; por eso un contacto como
«Jaime O. Mella V.» mostraba su nombre pero ningún teléfono aunque existiera un
JID exacto `56926426947@s.whatsapp.net`.

## Comportamiento

- `Conversation.contactPhone` es un campo opcional y nullable, independiente de
  `displayName`, con dígitos E.164/WhatsApp de 2–15 posiciones.
- Se deriva solo de identidades archivadas de esa conversación y cuenta:
  `whatsapp_jid` terminado en `@s.whatsapp.net` o una identidad `phone` E.164.
  No se usa el JID crudo, el sufijo del proveedor, un LID ni el teléfono legacy
  de la agenda.
- Se publica únicamente cuando hay un teléfono exacto y único. Conflicto,
  revisión pendiente, valores múltiples, formatos inválidos o canal distinto de
  WhatsApp devuelven `null`.
- La ficha derecha y el drawer de detalles muestran `+<dígitos>`; si no hay
  teléfono exacto muestran «No disponible». Una conversación que solo tiene LID
  no inventa un número.
- `identityFallback` conserva su comportamiento: sigue siendo la etiqueta de
  respaldo para conversaciones sin nombre. `contactPhone` no lo reemplaza.

## Cobertura

- `sessionApiIdentityFallback.test.js`: nombre + JID, sin nombre, identidad
  `phone`, JID+LID, LID-only, revisión, JID inválido, múltiples teléfonos,
  Telegram y fila vacía.
- `conversationArchive.test.js`: la respuesta HTTP real de sesión incluye
  `contactPhone` junto a `displayName` e `identityFallback`.
- `ConversationDetails.test.tsx`: render del nombre y del teléfono en la ficha.
- `npm run check` en raíz: contratos **19/19**.
- `cd apps/gateway && npm run check`: lint/typecheck, Panel **88/88**, build
  servido **1/1**, Gateway **629/629** y build Vite.
- Focales: `node --test tests/sessionApiIdentityFallback.test.js
  tests/conversationArchive.test.js` **23/23**;
  `ConversationDetails.test.tsx` **1/1**.

## Verificación real en Docker

- Se reconstruyeron y recrearon solo Gateway y Panel. Brain, STT y el volumen de
  estado no se tocaron; no se ejecutó reset ni se inició otro dueño de WhatsApp.
- Gateway healthy; WhatsApp cerró una vez con `405` y reconectó con la revisión
  web alternativa usando la sesión guardada. Panel healthy y HTTP 200 en
  `:5201`.
- `GET /api/v1/conversations/25f00f85-4478-48ee-bb80-921a46dd1a5f` devolvió
  `displayName: "Jaime O. Mella V."`, `contactPhone: "56926426947"` e
  `identityFallback: null`.
- La ficha renderizada en Chrome mostró `Teléfono +56926426947` y el resto de
  campos sin errores. La conversación LID-only equivalente mostró
  `contactPhone: null`, como se esperaba.
- No se envió ni guardó ningún mensaje.

## Límites

El número solo se muestra si ya está archivado como identidad exacta de esa
conversación. No hay backfill desde la agenda legacy ni resolución por LID; esos
casos requieren una unidad de identidad distinta.
