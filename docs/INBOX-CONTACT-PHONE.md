# BUG-096/097 — teléfono en la ficha de bandeja

Fecha: 2026-12-03. Desplegado en Docker; la sesión de WhatsApp se conservó.

## Problema

La ficha derecha de la bandeja no mostraba el número de contacto cuando la
conversación ya tenía `displayName`. El DTO solo publicaba `identityFallback`,
que está reservado a conversaciones sin nombre; por eso un contacto como
«Jaime O. Mella V.» mostraba su nombre pero ningún teléfono aunque existiera un
JID exacto `56926426947@s.whatsapp.net`.

El mismo síntoma apareció con «Reloj Control Espacio OX»: el archivo solo tenía
el LID `3921976274986@lid`, pero la agenda legacy guardaba en el mismo registro
`phone: "56572545539"`, `lid: "3921976274986"` y `savedName`. La ficha solo leía
identidades archivadas y devolvía «No disponible».

## Comportamiento

- `Conversation.contactPhone` es un campo opcional y nullable, independiente de
  `displayName`, con dígitos E.164/WhatsApp de 2–15 posiciones.
- Prioridad:
  1. Una identidad archivada `whatsapp_jid` terminada en `@s.whatsapp.net` o una
     identidad `phone` E.164, siempre que sea única.
  2. Si no hay teléfono archivado, el teléfono del registro legacy único que
     coincide por un LID archivado de esa conversación. El teléfono debe ser
     válido y pertenecer exclusivamente a ese registro (sin otra fila legacy que
     comparta el mismo número).
- Se publica `null` con conflicto de agenda, revisión pendiente, varios teléfonos
  archivados, varios propietarios legacy, formatos inválidos o canal distinto de
  WhatsApp.
- La agenda solo se usa para presentar el número. No crea aliases, no modifica
  `identities`/`aliases`, no deduplica conversaciones y no cambia permisos ni
  control. `identityFallback` conserva su comportamiento: si no hay nombre y solo
  hay LID, la etiqueta sigue siendo el LID.
- La ficha derecha y el drawer de detalles muestran `+<dígitos>`; si no hay una
  referencia segura muestran «No disponible».

## BUG-097 — teléfono desde agenda para LID-only

- `GET /api/v1/conversations/51783d6c-961f-499b-ab9b-2229f4d885f8` devolvió
  `displayName: "Reloj Control Espacio OX"`, `contactPhone: "56572545539"` e
  `identityFallback: null`.
- La ficha renderizada en Chrome mostró `Teléfono +56572545539`.
- No se escribió `contacts_db.json`, SQLite ni ninguna identidad. El registro
  legacy no se convirtió en alias ni cambió el estado `neutro` de la conversación.

## Cobertura

- `sessionApiIdentityFallback.test.js`: nombre + JID, sin nombre, identidad
  `phone`, JID+LID, LID sin agenda, LID con teléfono legacy (con y sin nombre),
  LID que no coincide, teléfono legacy compartido por dos filas, revisión,
  JID/teléfono inválido, múltiples teléfonos, Telegram y fila vacía.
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

- BUG-096: se reconstruyeron y recrearon Gateway y Panel. Gateway healthy,
  WhatsApp reconectó con la sesión guardada, Panel healthy y HTTP 200. La API
  devolvió `contactPhone: "56926426947"` para Jaime con `displayName`; la ficha
  mostró `Teléfono +56926426947`.
- BUG-097: se reconstruyó y recreó solo el Gateway; el Panel no se reinició.
  Gateway healthy y WhatsApp reconectó con la sesión guardada. La API y la ficha
  mostraron el teléfono de «Reloj Control Espacio OX» descrito arriba.
- Brain, STT y el volumen de estado no se tocaron. No se ejecutó reset ni se
  inició otro dueño de WhatsApp. No se envió ni guardó ningún mensaje.

## Límites

El número solo se muestra si ya está archivado o si un registro legacy único lo
enlaza con el LID archivado. No hay backfill ni resolución por búsqueda parcial;
si no existe esa referencia, la ficha mantiene «No disponible». La agenda legacy
sigue sin ser autoridad para deduplicar, unir conversaciones o decidir control.
