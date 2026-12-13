# Política de seguridad — SDK-Bot

## Versiones soportadas

SDK-Bot es un proyecto autohospedado con un único mantenedor. Solo la rama
`main` recibe correcciones de seguridad; las releases publicadas las
incorporan en la siguiente publicación de Release Please. No se publican
backports a tags antiguos salvo decisión explícita registrada en el repo.

## Reportar una vulnerabilidad

Usa el canal privado de GitHub, **sin abrir una issue pública** con detalles:

<https://github.com/Zer0x25/sdk-bot/security/advisories/new>

Si ese enlace no estuviera disponible (requiere «Private vulnerability
reporting» activo en la configuración del repositorio), abre una issue
pidiendo un canal privado **sin** incluir la descripción del fallo.

Incluye, si puedes: componente afectado (gateway/panel/brain/stt,
despliegue), versiones o commit, pasos para reproducir y el impacto
observado. No adjuntes secretos reales (`.env`, sesiones de WhatsApp,
tokens de bots, claves de proveedores) ni datos de clientes: el repo y las
issues no son un canal para ellos, y el estado local nunca debe usarse
como fixture.

## Qué esperar

- Confirmación de recepción cuando sea posible.
- La corrección aterriza en `main` con su commit y, cuando aplique, su
  regresión en la suite; se publica en la siguiente release.
- Coordinaremos la divulgación: se agradece no publicar detalles antes de
  que exista corrección en `main`, salvo acuerdo en contrario.

## Alcance

Entran el código y los despliegues versionados (`apps/`, `packages/`,
`deploy/`). Quedan fuera las credenciales e instancias concretas de cada
operador (secretos locales, OAuth de su panel, proveedores IA que
configure), así como el cumplimiento de la normativa de WhatsApp/Telegram
sobre el uso que cada operador haga de su cuenta.
