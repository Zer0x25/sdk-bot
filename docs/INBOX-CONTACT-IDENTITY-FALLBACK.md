# BUG-094 — Referencia de conversaciones WhatsApp sin nombre

Fecha: 2026-12-03. Implementación fusionada en `ea7354f`; sin despliegue ni
reinicio de una instancia activa.

## Comportamiento

- `displayName` conserva el nombre real resuelto por match exacto y único con la
  agenda legacy.
- Si no hay nombre, `identityFallback` muestra un teléfono y, si no hay uno,
  un LID. La referencia se limita a una identidad exacta ya archivada para esa
  conversación y cuenta.
- Se aceptan únicamente `whatsapp_jid` con `@s.whatsapp.net` de 2–15 dígitos,
  `phone` E.164 persistido y `whatsapp_lid` con `@lid`. Teléfono tiene prioridad;
  valores múltiples o inválidos no se eligen.
- La referencia se omite si hay conflicto de agenda, revisión pendiente o un
  nombre real. Telegram no recibe fallback: su campo legacy `lid` contiene el
  chat ID, no una identidad WhatsApp.
- La UI muestra el teléfono como dígitos y añade `LID ·` a un LID. Lista, cabecera
  del hilo y ficha derecha usan el mismo helper.
- Extensión BUG-096/097: la ficha también muestra el teléfono cuando ya hay
  nombre, mediante `Conversation.contactPhone`, independiente de
  `identityFallback`. Si no hay teléfono archivado y solo existe un LID, puede
  usar el teléfono del registro legacy único que coincide por ese LID, solo para
  presentación y sin crear aliases. Ver
  [INBOX-CONTACT-PHONE](INBOX-CONTACT-PHONE.md).

## Datos y compatibilidad legacy

Los registros actuales de `contacts_db.json` tienen campos `phone` y `lid` con
dígitos sin sufijo, normalmente `null` cuando faltan; los nombres posibles son
`savedName`, `verifiedName` y `pushName`. La clave puede ser dígitos o un ID
compuesto `whatsapp:<valor>`. El adapter de contactos normaliza `id`, `phoneNumber`
y `lid` de Baileys; la proyección legacy expande valores a candidatos exactos
`@s.whatsapp.net`, `@c.us`, `@hosted`, `@lid` y `@hosted.lid` para encontrar una
fila sin comparar sufijos ni dígitos parciales.

Los campos `phone`/`lid` de un mismo registro legacy no crean un alias para el
archivo. Una conversación que coincide por LID no demuestra por sí sola que el
teléfono asociado en ese registro esté enlazado a ella. Por eso el fallback usa
solo `identity_keys` archivadas: el worker los obtiene dentro del
`conversation_id` y la cuenta, y WhatsApp añade aliases cruzados únicamente con
evidencia `remoteJidAlt` del adapter. Así tampoco se usa `canonicalIdentityId`
(UUID interno) como referencia visible.

No se migró ni escribió `contacts_db.json`, SQLite, credenciales o estado runtime.
El campo wire es opcional y nullable para mantener compatibilidad con respuestas
anteriores; el Gateway siempre proyecta `null` cuando no encuentra una referencia
segura.

## Cobertura

`apps/gateway/tests/sessionApiIdentityFallback.test.js` cubre nombres y la mezcla
JID+LID, JID-only, LID-only con y sin registro legacy, teléfono legacy no enlazado,
identidad `phone` E.164, ambigüedad, revisión, formato no admitido, Telegram e ID
UUID interno. `ConversationList.test.tsx` comprueba el número, la etiqueta de LID
y que un nombre real mantiene prioridad. Los contratos rechazan sufijos JID, clases
de identidad no admitidas y valores fuera del tipo de fallback.

Las pruebas usan filas/agenda sintéticas; no confirman el render de datos activos
ni entrega real de mensajes. Requiere arrancar Gateway/Panel con este árbol para
ver el nuevo DTO; no se reinició una instancia activa.

## Validación local

- `npm run check` en la raíz: contratos generados/tipos y **19/19 pruebas**.
- `cd apps/gateway && npm run check`: lint y typecheck; Panel **87/87**,
  build servido **1/1**, Gateway **628/628** y build Vite.
- Prueba focal repetida tras cambiar el fixture HTTP a un teléfono de formato
  realista: `node --test tests/conversationArchive.test.js tests/sessionApiIdentityFallback.test.js`
  (**23/23**).
- Verificación de cierre en `ea7354f`: API/proyección **23/23** y
  `ConversationList.test.tsx` **2/2**.
- `npm ci` en `apps/gateway` y `apps/panel`: sin vulnerabilidades reportadas.
- `git diff --check`: limpio.

No se reinició una instancia, no se conectó WhatsApp y no se comprobó la vista
contra registros activos. Commit `ea7354f`; sin despliegue.
