# Changelog

All notable changes to this project are documented in this file. The format is
based on [Conventional Commits](https://www.conventionalcommits.org/) and this
file is maintained automatically by
[release-please](https://github.com/googleapis/release-please).

## [0.17.1](https://github.com/Zer0x25/sdk-bot/compare/v0.17.0...v0.17.1) (2026-12-17)


### Bug Fixes

* **docker:** run Debian security upgrade as final gateway layer ([1620893](https://github.com/Zer0x25/sdk-bot/commit/1620893f373d6b99b9c014b67445ef11ebad4e2c))

## [0.17.0](https://github.com/Zer0x25/sdk-bot/compare/v0.16.0...v0.17.0) (2026-12-17)


### Features

* **config:** make startup keys hot and guide restarts in settings UI ([840af84](https://github.com/Zer0x25/sdk-bot/commit/840af847b8d7051afb2f1aa5485afcc47f404301))
* **panel:** add Persona tabs accordions and profile version selectors ([e6e683c](https://github.com/Zer0x25/sdk-bot/commit/e6e683cefa4f06b1ca89dcb20a8d718eb10d93b9))
* **panel:** audit and improve Persona page navigation and density ([edac23a](https://github.com/Zer0x25/sdk-bot/commit/edac23ad31cfe82c92326d41ef2b8f67531bc807))
* **persona:** migrate Brain sampling and style to runtime policy ([7a8ce19](https://github.com/Zer0x25/sdk-bot/commit/7a8ce19be25e59850418eb875b2f601321372bf6))

## [0.16.0](https://github.com/Zer0x25/sdk-bot/compare/v0.15.0...v0.16.0) (2026-12-17)


### Features

* **persona:** add account wiki proposals and memory curation ([aca9252](https://github.com/Zer0x25/sdk-bot/commit/aca925215160f15f51d467ced7c8193c4e380e44))
* **persona:** add profile sidecar overrides and analytics ([2230200](https://github.com/Zer0x25/sdk-bot/commit/22302002ff65499054d0d1e68d824ef1880b00ea))
* **persona:** add runtime persona policy and panel controls ([a0a0ac1](https://github.com/Zer0x25/sdk-bot/commit/a0a0ac1cfdd2fcaf6e6a573ea8bd853782451c06))
* **persona:** add shadow OOC guard with events and panel console ([57f3405](https://github.com/Zer0x25/sdk-bot/commit/57f340592e08b887dfe777e339ac175ddc16fa83))
* **persona:** calibrate OOC guard with persona-eval-v1 ([e4881fb](https://github.com/Zer0x25/sdk-bot/commit/e4881fb751c43da20ef4ec60f7c141c69019bc01))
* **persona:** enforce guard regeneration fallback and handoff ([e796344](https://github.com/Zer0x25/sdk-bot/commit/e79634400ef7faef6b81955783864fad650456be))


### Bug Fixes

* **brain:** sembrar solo proveedores con clave legacy configurada ([b41d24c](https://github.com/Zer0x25/sdk-bot/commit/b41d24c47a7a26d2a2f393311aef7c55fa439295))
* **brain:** sembrar solo proveedores con clave legacy configurada ([480813f](https://github.com/Zer0x25/sdk-bot/commit/480813ffba0075be68d51cc3a893263e52f405f9))
* **termux:** reconcile dead same-boot locks ([4e299ec](https://github.com/Zer0x25/sdk-bot/commit/4e299ecf829c05f4a0bdc756bb3b3ffb1dd96dd7))

## [0.15.0](https://github.com/Zer0x25/sdk-bot/compare/v0.14.1...v0.15.0) (2026-12-15)


### Features

* **panel:** asistente Telegram a prueba de tontos en Canales ([1f14733](https://github.com/Zer0x25/sdk-bot/commit/1f14733e7ce423ffca8451eccab6894c6177b227))
* **panel:** botón Ignorar agenda en la tarjeta del bot ([1752407](https://github.com/Zer0x25/sdk-bot/commit/1752407792eee3401e14c7b0f5c8d62a347fe17d))
* **panel:** flujo probar/guardar Telegram en Canales ([c7fa105](https://github.com/Zer0x25/sdk-bot/commit/c7fa1053864387044e9a98bff3ed0bcad33ba025))
* **panel:** ocultar Agenda sin conversación cuando está vacía ([8adc347](https://github.com/Zer0x25/sdk-bot/commit/8adc347e7e432294238ecd84fda3f0381ed10f27))
* **panel:** selector Agenda por comandos y conteo efectivo de contactos (BUG-093) ([9b4a37d](https://github.com/Zer0x25/sdk-bot/commit/9b4a37df99d4fad2b7b2b09cf65a9684c589488c))
* **panel:** selectores de perfil y modo global en la tarjeta del bot ([a6e4738](https://github.com/Zer0x25/sdk-bot/commit/a6e4738556a18681f8458fe37b4ff1124ff236dc))
* **panel:** separar Contactos en pestañas Conversaciones y Agenda ([3665400](https://github.com/Zer0x25/sdk-bot/commit/3665400518877ab6cfb6eb372510b1b44e29d3e1))
* **panel:** tarjeta Telegram compacta cuando está conectado ([6d4a4c1](https://github.com/Zer0x25/sdk-bot/commit/6d4a4c17c16cd5bc03f41ec33067c4f8965e3673))


### Bug Fixes

* **gateway:** ignorar agenda también provisiona contactos sin conversación SQLite (BUG-092) ([9ba6a87](https://github.com/Zer0x25/sdk-bot/commit/9ba6a87ceae4c0269d3132296aefe78f5b3a0347))

## [0.14.1](https://github.com/Zer0x25/sdk-bot/compare/v0.14.0...v0.14.1) (2026-12-14)


### Bug Fixes

* **code-scanning:** fixes del triaje (esc, suppress, imports, calidad JS) ([b00c32e](https://github.com/Zer0x25/sdk-bot/commit/b00c32e2593a4779658a384169c6bc3d0c7ce6cb))
* **code-scanning:** fixes del triaje de CodeQL ([fde79b9](https://github.com/Zer0x25/sdk-bot/commit/fde79b9242ebd5c4e02caae87dac8f8550bac17d))

## [0.14.0](https://github.com/Zer0x25/sdk-bot/compare/v0.13.0...v0.14.0) (2026-12-14)


### Features

* **ci:** escaneo CodeQL security-and-quality (JS/TS y Python) ([44daef4](https://github.com/Zer0x25/sdk-bot/commit/44daef4a093b39a39de881865e5f1bea6f9466ff))
* **ci:** escaneo CodeQL security-and-quality + funciones de seguridad ([eff1304](https://github.com/Zer0x25/sdk-bot/commit/eff13047171d1242e56dd33a00899222e7969ce3))

## [0.13.0](https://github.com/Zer0x25/sdk-bot/compare/v0.12.0...v0.13.0) (2026-12-14)


### Features

* **panel:** editar permiso/perfil de agenda con provision en SQLite (F7.6.4) ([25ff042](https://github.com/Zer0x25/sdk-bot/commit/25ff042960140a40fda29873f6e93e5c08090c19))
* **panel:** editar permiso/perfil de agenda con provisión en SQLite (F7.6.4) ([7da6190](https://github.com/Zer0x25/sdk-bot/commit/7da619028bd660f2c7c168de527c07bd2819b137))

## [0.12.0](https://github.com/Zer0x25/sdk-bot/compare/v0.11.0...v0.12.0) (2026-12-14)


### Features

* **panel:** directorio de agenda sin conversacion en Contactos (F7.6.3) ([2b5e3dd](https://github.com/Zer0x25/sdk-bot/commit/2b5e3dd651faf3af43cbc5cded7d9c4c6b1ccacb))
* **panel:** directorio de agenda sin conversación en Contactos (F7.6.3) ([1629461](https://github.com/Zer0x25/sdk-bot/commit/1629461f0915cb6abc13d2dc3d9bc4f577272f35))

## [0.11.0](https://github.com/Zer0x25/sdk-bot/compare/v0.10.0...v0.11.0) (2026-12-14)


### Features

* **panel:** busqueda de contactos por telefono y LID (F7.6.2) ([0003a0f](https://github.com/Zer0x25/sdk-bot/commit/0003a0ffa7ca0359761e21c169f98c8ba8aecaee))
* **panel:** búsqueda de contactos por teléfono y LID (F7.6.2) ([9818fb2](https://github.com/Zer0x25/sdk-bot/commit/9818fb26e7b5a429de1bcfda57c2ae8131d2bbf5))

## [0.10.0](https://github.com/Zer0x25/sdk-bot/compare/v0.9.1...v0.10.0) (2026-12-14)


### Features

* **panel:** diagnostico restante del dashboard legacy en Sistema (F7.6.1) ([9da7868](https://github.com/Zer0x25/sdk-bot/commit/9da7868691c205257800a9dcafe1731dd3310bff))
* **panel:** diagnóstico restante del dashboard legacy en Sistema (F7.6.1) ([1f68e79](https://github.com/Zer0x25/sdk-bot/commit/1f68e79c7a540c4814e86a300821e8e6ef05c65e))

## [0.9.1](https://github.com/Zer0x25/sdk-bot/compare/v0.9.0...v0.9.1) (2026-12-14)


### Bug Fixes

* **stt:** pin av==18.0.0 compatible con faster-whisper 1.2.1 (BUG-103) ([47adcd6](https://github.com/Zer0x25/sdk-bot/commit/47adcd601299c5c02fc576f1053407b5e496ad7f))
* **stt:** pin av==18.0.0 compatible con faster-whisper 1.2.1 (BUG-103) ([15b97b2](https://github.com/Zer0x25/sdk-bot/commit/15b97b2e02aa4fac8bab3ee456d8dd63a8670eb7))

## [0.9.0](https://github.com/Zer0x25/sdk-bot/compare/v0.8.0...v0.9.0) (2026-12-14)


### Features

* **gateway:** [@ts-check](https://github.com/ts-check) en worker.js (cierre del diferido de M4) ([360e2ff](https://github.com/Zer0x25/sdk-bot/commit/360e2ff28e0016a2f5399f8d87b450a5d59995b0))
* **gateway:** [@ts-check](https://github.com/ts-check) en worker.js (cierre del diferido de M4) ([46b861b](https://github.com/Zer0x25/sdk-bot/commit/46b861b6195dff1e57e67851f5510b02b2a55b15))
* **panel:** typecheck del servidor JS en CI (cierre del diferido de M4) ([75a8967](https://github.com/Zer0x25/sdk-bot/commit/75a896778a9a9f1612d2bcbd4f8b92e6a27cc8a9))
* **panel:** typecheck del servidor JS en CI (cierre del diferido de M4) ([a1dce24](https://github.com/Zer0x25/sdk-bot/commit/a1dce24d0a198ca55d1b5e43745dade3dc3dc177))

## [0.8.0](https://github.com/Zer0x25/sdk-bot/compare/v0.7.0...v0.8.0) (2026-12-14)


### Features

* **ai:** configure providers and models from the panel ([c2948db](https://github.com/Zer0x25/sdk-bot/commit/c2948db1e8bf0e7a7aea796429880ff9f26767eb))
* **ai:** enrutar audio nativo vs STT segun capacidad verificada ([de3b453](https://github.com/Zer0x25/sdk-bot/commit/de3b45356cf73060ca83ee4f8fb76cf9923826e2))
* **ai:** probe y badge de audio nativo por modelo ([58476af](https://github.com/Zer0x25/sdk-bot/commit/58476af9db893cf77b6f80dcfd5570b7d14879ae))
* **assistant:** close profile inheritance and deletion decisions ([93ea8e3](https://github.com/Zer0x25/sdk-bot/commit/93ea8e3123adaddaaa20fbccefed5e105e2eeebd))
* **assistant:** profile summary and inheritance (U-A1) ([31eabfe](https://github.com/Zer0x25/sdk-bot/commit/31eabfe132b45c6f0cab8e3a1d1b5a1e3abfb29f))
* **audio:** blindar flujo nativo (STT explicito, fallback, probe estricto, cache) ([76f0458](https://github.com/Zer0x25/sdk-bot/commit/76f0458ef8135d9943e2cef650523edfc2d6a250))
* **audio:** contrato de durabilidad del nativo + contador dropped ([7103691](https://github.com/Zer0x25/sdk-bot/commit/710369112bbbc492ffec18c31f468091968685f3))
* **audio:** politica de lote mixto texto+audio ([609ad16](https://github.com/Zer0x25/sdk-bot/commit/609ad1683512cf43a5126c733c5c8e8010760ce5))
* **brain:** FTS5/BM25 y expiracion de evidencia en memoria contextual ([2024a95](https://github.com/Zer0x25/sdk-bot/commit/2024a95d541f52148551c2a7ac49b8f7a73ba430))
* **brain:** mantenimiento F11.2 y memory.search plan/final en GenerateReply ([48a7e44](https://github.com/Zer0x25/sdk-bot/commit/48a7e44777ede6d83112151e54aea323c99fc57d))
* **brain:** memoria contextual por contacto — contratos, tablas y epoch (F11.1) ([5ed3200](https://github.com/Zer0x25/sdk-bot/commit/5ed320071b8037682bf9d70168a9edc5e934e7e0))
* **ci:** cadena de suministro reproducible (M2) ([676a055](https://github.com/Zer0x25/sdk-bot/commit/676a05568d05e214fc5d32cef15126f22be66f1d))
* **ci:** gates de calidad bloqueantes con presupuesto y DX local (M3) ([d7b2148](https://github.com/Zer0x25/sdk-bot/commit/d7b2148a6decc926c93afaaa9fb23d7639464af0))
* **ci:** metricas Prometheus, publicacion GHCR y gate Trivy (M5) ([0af9c40](https://github.com/Zer0x25/sdk-bot/commit/0af9c40f1fe3c0a1f7d6ecfdb99bc5d997092722))
* **ci:** modernizacion M3-M5 (gates de calidad, refactor conversations, metricas y publicacion GHCR) ([a79eb7b](https://github.com/Zer0x25/sdk-bot/commit/a79eb7b168551504bfbde05964e4a52565874acc))
* **commands:** catálogo único, correcciones y consola del panel ([06ba118](https://github.com/Zer0x25/sdk-bot/commit/06ba118aefa19c84aacc8b5b12954666a67daecf))
* **config:** detallar errores de validacion por campo ([9e139dd](https://github.com/Zer0x25/sdk-bot/commit/9e139dd71d74468c8bbb5d142526b5f293e20232))
* **config:** publicar restricciones del registro ([054f26c](https://github.com/Zer0x25/sdk-bot/commit/054f26ce09de3b543cb69182f008a9b2e9fc1a45))
* **config:** store durable de overrides y auditoria (ADR-008) ([f7550e9](https://github.com/Zer0x25/sdk-bot/commit/f7550e99304a17cf17349d1f1603aedf7b845c3c))
* **config:** validar invariantes atomicas del registro ([082e3ec](https://github.com/Zer0x25/sdk-bot/commit/082e3ec45a7ccd7cbf4b4f2b9de3419f45563e23))
* **gateway:** [@ts-check](https://github.com/ts-check) en todo services/conversations salvo worker.js (M4) ([0dcc08d](https://github.com/Zer0x25/sdk-bot/commit/0dcc08d487d627ddffd7a59fba5b0feb5da3e75b))
* **gateway:** comando /seguir — seguimiento de presencia por contacto ([06df98b](https://github.com/Zer0x25/sdk-bot/commit/06df98bf6abe60c9b82c2abfb9d79c909c36804e))
* **gateway:** la purga emite fuentes expiradas de memoria al brain ([6aae191](https://github.com/Zer0x25/sdk-bot/commit/6aae19122cddcb2ea61f59da976b383610dd217a))
* **gateway:** scheduler de mantenimiento de memoria y scripts ops ([07c1ca7](https://github.com/Zer0x25/sdk-bot/commit/07c1ca710b8c45ed1da339b216edeecda79e8b09))
* **inbox:** show exact identity for unnamed contacts ([ea7354f](https://github.com/Zer0x25/sdk-bot/commit/ea7354f3ce9ee6e9a2af5fab98ab739af7461b5f))
* **obs:** metricas de enrutado de audio en /status ([7b60fe2](https://github.com/Zer0x25/sdk-bot/commit/7b60fe28314568b6c8f95f61eb2ae6782feeda7f))
* **ops:** add backup health check and local coverage warnings ([73cd7a9](https://github.com/Zer0x25/sdk-bot/commit/73cd7a9e5609e6567411ba390bc0e6390b1a48ea))
* **ops:** add real recovery runbook and channel-free gateway start ([8023623](https://github.com/Zer0x25/sdk-bot/commit/80236235c563674795c1c7017eced565a9a4db4d))
* **ops:** add recovery kit, backup failure alerts and full restore drill ([7e31dd2](https://github.com/Zer0x25/sdk-bot/commit/7e31dd2fbdc4dc5de411ee07b96c722304f1e2ad))
* **ops:** automate encrypted backups and verify human control ([9ec3d34](https://github.com/Zer0x25/sdk-bot/commit/9ec3d3438d19cdd0afdb791b6a3f13d0fe7cabc3))
* **panel:** add named custom settings presets ([dd270d9](https://github.com/Zer0x25/sdk-bot/commit/dd270d9d4b51d6004833cd3c8acb3f1641a92909))
* **panel:** auto-verificar audio al activar/guardar y estado en cascada ([0abdbb4](https://github.com/Zer0x25/sdk-bot/commit/0abdbb403919885ea91a421f1d2304ad8f737c1b))
* **panel:** defer assistant inheritance list ([4f455c3](https://github.com/Zer0x25/sdk-bot/commit/4f455c39d0c322a712f52f14c67701131ae57e3d))
* **panel:** improve AI provider card UX ([ce3dcc8](https://github.com/Zer0x25/sdk-bot/commit/ce3dcc8d070323d6b4ad0b2fadc236e7a6a5a8b1))
* **panel:** improve provider form UX ([3a9f9f4](https://github.com/Zer0x25/sdk-bot/commit/3a9f9f4aeddf56c83a025ddb305a7e896b998107))
* **panel:** improve responsive inbox UX ([#44](https://github.com/Zer0x25/sdk-bot/issues/44)) ([768f6d2](https://github.com/Zer0x25/sdk-bot/commit/768f6d20ed8dc1607df7d2937e31c46fd442bdfe))
* **panel:** improve routing settings UX ([049f892](https://github.com/Zer0x25/sdk-bot/commit/049f8929b8849084f1e724e111eaf9ac3824c529))
* **panel:** move theme toggle beside system link ([304cb62](https://github.com/Zer0x25/sdk-bot/commit/304cb625822265e9b4367b879de488b195e53ac3))
* **panel:** rebuild panel UX for inbox, providers and routing ([c00a47b](https://github.com/Zer0x25/sdk-bot/commit/c00a47b8ecf62a24a3a23913016d35fac9eedd75))
* **providers:** durable model verification and impact (U-A2) ([7b63b21](https://github.com/Zer0x25/sdk-bot/commit/7b63b21236efb20183d30937a9f086140ed8c1de))
* **routing:** explicit cascade with impact and audit (U-A3) ([1f7ef9e](https://github.com/Zer0x25/sdk-bot/commit/1f7ef9e5761c62d71367396bd88c8169904ddb8b))
* **settings:** catalogo humano y campos tipados (U2) ([7a7dcfe](https://github.com/Zer0x25/sdk-bot/commit/7a7dcfef350aa964f2746cd8cf80996eff7607af))
* **settings:** completar metadatos y validacion U4 ([0b22e82](https://github.com/Zer0x25/sdk-bot/commit/0b22e82376d87150aa27744436d71962c48d3f17))
* **settings:** edicion segura y borrador protegido (U1) ([e52be79](https://github.com/Zer0x25/sdk-bot/commit/e52be79c0e6953081a6366f3951257fc9b2ac4d0))
* **settings:** mostrar errores de validacion por campo ([193206a](https://github.com/Zer0x25/sdk-bot/commit/193206ad58432bb4cbda4a30d85a092d988387f3))
* **settings:** preview de presets con diff y deshacer (U3) ([f3a8e8a](https://github.com/Zer0x25/sdk-bot/commit/f3a8e8a30e0e905ea7814e7b7b2abcb60c98a49d))
* **settings:** reset auditado, auditoria agrupada y fragmento descargable (U5) ([97e33ab](https://github.com/Zer0x25/sdk-bot/commit/97e33ab3841caf3a873ad8610789b069cbf425a3))
* **settings:** validar restricciones antes de guardar ([04a61ce](https://github.com/Zer0x25/sdk-bot/commit/04a61ce1e70211c4263ba15225d8d841c54da305))


### Bug Fixes

* **ai:** remove legacy routing reimport ([1985a90](https://github.com/Zer0x25/sdk-bot/commit/1985a905becb5c3d3a0ca27f10bdde5c9d6a9445))
* **assistant:** load inheritance from v1 endpoint (BUG-098) ([8205527](https://github.com/Zer0x25/sdk-bot/commit/8205527c150116cc8d0f89437251a64b020635fd))
* **brain:** support provider migration without os.link on Termux ([7f17a42](https://github.com/Zer0x25/sdk-bot/commit/7f17a4225c4156cbff3c59b3e4c198f4a62c8452))
* **ci:** la PR de release corre CI como pull_request (checks de proteccion) ([d6fcbc8](https://github.com/Zer0x25/sdk-bot/commit/d6fcbc8dadf0564ced94fa2ef008eb7b2f6e3893))
* **ci:** la PR de release corre CI como pull_request (checks de proteccion) ([522f031](https://github.com/Zer0x25/sdk-bot/commit/522f031e57543eede663f226eabac6edb14eea43))
* **ci:** parser del baseline para el JSON de knip 6 y re-baseline ([291728a](https://github.com/Zer0x25/sdk-bot/commit/291728a576800d369b40c4ad319f4d7ea4c40eea))
* **conversations:** enforce operator ownership and clarify AI return ([97d91fa](https://github.com/Zer0x25/sdk-bot/commit/97d91fa8f2683d69c797ca66a1a627d559fe21e4))
* **docker:** copiar contratos al runtime del gateway ([97a9fbb](https://github.com/Zer0x25/sdk-bot/commit/97a9fbb205a29f4b8f3d9a3837d7d0325dc02862))
* **docker:** persistir config-store en el volumen de estado ([f822ae3](https://github.com/Zer0x25/sdk-bot/commit/f822ae3e68210c00fcedb2f5d58e215f0868a0b8))
* **gateway:** no exportar formatPrometheus (gate knip) ([dc79431](https://github.com/Zer0x25/sdk-bot/commit/dc794313c22b66a4baa6da9dadc581421eee7f9d))
* **gateway:** procesar audio nativo directo (el pump durable no lo reenvia) ([f6ce89d](https://github.com/Zer0x25/sdk-bot/commit/f6ce89d5178d4d1801dd5c8ed46e72df67f7e3ac))
* **gateway:** tolerate Termux fdinfo without birthtime ([1ce20ce](https://github.com/Zer0x25/sdk-bot/commit/1ce20ce8c8653ffca178745ec55cdcd81c1f2b52))
* **inbox:** harden human send confirmation flow ([6bebcd7](https://github.com/Zer0x25/sdk-bot/commit/6bebcd7bd57edf717e43de22b045d5c5fe13e24c))
* **inbox:** show exact WhatsApp phone in contact card ([763ecde](https://github.com/Zer0x25/sdk-bot/commit/763ecde7340e80350231332fce2dfa7ccef629a3))
* **inbox:** use agenda phone for LID-only contacts ([a81bf9a](https://github.com/Zer0x25/sdk-bot/commit/a81bf9adfd817d0c4c76dfbeaaf0b6d7fed1f695))
* **logs:** unificar zona horaria entre brain y gateway ([7fb125e](https://github.com/Zer0x25/sdk-bot/commit/7fb125ebcb30b01d0b8821f837647ad465d34835))
* **panel:** align mobile rail theme toggle within its cell ([174c0c9](https://github.com/Zer0x25/sdk-bot/commit/174c0c989011137d510cb9e0e92b22d6464c0e62))
* **panel:** apply cascade model/provider change (BUG-099) ([9469415](https://github.com/Zer0x25/sdk-bot/commit/946941599dabb81f6ef3b5df4c359a1089810959))
* **panel:** explain how to remove providers in use ([1865571](https://github.com/Zer0x25/sdk-bot/commit/1865571466ebdec4d8fd73d4fc2a82113f9ccc60))
* **panel:** extend assistance deadline past generic timeout ([e63082d](https://github.com/Zer0x25/sdk-bot/commit/e63082d9552f285116f2f532bffd82c36d1c9ae5))
* **panel:** fijar host IPv4 en el webServer de Playwright para CI ([008b8d7](https://github.com/Zer0x25/sdk-bot/commit/008b8d75c69b5c61edab5628caa6043ea0081682))
* **panel:** keep date groups across continuation logs ([79585f5](https://github.com/Zer0x25/sdk-bot/commit/79585f50a50440610fbd278703cfcd8b1f74a963))
* **panel:** keep navigation rail viewport-sized ([6f32c5c](https://github.com/Zer0x25/sdk-bot/commit/6f32c5c3db9dd27d97dd9fc54878eb9b4593c3e4))
* **panel:** keep routing tab label consistent ([2bee35b](https://github.com/Zer0x25/sdk-bot/commit/2bee35bfd9918e39d1801faa01f5b9ace1c87a4f))
* **panel:** normalize Brain log timestamps ([6145cc5](https://github.com/Zer0x25/sdk-bot/commit/6145cc5fe54f35f612288db75df722ebb48b1648))
* **reset:** pin trata directorio padre ausente como faltante (CI verde) ([7b60fe2](https://github.com/Zer0x25/sdk-bot/commit/7b60fe28314568b6c8f95f61eb2ae6782feeda7f))
* **security:** update vulnerable npm dependencies ([a88ac97](https://github.com/Zer0x25/sdk-bot/commit/a88ac9752d71f8f2b3cdf1f2bf8290c5ba366505))
* **termux:** accept Android platform for journal directory ([24e8346](https://github.com/Zer0x25/sdk-bot/commit/24e8346c31a3deaf2f471c23e9205306b902ee8c))
* **termux:** anchor journal walk inside Termux repo ([6274314](https://github.com/Zer0x25/sdk-bot/commit/6274314837eaac38b5fa12c0ad306db946abd875))
* **termux:** anchor reset journal directory walk at Termux home ([1f0c56f](https://github.com/Zer0x25/sdk-bot/commit/1f0c56f11c285a0298c74f373b501c4cfaea585f))
* **termux:** debug journal recovery failure ([96374b1](https://github.com/Zer0x25/sdk-bot/commit/96374b1bd8f2b59d028e65e550121f1ce927615a))
* **termux:** do not close returned journal directory fd ([697c468](https://github.com/Zer0x25/sdk-bot/commit/697c4686310de66343d4e94c4f7031d31bb618a5))
* **termux:** handle journal walk outside Termux anchor ([552b0bc](https://github.com/Zer0x25/sdk-bot/commit/552b0bc62b370fd3aadee783f8044fed724ede76))
* **termux:** ignore unstable birthtime in journal identity ([744328d](https://github.com/Zer0x25/sdk-bot/commit/744328d2554427495b3871cd478f8f98b04daca6))
* **termux:** simplify journal directory anchor walk ([d975b46](https://github.com/Zer0x25/sdk-bot/commit/d975b46d4d3f209829c177c42da8c573805b3514))
* **termux:** tolerate Android access check on proc fd ([838dd95](https://github.com/Zer0x25/sdk-bot/commit/838dd95db3579b46975974181fb49be1b6e03ed1))
* **termux:** tolerate stopped runit services during setup ([41dea75](https://github.com/Zer0x25/sdk-bot/commit/41dea75fe23f3a2dd7573dc3164c684cca39ff0b))

## [0.7.0](https://github.com/Zer0x25/sdk-bot/compare/v0.6.2...v0.7.0) (2026-12-02)


### Features

* **brain,panel:** U4-IA proveedores y cascada IA con conexion fijada ([65ea1e6](https://github.com/Zer0x25/sdk-bot/commit/65ea1e67d18949a2f0fdb8acf5cd097ac6df4a98))
* **brain:** persist factory reset receipts and fence stale writes ([#25](https://github.com/Zer0x25/sdk-bot/issues/25)) ([eb1f477](https://github.com/Zer0x25/sdk-bot/commit/eb1f4778291580b445f42aec3f29a6205ab1792c))
* **gateway:** add isolated Linux reset wipe primitive ([#27](https://github.com/Zer0x25/sdk-bot/issues/27)) ([213e7c7](https://github.com/Zer0x25/sdk-bot/commit/213e7c72a1eb36c6328ef7152ade836c88443108))
* **gateway:** bind Linux reset wipe to inventory and journal ([#28](https://github.com/Zer0x25/sdk-bot/issues/28)) ([7d94277](https://github.com/Zer0x25/sdk-bot/commit/7d94277828093dfcec5317a6224f6d50e9b122b6))
* **gateway:** bind reset wipe to the separate log volume ([#29](https://github.com/Zer0x25/sdk-bot/issues/29)) ([b42085d](https://github.com/Zer0x25/sdk-bot/commit/b42085d0cd4ae2dfcf985cca76ec1a977c8eabe0))
* **gateway:** drain channel producers before reset ([#33](https://github.com/Zer0x25/sdk-bot/issues/33)) ([978a94e](https://github.com/Zer0x25/sdk-bot/commit/978a94e44ba4ff7dd1353bce6c16160fbe40e300))
* **gateway:** drain internal bus requests before reset ([#32](https://github.com/Zer0x25/sdk-bot/issues/32)) ([fea261e](https://github.com/Zer0x25/sdk-bot/commit/fea261e1bdd43209003083bdf298a6d371e0d1c5))
* **gateway:** drain local state writers before reset ([#31](https://github.com/Zer0x25/sdk-bot/issues/31)) ([aadcd72](https://github.com/Zer0x25/sdk-bot/commit/aadcd72b8e0b5bc2d78932bbf80fc4988eeb2299))
* **gateway:** drain message handler before factory reset ([#34](https://github.com/Zer0x25/sdk-bot/issues/34)) ([a96d972](https://github.com/Zer0x25/sdk-bot/commit/a96d972f0a321534f0ebf8913bc3434de8114d03))
* **gateway:** fence legacy process effects during reset ([#35](https://github.com/Zer0x25/sdk-bot/issues/35)) ([4a36fa2](https://github.com/Zer0x25/sdk-bot/commit/4a36fa25cc49e31868520be9b19ab566165f5058))
* **gateway:** inventory effective reset state paths ([#26](https://github.com/Zer0x25/sdk-bot/issues/26)) ([59b8b5f](https://github.com/Zer0x25/sdk-bot/commit/59b8b5f9c97d778bec26caef2cce4195293207e0))
* **gateway:** U4a validated runtime configuration with audit ([725ff05](https://github.com/Zer0x25/sdk-bot/commit/725ff05127f7399dd8847b398b1e17548df6bd19))
* **gateway:** validate durable Brain reset receipts ([#30](https://github.com/Zer0x25/sdk-bot/issues/30)) ([96406b6](https://github.com/Zer0x25/sdk-bot/commit/96406b68a7cc1c3cb3598a16d1943732189f28ad))
* **gateway:** wire dormant runtime reset wipe ([#41](https://github.com/Zer0x25/sdk-bot/issues/41)) ([16f4ad1](https://github.com/Zer0x25/sdk-bot/commit/16f4ad1311f4f21494acb624c654de0ee064bb28))
* **panel:** add configuration settings and presets ([4672ded](https://github.com/Zer0x25/sdk-bot/commit/4672ded260e9b979ee77eb8b4956941e36c28788))
* **panel:** U0+U1 temas claro/oscuro y suite E2E headless ([bf8a8ff](https://github.com/Zer0x25/sdk-bot/commit/bf8a8ffbbc46a5b5b9aeeee35085e1fa625c9b3c))
* **panel:** U2 responsive and accessibility improvements ([e61ea69](https://github.com/Zer0x25/sdk-bot/commit/e61ea69b8f4630f109ef7d894df7feeab425c731))
* persist the reset journal and boot into recovery ([#21](https://github.com/Zer0x25/sdk-bot/issues/21)) ([5b5bed4](https://github.com/Zer0x25/sdk-bot/commit/5b5bed4a554f2ef241d74253ffa39793197e9400))
* **termux:** supervise local brain gateway and panel ([f27fc0b](https://github.com/Zer0x25/sdk-bot/commit/f27fc0b193cbf596f6a91b8c3dee874a8b937e4b))


### Bug Fixes

* **brain,panel:** deadlineMs en las respuestas de mutacion de proveedores ([9eb6a4b](https://github.com/Zer0x25/sdk-bot/commit/9eb6a4b5cc8bfb1e38e1fe8aefe4735a1c45b9e1))
* **gateway:** attempt remaining resource closes after a reset failure ([#24](https://github.com/Zer0x25/sdk-bot/issues/24)) ([d3f76e7](https://github.com/Zer0x25/sdk-bot/commit/d3f76e724fcfb8df41895797dce08888bb18e278))
* **gateway:** dispatch clean reset restart safely ([#42](https://github.com/Zer0x25/sdk-bot/issues/42)) ([5c216c9](https://github.com/Zer0x25/sdk-bot/commit/5c216c9d562a615608d25f311facd0a1470b59b1))
* **gateway:** drain archive retention before reset ([#37](https://github.com/Zer0x25/sdk-bot/issues/37)) ([6296db1](https://github.com/Zer0x25/sdk-bot/commit/6296db17e6875f88f5dc165be29af84fc17d4370))
* **gateway:** drain async sync queue writes on reset ([821c329](https://github.com/Zer0x25/sdk-bot/commit/821c32912f742cfff5a151b0505cbb94e5a9ae12))
* **gateway:** drain Brain health watch on reset ([#40](https://github.com/Zer0x25/sdk-bot/issues/40)) ([511185e](https://github.com/Zer0x25/sdk-bot/commit/511185ef60dcd9cb0d1ae2db9ce2134184e6c1ee))
* **gateway:** drain log writer before reset wipe ([#39](https://github.com/Zer0x25/sdk-bot/issues/39)) ([36b8b1d](https://github.com/Zer0x25/sdk-bot/commit/36b8b1de289ee8536b1e386dc88f1b20b4213965))
* **gateway:** drain remaining archive reset writers ([#38](https://github.com/Zer0x25/sdk-bot/issues/38)) ([7e5fcc4](https://github.com/Zer0x25/sdk-bot/commit/7e5fcc42cf252d918050897a83d1bfcdbd80dd7f))
* **gateway:** exclude reset initiator from its own drain ([#36](https://github.com/Zer0x25/sdk-bot/issues/36)) ([1199e37](https://github.com/Zer0x25/sdk-bot/commit/1199e377469aee88aac2485bea0cca9029b336c9))
* **gateway:** narrow sync queue drain result types ([96306c8](https://github.com/Zer0x25/sdk-bot/commit/96306c8451af99fd19320a2235483ef3f7b31710))
* **gateway:** recover WhatsApp 405 without reconnect loops ([#23](https://github.com/Zer0x25/sdk-bot/issues/23)) ([5544a8f](https://github.com/Zer0x25/sdk-bot/commit/5544a8fdb541305939da5680452f407fc64ca17c))
* **termux:** recover services after device reboot ([def2a22](https://github.com/Zer0x25/sdk-bot/commit/def2a2299f8258770450c658ce835d19e12ada51))
* **termux:** resolve repository path in launch scripts ([e37fd58](https://github.com/Zer0x25/sdk-bot/commit/e37fd5891e0d9175c30e43f9529369b38308b54f))


### Performance Improvements

* **panel:** U3 inbox performance optimizations ([4e9d4e0](https://github.com/Zer0x25/sdk-bot/commit/4e9d4e0861af828374bcee8b75c1195e45ac834d))

## [0.6.2](https://github.com/Zer0x25/sdk-bot/compare/v0.6.1...v0.6.2) (2026-10-22)


### Bug Fixes

* **panel:** keep conversation lists within viewport ([#18](https://github.com/Zer0x25/sdk-bot/issues/18)) ([14a14f0](https://github.com/Zer0x25/sdk-bot/commit/14a14f0a3c39d6f586e3f9ee2a00d35f437484e8))

## [0.6.1](https://github.com/Zer0x25/sdk-bot/compare/v0.6.0...v0.6.1) (2026-10-22)


### Bug Fixes

* **ci:** run Release Please PR checks on first attempt ([#14](https://github.com/Zer0x25/sdk-bot/issues/14)) ([a97c655](https://github.com/Zer0x25/sdk-bot/commit/a97c655808e0d5f9ec614628632b529c528c32aa))

## [0.6.0](https://github.com/Zer0x25/sdk-bot/compare/v0.5.0...v0.6.0) (2026-10-21)


### Features

* add durable conversation control and human inbox actions ([#12](https://github.com/Zer0x25/sdk-bot/issues/12)) ([31f4ab7](https://github.com/Zer0x25/sdk-bot/commit/31f4ab7e7411e83050a38cd8a03f1f71e61bcc3f))
* **inbox:** stream live conversation updates ([cf1a1cd](https://github.com/Zer0x25/sdk-bot/commit/cf1a1cd5025b3309d98a15d33d36871bfb4daa37))
* **inbox:** stream live conversation updates ([ce44c72](https://github.com/Zer0x25/sdk-bot/commit/ce44c72f99559812eb83d88f08f617faa514b6dd))


### Bug Fixes

* **inbox:** fill replay gaps across message pages ([536c4ca](https://github.com/Zer0x25/sdk-bot/commit/536c4cae26fe641af2e5a4281122277584e8e3b7))
* **inbox:** guard stream setup and correct event test ([aaf55c3](https://github.com/Zer0x25/sdk-bot/commit/aaf55c3e229be0e4b309952381893d88d5e45f4c))
* **inbox:** keep live message cache type-safe ([50ae7f8](https://github.com/Zer0x25/sdk-bot/commit/50ae7f893a2d2d94b56e8318df7dbee0eb951b9b))

## [0.5.0](https://github.com/Zer0x25/sdk-bot/compare/v0.4.0...v0.5.0) (2026-10-20)


### Features

* Add /name and /alias commands for manual contact naming in Self-Chat ([0f65973](https://github.com/Zer0x25/sdk-bot/commit/0f659731fa7f5189a1307100519053611d72f46c))
* Add Human Handoff, Anti-Spam De-bounce Queue, and Human Typing Simulation ([81fee2e](https://github.com/Zer0x25/sdk-bot/commit/81fee2e09515d0dd079c09710ba4383a4622621d))
* Add IgnoreList, contacts DB auto-matching, dual Phone/LID metadata, and refactor Gateway & Brain into modular architecture ([3c10be2](https://github.com/Zer0x25/sdk-bot/commit/3c10be2674356f8ed069076a2df16dc185b0ef4e))
* Add makeInMemoryStore for full phone address book sync via /sync command ([6bf73b9](https://github.com/Zer0x25/sdk-bot/commit/6bf73b9260fef310b7fcba09939ab810d870a1bf))
* add multi-bubble human typing simulation (7-10 chars/s) and silent error alerts to Self-Chat ([e03aa38](https://github.com/Zer0x25/sdk-bot/commit/e03aa3812497192a2335cdfde1c058e6512c6826))
* Add reset-session script (npm run reset) for easy full contact re-sync and fix isSelfChat detection ([8274760](https://github.com/Zer0x25/sdk-bot/commit/827476088ffbfdb83ceaef7374999fa3590061e7))
* Add Smart Delta Sync with 24h TTL cache and /sync admin command ([483b9a8](https://github.com/Zer0x25/sdk-bot/commit/483b9a8bbdbf672d9b823ef22e9ed1bb6219f991))
* **brain,stt:** non-blocking async execution, WAL mode and tests ([c366026](https://github.com/Zer0x25/sdk-bot/commit/c366026894e9d3e03a398a062f97aaac125c3525))
* **brain:** Gemini 3.1 Flash Lite como modelo primary por defecto ([4c8f475](https://github.com/Zer0x25/sdk-bot/commit/4c8f475f4eb81edbb4d4c029fbfd68ec52056d26))
* **brain:** tuning centralizado + capa de humanizacion (estilo/temp/top_p) ([f5f32fe](https://github.com/Zer0x25/sdk-bot/commit/f5f32fe0dc128cf7560fb1de11dbf10ca8e5c789))
* build durable conversations platform and operator inbox ([#4](https://github.com/Zer0x25/sdk-bot/issues/4)) ([7526edc](https://github.com/Zer0x25/sdk-bot/commit/7526edcb09d5964bacd68b1e1c07cf2cf5f81dde))
* **comandos:** ayuda contextual — COMMAND_USAGE centralizado + usageOf/syntaxError; todo error de sintaxis responde con el help del comando (/ia /humano /limpiar /ignorar /permitir /quitar /buscar /nombre /update) y validación de target extendida a /ia /humano /limpiar /nombre ([790dee5](https://github.com/Zer0x25/sdk-bot/commit/790dee598c52d558794c947c6105af3bc1bffe41))
* dashboard Brain con estado real (ok/caído/sin llamadas) + ✕ limpiar búsqueda ([844438a](https://github.com/Zer0x25/sdk-bot/commit/844438a54bd987a762dfb6cb32a0a6723ea65610))
* **dashboard:** ampliar métricas operativas ([7a5026e](https://github.com/Zer0x25/sdk-bot/commit/7a5026e0e286a5ea972123dfd5eb50a1f96e20ed))
* **dashboard:** distinguish idle and pairing states ([0d037c6](https://github.com/Zer0x25/sdk-bot/commit/0d037c688c3bd735d26f0fa01b19f20050053c80))
* **debounce & ai:** implement adaptive stochastic debounce, multi-bubble sentence splitting, and 90s provider fallback cascade ([aa3d31c](https://github.com/Zer0x25/sdk-bot/commit/aa3d31c67e20a0ba3a254c0cb42f9b60edc96261))
* **deploy/termux:** backup/restore automático de secretos (~/.sdk-bot-secrets) y update-termux.sh para actualizar sin re-pegar keys ni re-vincular WhatsApp ([7f54fbd](https://github.com/Zer0x25/sdk-bot/commit/7f54fbd08315ea229db4c338a01f575dcd607c9c))
* **deploy:** activar OAuth Google en panel de producción ([d0cdc99](https://github.com/Zer0x25/sdk-bot/commit/d0cdc9994d7456e66593954f143c9c540292d5b8))
* **deploy:** add docker production workflow ([0f8d19b](https://github.com/Zer0x25/sdk-bot/commit/0f8d19b66eb2eaf911a2c8036d3838cb0b01da8e))
* **deploy:** dev.sh para alternar entre instancias manuales (dev) y systemd (prod) sin conflictos de lock ([ff3352d](https://github.com/Zer0x25/sdk-bot/commit/ff3352d16e46c39fb6c98c98be76027280b56b9f))
* **deploy:** exponer panel via Caddy (bot.zer0x.org) en proxy_net ([ab27694](https://github.com/Zer0x25/sdk-bot/commit/ab276945933acc391479ad50822ccb6ac1d9ebba))
* **deploy:** unificación multi-plataforma — deploy/{linux,termux,windows}; setup-termux.sh idempotente (runit + boot), scripts Windows, requirements-termux.txt sin google-generativeai; docs integradas en main ([a662912](https://github.com/Zer0x25/sdk-bot/commit/a662912876ba34b77e5bd9f41bd2ac7fa0253596))
* **dev:** admin-web/status bind leen ADMIN_WEB_HOST/STATUS_HOST (default 127.0.0.1); permite 0.0.0.0 para acceso por Tailscale ([2ede785](https://github.com/Zer0x25/sdk-bot/commit/2ede7858e62cc456071c6e6808b7a1a80f8c6f6f))
* **dev:** dev.sh up/down/status + reset no interactivo + panel reset reconecta en caliente ([990d529](https://github.com/Zer0x25/sdk-bot/commit/990d5299129e543e02c544d60b5d0b64268b05bb))
* Enable syncFullHistory: true in makeWASocket to force complete address book payload from WhatsApp Web ([e1c993a](https://github.com/Zer0x25/sdk-bot/commit/e1c993aa79efd3c7f551a5e1cf345b9e1cb06957))
* expand country detection to Americas & Europe and add native language metadata for AI brain ([f8f6336](https://github.com/Zer0x25/sdk-bot/commit/f8f63367abe5194072646c4818ebe1cb120e9491))
* **F1:** logs rotados (pino-roll + RotatingFileHandler), pool de concurrencia global (máx 3 FIFO), retry 1x transitorio en brain, reconnect con backoff exponencial 2s-60s, índices RAM phone/lid/dígitos y watchdog systemd en deploy/ ([9c6b36f](https://github.com/Zer0x25/sdk-bot/commit/9c6b36fb1983439e624f8e735bbf96165d3d8a86))
* **F2:** seguridad y privacidad — API key opcional en brain (X-API-Key, middleware + bind 127.0.0.1), rate-limit por user_id en /chat y por admin en gateway, sanitización markdown en /buscar y /exportar, fix de downloadMediaMessage (ctx tipo-correcto en Baileys 7) ([070c263](https://github.com/Zer0x25/sdk-bot/commit/070c2631dc7f9ba475e6e592e72531ec66be263b))
* **F3-P7:** JSDoc estricto + typecheck — tsc -p jsconfig.json (checkJs + strictNullChecks) sobre 12 módulos núcleo con // [@ts-check](https://github.com/ts-check). Typedefs compartidos: ContactRecord, SettingsDB/ContactsDB, UserMetadata, CommandDef, GlobalState; errMsg() en logger.js para catches tipados unknown (e.message directo ya no compila). Guards de nullabilidad (targetKey) y estado de settings saneados. Script npm run typecheck + paso en CI gateway. ROADMAP P7 y AGENTS.md actualizados ([55671c6](https://github.com/Zer0x25/sdk-bot/commit/55671c66212a939aca4935383969fc8ba3b49c89))
* **F4-P1/P2:** memoria de conversación persistente en SQLite — brain/memory.py migra de RAM (dict, se perdía al reiniciar) a memory.db con append_exchange incremental, get_history con ventana temporal 24h (sweep por chat + global cada 50 escrituras) y truncado por mensajes (15) y tokens aproximados (2000). Aislamiento multi-bot desde el diseño: columna bot_id + índice (bot_id,user_id,created_at); el gateway envía bot_id = su número (ADMIN_PHONE/LID) en /chat y /reset-memory. 6 tests nuevos (test_memory.py). Verificado en prod: recordó el nombre tras reiniciar el brain; mismo user en bots distintos no comparte memoria; reset aislado por bot ([8e1844b](https://github.com/Zer0x25/sdk-bot/commit/8e1844b194078bf2bf18e47ed35c958133a6946b))
* **F4-P3:** salud y métricas — brain GET /health (uptime, proveedores, rate-limit, stats SQLite, sin API key) + memory.get_db_stats; gateway services/statusServer.js (HTTP local 127.0.0.1:3100, env STATUS_PORT): GET /status (conexión, bot, contactos, contadores, buffers/presencias/inFlight, pool de IA, rate-limiter, memoria) y GET /health; runtime wired en index.js (open/close/reconnecting); unref del cleanup interval para no colgar los tests; 3 tests nuevos. Fix: count(DISTINCT) inválido en SQLite. Docs ROADMAP/AGENTS ([370745e](https://github.com/Zer0x25/sdk-bot/commit/370745eecfb4be23ac0675fee20072b16887b619))
* **F4-P4:** cola persistente de mensajes — si el brain falla con error transitorio, el mensaje del cliente se encola en disco (gateway/queue/pending_messages.jsonl, JSONL, máx 50 items env SDK_MESSAGE_QUEUE_MAX, TTL 24h, persistencia atómica tmp+rename) y se responde cuando el brain vuelve. services/messageQueue.js (enqueue/peek/removeHead/attempts máx 5) + flush en messageHandler (FIFO, respeta chatInFlight y el pool global, pausa 2-5s) disparado por un brain call exitoso (debounce 3s) o timer cada 30s (index.js, unref). processAIChat re-lanza el error en modo fromQueue para no perder mensajes; alerta al admin con throttle 15 min y aviso de encolado. Métrica queue en GET /status. 6 tests (tests/messageQueue.test.js + helper tmpQueue). Verificado en vivo: enqueue→reinicio simulado→dequeue. Docs ROADMAP/AGENTS ([1b8a7c5](https://github.com/Zer0x25/sdk-bot/commit/1b8a7c5ecca2f2ec8ead41c9f0e597c43329f781))
* **F4-P5:** broadcasts y mensajes programados — /broadcast &lt;texto&gt; y /programar &lt;HH:MM&gt; &lt;texto&gt; (hoy si la hora no pasó, si no mañana) con confirmación en 2 pasos (responde 'si'/'cancelar', interceptada en messageHandler antes de la IA); /broadcast cancelar y /broadcast estado. services/broadcastService.js: worker de 1 mensaje/tick (10s en index.js, solo con conexión abierta), límite diario por contacto (env SDK_BROADCAST_DAILY_LIMIT, default 2), persistencia atómica en gateway/broadcast_db.json (env SDK_BROADCAST_DB_PATH) con cursor resume-safe (sending→pending al recargar, crash nunca re-envía), omite ignorados/handoff/no-agenda, notificación al admin al finalizar. Métrica broadcast en GET /status. 7 tests. ROADMAP: multitenant descartado por decisión del admin — queda anotado para futura ampliación del repo. Docs AGENTS ([e73657c](https://github.com/Zer0x25/sdk-bot/commit/e73657cc0a00bc25d97575d83f01a9b998ab3be6))
* **F4-P6:** kill-switch de broadcasts — apagados por defecto, toggle /broadcast on|off persistido en broadcast_db.json (campo enabled), arranque con SDK_BROADCAST_ENABLED=1 (lo setea deploy/linux/sdk-bot-gateway.service). Guards: enqueueBroadcast devuelve null si está apagado, tick no-op, tryConfirm avisa si se apagó entre confirmar y enviar, /programar y /broadcast rechazan; setEnabled(false) cancela pendientes/en curso. Estado visible en /broadcast estado y GET /status. 4 tests nuevos (default off, env on, cancelación al apagar, persistencia tras recarga) + worker tests encienden explícitamente; 11 tests en total. Fix: SDK_BROADCAST_ENABLED se filtraba entre tests (restore no lo borraba). Docs ROADMAP/AGENTS ([d93a34f](https://github.com/Zer0x25/sdk-bot/commit/d93a34f0e866e26e62b8f799db23dce418ba82b3))
* **F6-P1:** panel de administración web opcional — services/adminWebServer.js (consumidor, montado con SDK_ADMIN_WEB_ENABLED=1, hook de 2 líneas en index.js; el motor no cambia sin el env): POST /api/command ejecuta los comandos admin vía commandHandler con sock virtual (texto → bloques, documentos → base64 descargable), GET /api/status reutiliza buildStatus, front estático gateway/admin-web/index.html (tarjetas con polling 10s + terminal). Puerto ADMIN_WEB_PORT default 3200, solo 127.0.0.1. 8 tests. ROADMAP F6-1 marcado, AGENTS.md actualizado ([9d40f3a](https://github.com/Zer0x25/sdk-bot/commit/9d40f3af3dc6d14d4cad2611606c17aa727018c3))
* **F6-P2:** agenda de contactos en el panel web — GET /api/contacts (búsqueda q, filtro por estado, paginación), GET /api/contacts/&lt;key&gt; (detalle), POST /api/contacts/&lt;key&gt;/estado (permitir/ignorar/neutro/handoff vía setNumberState) y /perfil (setContactProfile); consume contactsRepository/stateService sin modificarlos. Front: tabla con búsqueda, filtro, badges y chips de acción + selector de perfil. Verificado en vivo con la agenda real (705 contactos). 6 tests nuevos (71 total). ROADMAP F6-2 marcado ([ddb3397](https://github.com/Zer0x25/sdk-bot/commit/ddb3397a09146ace92dd34bc216e1db264ae7dcf))
* **F6-P2:** contactos con scroll infinito y búsqueda en vivo con debounce ([dc8b3e3](https://github.com/Zer0x25/sdk-bot/commit/dc8b3e31234f10ff657e99519008676f2c17c3d7))
* **F6-P3:** dashboard fichas Brain Running/Stopped/Stand-by + heartbeat + Servicios ([40044b1](https://github.com/Zer0x25/sdk-bot/commit/40044b1c1d85c4ae708dccb7f26a886344642d01))
* **F6-P3:** dashboard fichas interactivas y estados granular ([6d08b87](https://github.com/Zer0x25/sdk-bot/commit/6d08b87aefc74bdcec5a4105d15c7977fb54998a))
* **F6-P3:** logs en vivo por SSE en el panel web — GET /api/logs con seguimiento de rotación/truncación por tamaño+mtime, filtro por componente/nivel e historial (history=0 sin hist, ausente=100 default). Cubre el formato real de pino-roll (gateway.1.log, numero antes de .log) tomando el de mayor mtime como activo, asi funciona aunque el activo este renombrado sin gateway.log. Front: pestana Logs en vivo (Gateway/Brain) con EventSource. 4 tests (rotacion, truncacion, brain override, default-history); npm run check 77/77 verde. ROADMAP F6-3 y F6-tests marcados, AGENTS/ROADMAP corrigen puerto 3201 (3200 lo ocupa sse-bridge). RELEVO.md eliminado. ([d46cdc3](https://github.com/Zer0x25/sdk-bot/commit/d46cdc356e3ccd403c5e5d054e8cc31153fddcc5))
* **F6-P3:** rediseño fichas dashboard - orden y nombres ([30f1106](https://github.com/Zer0x25/sdk-bot/commit/30f11069b192d54833677280777e474d1aa98acc))
* **F6-P4/R4:** pairing y reset desde el panel + sync de agenda completa por chunks ([00037f1](https://github.com/Zer0x25/sdk-bot/commit/00037f12bdb38290422879586e7c7fe31b5a2aab))
* **F6-P4:** panel en pestañas + pairing condicionado a la sesión — fixes QR/session ([10fc9f7](https://github.com/Zer0x25/sdk-bot/commit/10fc9f78d741364a059158c2c5b61072171fc14f))
* **F6-P5:** pestaña de perfiles en el panel web — importar/exportar/editar perfiles SOUL del brain ([420e1c0](https://github.com/Zer0x25/sdk-bot/commit/420e1c0bf53623912640c1819f4c37de3a088b0c))
* **F7:** reset limpio (factory reset) — punto único de borrado + CLI/web/self-chat ([caf25ce](https://github.com/Zer0x25/sdk-bot/commit/caf25ce8e559a20d5622915443dd9a4d94e5faa7))
* **gateway:** add telegram integration and refactor admin services ([1814789](https://github.com/Zer0x25/sdk-bot/commit/18147899abae68a2077f14fd236359ea50435f90))
* **gateway:** controles anti-abuso y anti-cambio de numero en pairing ([db7a119](https://github.com/Zer0x25/sdk-bot/commit/db7a119ba739ba8626bb7ca249ddc4c6fd712ded))
* **gateway:** multi-channel adapter hub architecture, UI pairing fixes, and self-chat detection ([0bbf461](https://github.com/Zer0x25/sdk-bot/commit/0bbf461aa0f50f2eba675e21002f2444cdd6a735))
* **gateway:** Opción B en cambio de número - borrar y re-pair limpio + persistir en settings DB ([27f9fac](https://github.com/Zer0x25/sdk-bot/commit/27f9fac00ab06ebb2c1c9372231daf0beb82cb10))
* **gateway:** simulacion humana + AFK tunables via .env.tuning ([3bf78af](https://github.com/Zer0x25/sdk-bot/commit/3bf78aff0e25d15f9389547a1b63f0ca55781779))
* **handoff:** expiración automática de handoff a las 24 horas hacia estado neutro ([0124eae](https://github.com/Zer0x25/sdk-bot/commit/0124eae791bd30d38680b874f235344c00ced60b))
* Implement Active Presence Check Loop before sending to AI as proposed by user ([2662fd6](https://github.com/Zer0x25/sdk-bot/commit/2662fd6db5269d925238e62e334b6c4a71b3666b))
* implement adaptive debounce timers and enhance concurrency handling ([0fbcbf1](https://github.com/Zer0x25/sdk-bot/commit/0fbcbf144aaac186b4a86187646e9422dc50e853))
* **logs:** boton Limpiar trunca historial real del archivo activo ([a427f3c](https://github.com/Zer0x25/sdk-bot/commit/a427f3ca4cc7a57e2cec64267dca83bd57203b6a))
* **pairing:** friendlier WhatsApp/Telegram pairing flow ([c6dbbf4](https://github.com/Zer0x25/sdk-bot/commit/c6dbbf44d982ab9dd396bb4d96fe363ed8b20ec1))
* **pairing:** unify QR and code pairing state ([b6db95a](https://github.com/Zer0x25/sdk-bot/commit/b6db95a4ae60a025951f28bd94c83bc4b9439456))
* **panel:** botón Encender brain en dashboard + aviso de brain down en pairing ([0410c37](https://github.com/Zer0x25/sdk-bot/commit/0410c37dd336fca5b525b1d99896a9d1e0f1c3ac))
* **panel:** desacoplar panel web en 3er proceso independiente con bus interno y refresh de QR ([1751538](https://github.com/Zer0x25/sdk-bot/commit/17515381741b69a2bd63bb6ec39f9c3ebb443967))
* **panel:** implement status token security, origin validation and tests ([a9196ce](https://github.com/Zer0x25/sdk-bot/commit/a9196ce458370ec3367fc9559ea49b62da80f36b))
* **panel:** login con Google OAuth 2.0 y documentación ([629f793](https://github.com/Zer0x25/sdk-bot/commit/629f793d276d58544165e212fd1c4673f819491a))
* **panel:** OAuth solo en producción; dev queda abierto (mock) ([1fe7585](https://github.com/Zer0x25/sdk-bot/commit/1fe7585c3c016365e563aaef64bc686af12ec9d3))
* **panel:** rename tabs to WhatsApp and Telegram with SVGs ([4f470cf](https://github.com/Zer0x25/sdk-bot/commit/4f470cf7091e8893e72ddb9f4f490ba02ed577ea))
* **perfiles:** comando /perfil eliminar &lt;key&gt; — DELETE /profiles/{key} en brain, brainService.deleteProfileFile(), default protegido, caché invalidada y docs ([b8f4bdf](https://github.com/Zer0x25/sdk-bot/commit/b8f4bdf1d9dd226cd97d52e08e783ecda50b492e))
* **preload:** Opción C — precarga web-like desde store RAM de Baileys (hilo real) ([382efac](https://github.com/Zer0x25/sdk-bot/commit/382efaca2dc28daa15bf2cdae1a68e9f2579725a))
* **preload:** precarga de historial en presencia (Opción A, web-like) ([1f2929c](https://github.com/Zer0x25/sdk-bot/commit/1f2929ce005119d7cca680f9307e72bdee04637a))
* **profiles:** implement modular SOUL profiles, per-contact profile assignment, and /perfil admin command ([fd7d5a7](https://github.com/Zer0x25/sdk-bot/commit/fd7d5a79b7b13d4e8a35d2f72415d44ed7958538))
* **profiles:** move SOUL profiles to editable .md files with WhatsApp export/import workflow ([6b099f2](https://github.com/Zer0x25/sdk-bot/commit/6b099f244df75d914bf766e2ebfda7cb4978ddd8))
* protección de instancia única en brain y gateway (locks PID, --restart, handlers SIGTERM/SIGINT) ([d875bfe](https://github.com/Zer0x25/sdk-bot/commit/d875bfeb784068ae838acba152cb62fe90c7e15a))
* SDK-Bot initial release - WhatsApp Gateway + AI Brain ([a2c3993](https://github.com/Zer0x25/sdk-bot/commit/a2c3993edc14478324403891fe0f9888b889531b))
* **stt:** transcripción local de audios WhatsApp/Telegram (faster-whisper) ([825ac4d](https://github.com/Zer0x25/sdk-bot/commit/825ac4ddd85585726868594ef59db9b95b2420b0))
* **ui:** mejoras móvil y estandarización panel admin ([103e06b](https://github.com/Zer0x25/sdk-bot/commit/103e06be0b5696ffad5960e2bf4fef6176023545))
* **ui:** ventana Logs - salto de linea y categoria en brain ([7a3c130](https://github.com/Zer0x25/sdk-bot/commit/7a3c130ad2364291581f3f5c9c50b56a29bbfe19))
* Upgrade De-bounce Queue to 8s Resettable Inactivity Timer with presence.update composing detection ([289915d](https://github.com/Zer0x25/sdk-bot/commit/289915d196ce4f532cfd0bdd2b9350d151754d11))


### Bug Fixes

* Add strict presence logic gate check in onTimeout and map Baileys presence states across Phone and LID JIDs ([124a46a](https://github.com/Zer0x25/sdk-bot/commit/124a46a00e5927efcc67d2bf7a5ee991f62cdb76))
* **brain:** corrige 2 errores de lint en providers.py (f-string/zip strict) ([7320bb0](https://github.com/Zer0x25/sdk-bot/commit/7320bb03f06c9fc4921f62fe708939a9d58df931))
* **brain:** import de google-genai defensivo (fallback Gemini opcional en Termux) ([50a745c](https://github.com/Zer0x25/sdk-bot/commit/50a745ccaf6deb1e3c82c3b6d6f5702fe4ff5f95))
* **brain:** quitar emoji ℹ️/♻️ que rompia RUF001 en CI ([f5bec60](https://github.com/Zer0x25/sdk-bot/commit/f5bec6054d3590e56c9e72d07d83e75e5ad9cd32))
* Call sock.presenceSubscribe to enable active presence stream (composing/paused) from WhatsApp servers ([468f9f6](https://github.com/Zer0x25/sdk-bot/commit/468f9f698b63c467dc82cab618b186120f032936))
* Check local RAM activePresences state first before triggering WhatsApp socket refresh ([1769dde](https://github.com/Zer0x25/sdk-bot/commit/1769dde71ab40428c65958fe8b70e3e5b0e7f712))
* **ci:** allow release PR checks with configured token ([#5](https://github.com/Zer0x25/sdk-bot/issues/5)) ([69618d4](https://github.com/Zer0x25/sdk-bot/commit/69618d42765985801d73dec52549bd812f4d65ae))
* **ci:** lint gateway — quitar new URL (no-undef) y getPreloadedHistory sin usar ([b49c53e](https://github.com/Zer0x25/sdk-bot/commit/b49c53ebd41c4bf15587287b186885e03744e3bf))
* **ci:** reemplaza install-smoke por dev-smoke y corrige dev.sh up multi-componente ([e4528f9](https://github.com/Zer0x25/sdk-bot/commit/e4528f98d0e1120dd73812f36214579ff56dd61f))
* **comandos:** validador de target en /permitir /ignorar /quitar — rechaza texto basura y &lt;7 dígitos (evitaba 'undefined' en la respuesta y registros inválidos) ([3ecf53c](https://github.com/Zer0x25/sdk-bot/commit/3ecf53cec67019edee5306845168f45ca8785f7c))
* Compatible Baileys v7 contactStore for seamless startup and full /sync support ([50fada9](https://github.com/Zer0x25/sdk-bot/commit/50fada97002ef2504247b48535433b41c3b107e1))
* **contacts:** permitir cambiar estado in-situ y volver al perfil por defecto ([c7d9214](https://github.com/Zer0x25/sdk-bot/commit/c7d9214bb9047b9d494899b889cb6f242290e628))
* **contacts:** soportar acciones infinitivo (permitir/ignorar) en backend y UI ([c586dd2](https://github.com/Zer0x25/sdk-bot/commit/c586dd220a6c25949d16e8f1def8234aa6c39107))
* **deploy:** install.sh arranca los services y detiene instancias manuales; Wants en vez de Requires para no cascadear en restarts del brain ([476f4db](https://github.com/Zer0x25/sdk-bot/commit/476f4db17983721e9e0def7eb5aca0a55b977d8c))
* **deploy:** reasignar puertos prod a rangos PROD segun PORT_ALLOCATION ([f5dc132](https://github.com/Zer0x25/sdk-bot/commit/f5dc1327826478d56623ea40f1d300171692c140))
* desversionar gateway/settings_db.json (privacidad — contiene números de teléfono; AGENTS.md lo exige) y añadirlo a .gitignore ([fc4c034](https://github.com/Zer0x25/sdk-bot/commit/fc4c03411eb59c223e8e917a7a56d0f8602d2a7b))
* Direct De-bounce logic gate to always re-arm 8s timer on physical message arrival and reset residual typing state ([0d01065](https://github.com/Zer0x25/sdk-bot/commit/0d0106598075a46db1e20816296c8cc541d2b802))
* Enable markOnlineOnConnect and send presence to fix WhatsApp dropping composing events ([a977948](https://github.com/Zer0x25/sdk-bot/commit/a9779480c18ed5844e0e0a9d77b94f614c1f62ac))
* F0 bugfixes — serialización de chat (B1), TTL buffers (B2), TTL perfiles (B3), fetchStatus array (B4), chunk respuestas admin (B5) y sanitización bio 422 (B6) ([0cff0ab](https://github.com/Zer0x25/sdk-bot/commit/0cff0abf5147fddc6593bebf75807950da39e1ec))
* **F3:** config.js con rutas de /tmp commitadas por error en 351fa1a (leak de tmpPaths.js) — desde ese commit prod escribía su DB real en /tmp y arrancaba con allowed_all en vez de ignored_all/lucia2. Restauradas rutas __dirname con override por env vars; tmpPaths ahora solo setea SDK_CONTACTS_DB_PATH/SDK_SETTINGS_DB_PATH y nunca reescribe el fuente ([804f35f](https://github.com/Zer0x25/sdk-bot/commit/804f35f71183b6e0322822df80b046c558cff92f))
* **F4-P1:** orden de mensajes por id en vez de created_at — los timestamps float podían colisionar en el mismo tick y mezclar el orden user/assistant de intercambios adyacentes (falló en CI, no local). ORDER BY id = orden de inserción garantizado; created_at solo filtra la ventana de 24h ([d96cd31](https://github.com/Zer0x25/sdk-bot/commit/d96cd31da38de55d68980f9930e9a25ce36c5818))
* **F4-P6/F2:** defaults seguros de deploy — el unit systemd ya no setea SDK_BROADCAST_ENABLED (broadcasts OFF por defecto, el admin los enciende con /broadcast on); globalMode default en deploy fresco pasa de allowed_all a ignored_all (db.js/config.js, nadie habla con el bot hasta que el admin permita); lo persistido siempre manda. 2 tests nuevos en tests/db.test.js (65 total). Docs AGENTS/ROADMAP actualizadas ([93e1030](https://github.com/Zer0x25/sdk-bot/commit/93e1030fcc4ce65d6c95189470a386fb42e309d7))
* **F7:** recrear dirs de logs tras factory reset ([c054d8e](https://github.com/Zer0x25/sdk-bot/commit/c054d8e9e0cfade5541a4ccf0c06d6481ab34d46))
* **gateway:** BRAIN_API_BASE lee env (sanea hardcodeo R7); default :8000 preservado, dev usa :5100 ([b26384e](https://github.com/Zer0x25/sdk-bot/commit/b26384ed80fe48fec31f9c7ce5243f5f3e6ac19a))
* **gateway:** corregir lint no-useless-assignment en handler de reconexion ([277e4b5](https://github.com/Zer0x25/sdk-bot/commit/277e4b5d39e3354ab50fa9fbf795051838b5878e))
* **gateway:** corrige bug factory-reset (ctx.sock-&gt;ctx.adapter) y limpia código muerto ([89ec31a](https://github.com/Zer0x25/sdk-bot/commit/89ec31a62ee8379f61b20d23facaa4883a269145))
* **gateway:** descartar sesion a medias al conectar (evita 401 loggedOut en arranque) ([4ff010a](https://github.com/Zer0x25/sdk-bot/commit/4ff010a29dd1da7809243885d1a68422c8aa8131))
* **gateway:** en desvinculación desde móvil no borrar creds (re-pair mismo número = todo igual) ([d535364](https://github.com/Zer0x25/sdk-bot/commit/d53536466a0d0e4e58446c5946d51502ca8c128d))
* **gateway:** evitar 515 Stream Errored en pairing (syncFullHistory off + browser/version + no cortar socket) ([826b610](https://github.com/Zer0x25/sdk-bot/commit/826b610fe1ba42987969a9c34d5f36065e5adae4))
* **gateway:** loguear razon real de connection.close en WhatsApp (statusCode/err) ([a7ccff5](https://github.com/Zer0x25/sdk-bot/commit/a7ccff55da38c257fbdb6a2b28ff201c683845b5))
* **gateway:** quitar version inventada que causaba 405 en handshake (sin QR) ([bf46308](https://github.com/Zer0x25/sdk-bot/commit/bf46308d9f3b9b4963a336284d4479d11824e270))
* **gateway:** reabrir ventana QR en /qr/refresh para que el panel reciba el QR en standby ([4ed993d](https://github.com/Zer0x25/sdk-bot/commit/4ed993d73f9ee837ac7437675d31ff568629fc03))
* **gateway:** reconectar tras primer intento de pairing fallido (515/401 transitorio) ([c775e81](https://github.com/Zer0x25/sdk-bot/commit/c775e8125755b9ec381b9555d343ea2e6d81ec7a))
* **gateway:** resolve telegram logger, typecheck errors and message routing ([2b54009](https://github.com/Zer0x25/sdk-bot/commit/2b540093b2ccf4c7e8b88ea9df3589f7b09fe173))
* **gateway:** restaurar syncFullHistory y proteger socket durante pairing (515) ([1ea8d6d](https://github.com/Zer0x25/sdk-bot/commit/1ea8d6dc5a84e18b257404d1d6cef46e7fb59ba8))
* **gateway:** standby sin pairing en vez de bucle de reconexion ([a9e4783](https://github.com/Zer0x25/sdk-bot/commit/a9e47834b515100a8cf5e704ddde15bfdfd9835b))
* **gateway:** unref registerSentMessage timer and clean up unused variable warnings ([51f2635](https://github.com/Zer0x25/sdk-bot/commit/51f2635e4ee475b4ee52b16d75b446a2def30d39))
* Implement bulkUpsertContactsMetadata for high performance and wrap sock.sendMessage in try/catch to prevent Connection Closed crashes ([d31827b](https://github.com/Zer0x25/sdk-bot/commit/d31827b62d3038c06e517b00378ba9638daf23a8))
* Implement Typing TTL (4.5s) and Safety Timeout (12s) to prevent stuck messages when client regrets typing ([690747f](https://github.com/Zer0x25/sdk-bot/commit/690747f34868ad04be756d30b3e50c284c2b209a))
* **logs:** detectar re-escritura a igual tamaño por mtime en tail SSE ([ce0ca08](https://github.com/Zer0x25/sdk-bot/commit/ce0ca083609c2732e0b8e4cf8c072d6879402a43))
* **logs:** resolve active log file for deletion and unref timers ([5380cc5](https://github.com/Zer0x25/sdk-bot/commit/5380cc5f8ea64ee0dae9ebbc4de7d4a0399009e5))
* **logs:** SSE no recarga historial en reescritura a igual tamaño ([9f8c0c7](https://github.com/Zer0x25/sdk-bot/commit/9f8c0c7f57cb0d6f16b74d6044273a32747001df))
* **pairing:** complete WhatsApp link when phone accepts mid-stream close ([24ef62c](https://github.com/Zer0x25/sdk-bot/commit/24ef62c65191f93e99c279ab595c618ce437c0dc))
* **pairing:** descartar QR obsoletos en el panel ([3024170](https://github.com/Zer0x25/sdk-bot/commit/3024170f7e88d73e05fb6e2584346a710f7a9351))
* **pairing:** no confundir socket QR con sesion vinculada ([3ee7b74](https://github.com/Zer0x25/sdk-bot/commit/3ee7b742c32da4942b24ef1f0b69c021c8ff4f1a))
* **pairing:** no relanzar gateway si el servicio ya está activo (evita matar el QR) ([919da00](https://github.com/Zer0x25/sdk-bot/commit/919da00978177ce995e13f5a9c1d9701b3948509))
* **pairing:** reopen QR window on explicit refresh (button produced no image) ([ebe470b](https://github.com/Zer0x25/sdk-bot/commit/ebe470b514a417417ef6718396cc32814e81cc27))
* **panel:** cookie de estado OAuth en SameSite=None para sobrevivir redirect de Google ([babe7b4](https://github.com/Zer0x25/sdk-bot/commit/babe7b49fb023dadc018ad96baa175e8a86beeeb))
* **panel:** corregir errores de lint/typecheck que ponían el CI en rojo ([d50db9e](https://github.com/Zer0x25/sdk-bot/commit/d50db9e880d231938c0732d98f7902d10de9047d))
* **panel:** forzar redirect_uri OAuth a la URL pública canónica ([379499c](https://github.com/Zer0x25/sdk-bot/commit/379499c621e9e19e7c2c1733adc8893de3a3a841))
* **panel:** incorporar rutas de contactos, perfiles y stream SSE de logs al bus interno ([6325223](https://github.com/Zer0x25/sdk-bot/commit/6325223d274fb36845d781c05a9a06d217fee1c0))
* **panel:** preservar query strings y headers en proxy al bus interno ([156a9af](https://github.com/Zer0x25/sdk-bot/commit/156a9afe7ce78f26bc96a7d6cce6ddf2c026d715))
* **panel:** sesión OAuth en SameSite=Lax; state server-side ([f7719d8](https://github.com/Zer0x25/sdk-bot/commit/f7719d87423f903ddcdd25bc8dd3ef88f6a356bc))
* **panel:** sesión persistente con Max-Age además de Expires ([b639b63](https://github.com/Zer0x25/sdk-bot/commit/b639b638c3cfeb6bb489fc248fbdcada747f2303))
* **preload:** usar logPresencia.info en debug de precarga (craseba throw) ([d0bc185](https://github.com/Zer0x25/sdk-bot/commit/d0bc18542a35101c8fa1c0e2feb2a209a3312f9e))
* Refine 8s De-bounce timer to start only after client stops typing and postpones while actively composing ([c363be6](https://github.com/Zer0x25/sdk-bot/commit/c363be6bb0d4807d03ab9412645a3d18444b0ef0))
* **release:** publish releases after approval ([#9](https://github.com/Zer0x25/sdk-bot/issues/9)) ([ce9384b](https://github.com/Zer0x25/sdk-bot/commit/ce9384b89a701c76f2a688b9d77d7a11392e2078))
* Renew Safety Timeout dynamically during active typing so slow typists are never cut off ([e9b8d37](https://github.com/Zer0x25/sdk-bot/commit/e9b8d37c0ee6694bb8ffdd489bf40dba84790c07))
* Resolve Phone and LID dual candidate IDs in getCandidateIdsForPresence for bulletproof Baileys presence tracking ([f744c20](https://github.com/Zer0x25/sdk-bot/commit/f744c205c18199d3c8c32c0cc9db3deab0bb23fc))
* **sdk-bot:** evitar crash-loop por lock en contenedores PID 1 ([228b12e](https://github.com/Zer0x25/sdk-bot/commit/228b12e355dedcda820165b188430106e5c261e2))
* **sdk-bot:** evitar duplicados y completar instalador ([0f0a5a3](https://github.com/Zer0x25/sdk-bot/commit/0f0a5a317515b637c62505797aa8af0bc197000a))
* **sync:** exportar CHUNK_SIZE en messageSyncQueue (simetría con agenda) ([d654664](https://github.com/Zer0x25/sdk-bot/commit/d6546647decd0f658b021eeb3b479727073602c8))
* **sync:** procesar historial de mensajes por chunks (mismo patrón que agenda) ([9002307](https://github.com/Zer0x25/sdk-bot/commit/9002307cb3c24394a959f9bfd79a5bdc645e1803))
* **tests:** prevent test runner hanging on telegram poller and infinite SSE ([e1ceca4](https://github.com/Zer0x25/sdk-bot/commit/e1ceca424ff2dc413bc8cff273a56b35570d2a04))
* **ui-movil:** pestaña Contactos optimizada para movil ([6c30a27](https://github.com/Zer0x25/sdk-bot/commit/6c30a274a68cee164382ddd4f71d71b179682f4b))
* **ui-movil:** scroll horizontal pestañas y wrap toolbar perfiles ([62eb765](https://github.com/Zer0x25/sdk-bot/commit/62eb76530d56f26f7bd3d16604ec23255c16829a))


### Performance Improvements

* **sync:** bajar CHUNK_SIZE 300→100 en colas de agenda y mensajes ([bbfd53f](https://github.com/Zer0x25/sdk-bot/commit/bbfd53f930dc91d9d2bec232668529eba201978c))

## [0.4.0](https://github.com/Zer0x25/sdk-bot/compare/v0.3.0...v0.4.0) (2026-10-20)


### Features

* Add /name and /alias commands for manual contact naming in Self-Chat ([0f65973](https://github.com/Zer0x25/sdk-bot/commit/0f659731fa7f5189a1307100519053611d72f46c))
* Add Human Handoff, Anti-Spam De-bounce Queue, and Human Typing Simulation ([81fee2e](https://github.com/Zer0x25/sdk-bot/commit/81fee2e09515d0dd079c09710ba4383a4622621d))
* Add IgnoreList, contacts DB auto-matching, dual Phone/LID metadata, and refactor Gateway & Brain into modular architecture ([3c10be2](https://github.com/Zer0x25/sdk-bot/commit/3c10be2674356f8ed069076a2df16dc185b0ef4e))
* Add makeInMemoryStore for full phone address book sync via /sync command ([6bf73b9](https://github.com/Zer0x25/sdk-bot/commit/6bf73b9260fef310b7fcba09939ab810d870a1bf))
* add multi-bubble human typing simulation (7-10 chars/s) and silent error alerts to Self-Chat ([e03aa38](https://github.com/Zer0x25/sdk-bot/commit/e03aa3812497192a2335cdfde1c058e6512c6826))
* Add reset-session script (npm run reset) for easy full contact re-sync and fix isSelfChat detection ([8274760](https://github.com/Zer0x25/sdk-bot/commit/827476088ffbfdb83ceaef7374999fa3590061e7))
* Add Smart Delta Sync with 24h TTL cache and /sync admin command ([483b9a8](https://github.com/Zer0x25/sdk-bot/commit/483b9a8bbdbf672d9b823ef22e9ed1bb6219f991))
* **brain,stt:** non-blocking async execution, WAL mode and tests ([c366026](https://github.com/Zer0x25/sdk-bot/commit/c366026894e9d3e03a398a062f97aaac125c3525))
* **brain:** Gemini 3.1 Flash Lite como modelo primary por defecto ([4c8f475](https://github.com/Zer0x25/sdk-bot/commit/4c8f475f4eb81edbb4d4c029fbfd68ec52056d26))
* **brain:** tuning centralizado + capa de humanizacion (estilo/temp/top_p) ([f5f32fe](https://github.com/Zer0x25/sdk-bot/commit/f5f32fe0dc128cf7560fb1de11dbf10ca8e5c789))
* build durable conversations platform and operator inbox ([#4](https://github.com/Zer0x25/sdk-bot/issues/4)) ([7526edc](https://github.com/Zer0x25/sdk-bot/commit/7526edcb09d5964bacd68b1e1c07cf2cf5f81dde))
* **comandos:** ayuda contextual — COMMAND_USAGE centralizado + usageOf/syntaxError; todo error de sintaxis responde con el help del comando (/ia /humano /limpiar /ignorar /permitir /quitar /buscar /nombre /update) y validación de target extendida a /ia /humano /limpiar /nombre ([790dee5](https://github.com/Zer0x25/sdk-bot/commit/790dee598c52d558794c947c6105af3bc1bffe41))
* dashboard Brain con estado real (ok/caído/sin llamadas) + ✕ limpiar búsqueda ([844438a](https://github.com/Zer0x25/sdk-bot/commit/844438a54bd987a762dfb6cb32a0a6723ea65610))
* **dashboard:** ampliar métricas operativas ([7a5026e](https://github.com/Zer0x25/sdk-bot/commit/7a5026e0e286a5ea972123dfd5eb50a1f96e20ed))
* **dashboard:** distinguish idle and pairing states ([0d037c6](https://github.com/Zer0x25/sdk-bot/commit/0d037c688c3bd735d26f0fa01b19f20050053c80))
* **debounce & ai:** implement adaptive stochastic debounce, multi-bubble sentence splitting, and 90s provider fallback cascade ([aa3d31c](https://github.com/Zer0x25/sdk-bot/commit/aa3d31c67e20a0ba3a254c0cb42f9b60edc96261))
* **deploy/termux:** backup/restore automático de secretos (~/.sdk-bot-secrets) y update-termux.sh para actualizar sin re-pegar keys ni re-vincular WhatsApp ([7f54fbd](https://github.com/Zer0x25/sdk-bot/commit/7f54fbd08315ea229db4c338a01f575dcd607c9c))
* **deploy:** activar OAuth Google en panel de producción ([d0cdc99](https://github.com/Zer0x25/sdk-bot/commit/d0cdc9994d7456e66593954f143c9c540292d5b8))
* **deploy:** add docker production workflow ([0f8d19b](https://github.com/Zer0x25/sdk-bot/commit/0f8d19b66eb2eaf911a2c8036d3838cb0b01da8e))
* **deploy:** dev.sh para alternar entre instancias manuales (dev) y systemd (prod) sin conflictos de lock ([ff3352d](https://github.com/Zer0x25/sdk-bot/commit/ff3352d16e46c39fb6c98c98be76027280b56b9f))
* **deploy:** exponer panel via Caddy (bot.zer0x.org) en proxy_net ([ab27694](https://github.com/Zer0x25/sdk-bot/commit/ab276945933acc391479ad50822ccb6ac1d9ebba))
* **deploy:** unificación multi-plataforma — deploy/{linux,termux,windows}; setup-termux.sh idempotente (runit + boot), scripts Windows, requirements-termux.txt sin google-generativeai; docs integradas en main ([a662912](https://github.com/Zer0x25/sdk-bot/commit/a662912876ba34b77e5bd9f41bd2ac7fa0253596))
* **dev:** admin-web/status bind leen ADMIN_WEB_HOST/STATUS_HOST (default 127.0.0.1); permite 0.0.0.0 para acceso por Tailscale ([2ede785](https://github.com/Zer0x25/sdk-bot/commit/2ede7858e62cc456071c6e6808b7a1a80f8c6f6f))
* **dev:** dev.sh up/down/status + reset no interactivo + panel reset reconecta en caliente ([990d529](https://github.com/Zer0x25/sdk-bot/commit/990d5299129e543e02c544d60b5d0b64268b05bb))
* Enable syncFullHistory: true in makeWASocket to force complete address book payload from WhatsApp Web ([e1c993a](https://github.com/Zer0x25/sdk-bot/commit/e1c993aa79efd3c7f551a5e1cf345b9e1cb06957))
* expand country detection to Americas & Europe and add native language metadata for AI brain ([f8f6336](https://github.com/Zer0x25/sdk-bot/commit/f8f63367abe5194072646c4818ebe1cb120e9491))
* **F1:** logs rotados (pino-roll + RotatingFileHandler), pool de concurrencia global (máx 3 FIFO), retry 1x transitorio en brain, reconnect con backoff exponencial 2s-60s, índices RAM phone/lid/dígitos y watchdog systemd en deploy/ ([9c6b36f](https://github.com/Zer0x25/sdk-bot/commit/9c6b36fb1983439e624f8e735bbf96165d3d8a86))
* **F2:** seguridad y privacidad — API key opcional en brain (X-API-Key, middleware + bind 127.0.0.1), rate-limit por user_id en /chat y por admin en gateway, sanitización markdown en /buscar y /exportar, fix de downloadMediaMessage (ctx tipo-correcto en Baileys 7) ([070c263](https://github.com/Zer0x25/sdk-bot/commit/070c2631dc7f9ba475e6e592e72531ec66be263b))
* **F3-P7:** JSDoc estricto + typecheck — tsc -p jsconfig.json (checkJs + strictNullChecks) sobre 12 módulos núcleo con // [@ts-check](https://github.com/ts-check). Typedefs compartidos: ContactRecord, SettingsDB/ContactsDB, UserMetadata, CommandDef, GlobalState; errMsg() en logger.js para catches tipados unknown (e.message directo ya no compila). Guards de nullabilidad (targetKey) y estado de settings saneados. Script npm run typecheck + paso en CI gateway. ROADMAP P7 y AGENTS.md actualizados ([55671c6](https://github.com/Zer0x25/sdk-bot/commit/55671c66212a939aca4935383969fc8ba3b49c89))
* **F4-P1/P2:** memoria de conversación persistente en SQLite — brain/memory.py migra de RAM (dict, se perdía al reiniciar) a memory.db con append_exchange incremental, get_history con ventana temporal 24h (sweep por chat + global cada 50 escrituras) y truncado por mensajes (15) y tokens aproximados (2000). Aislamiento multi-bot desde el diseño: columna bot_id + índice (bot_id,user_id,created_at); el gateway envía bot_id = su número (ADMIN_PHONE/LID) en /chat y /reset-memory. 6 tests nuevos (test_memory.py). Verificado en prod: recordó el nombre tras reiniciar el brain; mismo user en bots distintos no comparte memoria; reset aislado por bot ([8e1844b](https://github.com/Zer0x25/sdk-bot/commit/8e1844b194078bf2bf18e47ed35c958133a6946b))
* **F4-P3:** salud y métricas — brain GET /health (uptime, proveedores, rate-limit, stats SQLite, sin API key) + memory.get_db_stats; gateway services/statusServer.js (HTTP local 127.0.0.1:3100, env STATUS_PORT): GET /status (conexión, bot, contactos, contadores, buffers/presencias/inFlight, pool de IA, rate-limiter, memoria) y GET /health; runtime wired en index.js (open/close/reconnecting); unref del cleanup interval para no colgar los tests; 3 tests nuevos. Fix: count(DISTINCT) inválido en SQLite. Docs ROADMAP/AGENTS ([370745e](https://github.com/Zer0x25/sdk-bot/commit/370745eecfb4be23ac0675fee20072b16887b619))
* **F4-P4:** cola persistente de mensajes — si el brain falla con error transitorio, el mensaje del cliente se encola en disco (gateway/queue/pending_messages.jsonl, JSONL, máx 50 items env SDK_MESSAGE_QUEUE_MAX, TTL 24h, persistencia atómica tmp+rename) y se responde cuando el brain vuelve. services/messageQueue.js (enqueue/peek/removeHead/attempts máx 5) + flush en messageHandler (FIFO, respeta chatInFlight y el pool global, pausa 2-5s) disparado por un brain call exitoso (debounce 3s) o timer cada 30s (index.js, unref). processAIChat re-lanza el error en modo fromQueue para no perder mensajes; alerta al admin con throttle 15 min y aviso de encolado. Métrica queue en GET /status. 6 tests (tests/messageQueue.test.js + helper tmpQueue). Verificado en vivo: enqueue→reinicio simulado→dequeue. Docs ROADMAP/AGENTS ([1b8a7c5](https://github.com/Zer0x25/sdk-bot/commit/1b8a7c5ecca2f2ec8ead41c9f0e597c43329f781))
* **F4-P5:** broadcasts y mensajes programados — /broadcast &lt;texto&gt; y /programar &lt;HH:MM&gt; &lt;texto&gt; (hoy si la hora no pasó, si no mañana) con confirmación en 2 pasos (responde 'si'/'cancelar', interceptada en messageHandler antes de la IA); /broadcast cancelar y /broadcast estado. services/broadcastService.js: worker de 1 mensaje/tick (10s en index.js, solo con conexión abierta), límite diario por contacto (env SDK_BROADCAST_DAILY_LIMIT, default 2), persistencia atómica en gateway/broadcast_db.json (env SDK_BROADCAST_DB_PATH) con cursor resume-safe (sending→pending al recargar, crash nunca re-envía), omite ignorados/handoff/no-agenda, notificación al admin al finalizar. Métrica broadcast en GET /status. 7 tests. ROADMAP: multitenant descartado por decisión del admin — queda anotado para futura ampliación del repo. Docs AGENTS ([e73657c](https://github.com/Zer0x25/sdk-bot/commit/e73657cc0a00bc25d97575d83f01a9b998ab3be6))
* **F4-P6:** kill-switch de broadcasts — apagados por defecto, toggle /broadcast on|off persistido en broadcast_db.json (campo enabled), arranque con SDK_BROADCAST_ENABLED=1 (lo setea deploy/linux/sdk-bot-gateway.service). Guards: enqueueBroadcast devuelve null si está apagado, tick no-op, tryConfirm avisa si se apagó entre confirmar y enviar, /programar y /broadcast rechazan; setEnabled(false) cancela pendientes/en curso. Estado visible en /broadcast estado y GET /status. 4 tests nuevos (default off, env on, cancelación al apagar, persistencia tras recarga) + worker tests encienden explícitamente; 11 tests en total. Fix: SDK_BROADCAST_ENABLED se filtraba entre tests (restore no lo borraba). Docs ROADMAP/AGENTS ([d93a34f](https://github.com/Zer0x25/sdk-bot/commit/d93a34f0e866e26e62b8f799db23dce418ba82b3))
* **F6-P1:** panel de administración web opcional — services/adminWebServer.js (consumidor, montado con SDK_ADMIN_WEB_ENABLED=1, hook de 2 líneas en index.js; el motor no cambia sin el env): POST /api/command ejecuta los comandos admin vía commandHandler con sock virtual (texto → bloques, documentos → base64 descargable), GET /api/status reutiliza buildStatus, front estático gateway/admin-web/index.html (tarjetas con polling 10s + terminal). Puerto ADMIN_WEB_PORT default 3200, solo 127.0.0.1. 8 tests. ROADMAP F6-1 marcado, AGENTS.md actualizado ([9d40f3a](https://github.com/Zer0x25/sdk-bot/commit/9d40f3af3dc6d14d4cad2611606c17aa727018c3))
* **F6-P2:** agenda de contactos en el panel web — GET /api/contacts (búsqueda q, filtro por estado, paginación), GET /api/contacts/&lt;key&gt; (detalle), POST /api/contacts/&lt;key&gt;/estado (permitir/ignorar/neutro/handoff vía setNumberState) y /perfil (setContactProfile); consume contactsRepository/stateService sin modificarlos. Front: tabla con búsqueda, filtro, badges y chips de acción + selector de perfil. Verificado en vivo con la agenda real (705 contactos). 6 tests nuevos (71 total). ROADMAP F6-2 marcado ([ddb3397](https://github.com/Zer0x25/sdk-bot/commit/ddb3397a09146ace92dd34bc216e1db264ae7dcf))
* **F6-P2:** contactos con scroll infinito y búsqueda en vivo con debounce ([dc8b3e3](https://github.com/Zer0x25/sdk-bot/commit/dc8b3e31234f10ff657e99519008676f2c17c3d7))
* **F6-P3:** dashboard fichas Brain Running/Stopped/Stand-by + heartbeat + Servicios ([40044b1](https://github.com/Zer0x25/sdk-bot/commit/40044b1c1d85c4ae708dccb7f26a886344642d01))
* **F6-P3:** dashboard fichas interactivas y estados granular ([6d08b87](https://github.com/Zer0x25/sdk-bot/commit/6d08b87aefc74bdcec5a4105d15c7977fb54998a))
* **F6-P3:** logs en vivo por SSE en el panel web — GET /api/logs con seguimiento de rotación/truncación por tamaño+mtime, filtro por componente/nivel e historial (history=0 sin hist, ausente=100 default). Cubre el formato real de pino-roll (gateway.1.log, numero antes de .log) tomando el de mayor mtime como activo, asi funciona aunque el activo este renombrado sin gateway.log. Front: pestana Logs en vivo (Gateway/Brain) con EventSource. 4 tests (rotacion, truncacion, brain override, default-history); npm run check 77/77 verde. ROADMAP F6-3 y F6-tests marcados, AGENTS/ROADMAP corrigen puerto 3201 (3200 lo ocupa sse-bridge). RELEVO.md eliminado. ([d46cdc3](https://github.com/Zer0x25/sdk-bot/commit/d46cdc356e3ccd403c5e5d054e8cc31153fddcc5))
* **F6-P3:** rediseño fichas dashboard - orden y nombres ([30f1106](https://github.com/Zer0x25/sdk-bot/commit/30f11069b192d54833677280777e474d1aa98acc))
* **F6-P4/R4:** pairing y reset desde el panel + sync de agenda completa por chunks ([00037f1](https://github.com/Zer0x25/sdk-bot/commit/00037f12bdb38290422879586e7c7fe31b5a2aab))
* **F6-P4:** panel en pestañas + pairing condicionado a la sesión — fixes QR/session ([10fc9f7](https://github.com/Zer0x25/sdk-bot/commit/10fc9f78d741364a059158c2c5b61072171fc14f))
* **F6-P5:** pestaña de perfiles en el panel web — importar/exportar/editar perfiles SOUL del brain ([420e1c0](https://github.com/Zer0x25/sdk-bot/commit/420e1c0bf53623912640c1819f4c37de3a088b0c))
* **F7:** reset limpio (factory reset) — punto único de borrado + CLI/web/self-chat ([caf25ce](https://github.com/Zer0x25/sdk-bot/commit/caf25ce8e559a20d5622915443dd9a4d94e5faa7))
* **gateway:** add telegram integration and refactor admin services ([1814789](https://github.com/Zer0x25/sdk-bot/commit/18147899abae68a2077f14fd236359ea50435f90))
* **gateway:** controles anti-abuso y anti-cambio de numero en pairing ([db7a119](https://github.com/Zer0x25/sdk-bot/commit/db7a119ba739ba8626bb7ca249ddc4c6fd712ded))
* **gateway:** multi-channel adapter hub architecture, UI pairing fixes, and self-chat detection ([0bbf461](https://github.com/Zer0x25/sdk-bot/commit/0bbf461aa0f50f2eba675e21002f2444cdd6a735))
* **gateway:** Opción B en cambio de número - borrar y re-pair limpio + persistir en settings DB ([27f9fac](https://github.com/Zer0x25/sdk-bot/commit/27f9fac00ab06ebb2c1c9372231daf0beb82cb10))
* **gateway:** simulacion humana + AFK tunables via .env.tuning ([3bf78af](https://github.com/Zer0x25/sdk-bot/commit/3bf78aff0e25d15f9389547a1b63f0ca55781779))
* **handoff:** expiración automática de handoff a las 24 horas hacia estado neutro ([0124eae](https://github.com/Zer0x25/sdk-bot/commit/0124eae791bd30d38680b874f235344c00ced60b))
* Implement Active Presence Check Loop before sending to AI as proposed by user ([2662fd6](https://github.com/Zer0x25/sdk-bot/commit/2662fd6db5269d925238e62e334b6c4a71b3666b))
* implement adaptive debounce timers and enhance concurrency handling ([0fbcbf1](https://github.com/Zer0x25/sdk-bot/commit/0fbcbf144aaac186b4a86187646e9422dc50e853))
* **logs:** boton Limpiar trunca historial real del archivo activo ([a427f3c](https://github.com/Zer0x25/sdk-bot/commit/a427f3ca4cc7a57e2cec64267dca83bd57203b6a))
* **pairing:** friendlier WhatsApp/Telegram pairing flow ([c6dbbf4](https://github.com/Zer0x25/sdk-bot/commit/c6dbbf44d982ab9dd396bb4d96fe363ed8b20ec1))
* **pairing:** unify QR and code pairing state ([b6db95a](https://github.com/Zer0x25/sdk-bot/commit/b6db95a4ae60a025951f28bd94c83bc4b9439456))
* **panel:** botón Encender brain en dashboard + aviso de brain down en pairing ([0410c37](https://github.com/Zer0x25/sdk-bot/commit/0410c37dd336fca5b525b1d99896a9d1e0f1c3ac))
* **panel:** desacoplar panel web en 3er proceso independiente con bus interno y refresh de QR ([1751538](https://github.com/Zer0x25/sdk-bot/commit/17515381741b69a2bd63bb6ec39f9c3ebb443967))
* **panel:** implement status token security, origin validation and tests ([a9196ce](https://github.com/Zer0x25/sdk-bot/commit/a9196ce458370ec3367fc9559ea49b62da80f36b))
* **panel:** login con Google OAuth 2.0 y documentación ([629f793](https://github.com/Zer0x25/sdk-bot/commit/629f793d276d58544165e212fd1c4673f819491a))
* **panel:** OAuth solo en producción; dev queda abierto (mock) ([1fe7585](https://github.com/Zer0x25/sdk-bot/commit/1fe7585c3c016365e563aaef64bc686af12ec9d3))
* **panel:** rename tabs to WhatsApp and Telegram with SVGs ([4f470cf](https://github.com/Zer0x25/sdk-bot/commit/4f470cf7091e8893e72ddb9f4f490ba02ed577ea))
* **perfiles:** comando /perfil eliminar &lt;key&gt; — DELETE /profiles/{key} en brain, brainService.deleteProfileFile(), default protegido, caché invalidada y docs ([b8f4bdf](https://github.com/Zer0x25/sdk-bot/commit/b8f4bdf1d9dd226cd97d52e08e783ecda50b492e))
* **preload:** Opción C — precarga web-like desde store RAM de Baileys (hilo real) ([382efac](https://github.com/Zer0x25/sdk-bot/commit/382efaca2dc28daa15bf2cdae1a68e9f2579725a))
* **preload:** precarga de historial en presencia (Opción A, web-like) ([1f2929c](https://github.com/Zer0x25/sdk-bot/commit/1f2929ce005119d7cca680f9307e72bdee04637a))
* **profiles:** implement modular SOUL profiles, per-contact profile assignment, and /perfil admin command ([fd7d5a7](https://github.com/Zer0x25/sdk-bot/commit/fd7d5a79b7b13d4e8a35d2f72415d44ed7958538))
* **profiles:** move SOUL profiles to editable .md files with WhatsApp export/import workflow ([6b099f2](https://github.com/Zer0x25/sdk-bot/commit/6b099f244df75d914bf766e2ebfda7cb4978ddd8))
* protección de instancia única en brain y gateway (locks PID, --restart, handlers SIGTERM/SIGINT) ([d875bfe](https://github.com/Zer0x25/sdk-bot/commit/d875bfeb784068ae838acba152cb62fe90c7e15a))
* SDK-Bot initial release - WhatsApp Gateway + AI Brain ([a2c3993](https://github.com/Zer0x25/sdk-bot/commit/a2c3993edc14478324403891fe0f9888b889531b))
* **stt:** transcripción local de audios WhatsApp/Telegram (faster-whisper) ([825ac4d](https://github.com/Zer0x25/sdk-bot/commit/825ac4ddd85585726868594ef59db9b95b2420b0))
* **ui:** mejoras móvil y estandarización panel admin ([103e06b](https://github.com/Zer0x25/sdk-bot/commit/103e06be0b5696ffad5960e2bf4fef6176023545))
* **ui:** ventana Logs - salto de linea y categoria en brain ([7a3c130](https://github.com/Zer0x25/sdk-bot/commit/7a3c130ad2364291581f3f5c9c50b56a29bbfe19))
* Upgrade De-bounce Queue to 8s Resettable Inactivity Timer with presence.update composing detection ([289915d](https://github.com/Zer0x25/sdk-bot/commit/289915d196ce4f532cfd0bdd2b9350d151754d11))


### Bug Fixes

* Add strict presence logic gate check in onTimeout and map Baileys presence states across Phone and LID JIDs ([124a46a](https://github.com/Zer0x25/sdk-bot/commit/124a46a00e5927efcc67d2bf7a5ee991f62cdb76))
* **brain:** corrige 2 errores de lint en providers.py (f-string/zip strict) ([7320bb0](https://github.com/Zer0x25/sdk-bot/commit/7320bb03f06c9fc4921f62fe708939a9d58df931))
* **brain:** import de google-genai defensivo (fallback Gemini opcional en Termux) ([50a745c](https://github.com/Zer0x25/sdk-bot/commit/50a745ccaf6deb1e3c82c3b6d6f5702fe4ff5f95))
* **brain:** quitar emoji ℹ️/♻️ que rompia RUF001 en CI ([f5bec60](https://github.com/Zer0x25/sdk-bot/commit/f5bec6054d3590e56c9e72d07d83e75e5ad9cd32))
* Call sock.presenceSubscribe to enable active presence stream (composing/paused) from WhatsApp servers ([468f9f6](https://github.com/Zer0x25/sdk-bot/commit/468f9f698b63c467dc82cab618b186120f032936))
* Check local RAM activePresences state first before triggering WhatsApp socket refresh ([1769dde](https://github.com/Zer0x25/sdk-bot/commit/1769dde71ab40428c65958fe8b70e3e5b0e7f712))
* **ci:** allow release PR checks with configured token ([#5](https://github.com/Zer0x25/sdk-bot/issues/5)) ([69618d4](https://github.com/Zer0x25/sdk-bot/commit/69618d42765985801d73dec52549bd812f4d65ae))
* **ci:** lint gateway — quitar new URL (no-undef) y getPreloadedHistory sin usar ([b49c53e](https://github.com/Zer0x25/sdk-bot/commit/b49c53ebd41c4bf15587287b186885e03744e3bf))
* **ci:** reemplaza install-smoke por dev-smoke y corrige dev.sh up multi-componente ([e4528f9](https://github.com/Zer0x25/sdk-bot/commit/e4528f98d0e1120dd73812f36214579ff56dd61f))
* **comandos:** validador de target en /permitir /ignorar /quitar — rechaza texto basura y &lt;7 dígitos (evitaba 'undefined' en la respuesta y registros inválidos) ([3ecf53c](https://github.com/Zer0x25/sdk-bot/commit/3ecf53cec67019edee5306845168f45ca8785f7c))
* Compatible Baileys v7 contactStore for seamless startup and full /sync support ([50fada9](https://github.com/Zer0x25/sdk-bot/commit/50fada97002ef2504247b48535433b41c3b107e1))
* **contacts:** permitir cambiar estado in-situ y volver al perfil por defecto ([c7d9214](https://github.com/Zer0x25/sdk-bot/commit/c7d9214bb9047b9d494899b889cb6f242290e628))
* **contacts:** soportar acciones infinitivo (permitir/ignorar) en backend y UI ([c586dd2](https://github.com/Zer0x25/sdk-bot/commit/c586dd220a6c25949d16e8f1def8234aa6c39107))
* **deploy:** install.sh arranca los services y detiene instancias manuales; Wants en vez de Requires para no cascadear en restarts del brain ([476f4db](https://github.com/Zer0x25/sdk-bot/commit/476f4db17983721e9e0def7eb5aca0a55b977d8c))
* **deploy:** reasignar puertos prod a rangos PROD segun PORT_ALLOCATION ([f5dc132](https://github.com/Zer0x25/sdk-bot/commit/f5dc1327826478d56623ea40f1d300171692c140))
* desversionar gateway/settings_db.json (privacidad — contiene números de teléfono; AGENTS.md lo exige) y añadirlo a .gitignore ([fc4c034](https://github.com/Zer0x25/sdk-bot/commit/fc4c03411eb59c223e8e917a7a56d0f8602d2a7b))
* Direct De-bounce logic gate to always re-arm 8s timer on physical message arrival and reset residual typing state ([0d01065](https://github.com/Zer0x25/sdk-bot/commit/0d0106598075a46db1e20816296c8cc541d2b802))
* Enable markOnlineOnConnect and send presence to fix WhatsApp dropping composing events ([a977948](https://github.com/Zer0x25/sdk-bot/commit/a9779480c18ed5844e0e0a9d77b94f614c1f62ac))
* F0 bugfixes — serialización de chat (B1), TTL buffers (B2), TTL perfiles (B3), fetchStatus array (B4), chunk respuestas admin (B5) y sanitización bio 422 (B6) ([0cff0ab](https://github.com/Zer0x25/sdk-bot/commit/0cff0abf5147fddc6593bebf75807950da39e1ec))
* **F3:** config.js con rutas de /tmp commitadas por error en 351fa1a (leak de tmpPaths.js) — desde ese commit prod escribía su DB real en /tmp y arrancaba con allowed_all en vez de ignored_all/lucia2. Restauradas rutas __dirname con override por env vars; tmpPaths ahora solo setea SDK_CONTACTS_DB_PATH/SDK_SETTINGS_DB_PATH y nunca reescribe el fuente ([804f35f](https://github.com/Zer0x25/sdk-bot/commit/804f35f71183b6e0322822df80b046c558cff92f))
* **F4-P1:** orden de mensajes por id en vez de created_at — los timestamps float podían colisionar en el mismo tick y mezclar el orden user/assistant de intercambios adyacentes (falló en CI, no local). ORDER BY id = orden de inserción garantizado; created_at solo filtra la ventana de 24h ([d96cd31](https://github.com/Zer0x25/sdk-bot/commit/d96cd31da38de55d68980f9930e9a25ce36c5818))
* **F4-P6/F2:** defaults seguros de deploy — el unit systemd ya no setea SDK_BROADCAST_ENABLED (broadcasts OFF por defecto, el admin los enciende con /broadcast on); globalMode default en deploy fresco pasa de allowed_all a ignored_all (db.js/config.js, nadie habla con el bot hasta que el admin permita); lo persistido siempre manda. 2 tests nuevos en tests/db.test.js (65 total). Docs AGENTS/ROADMAP actualizadas ([93e1030](https://github.com/Zer0x25/sdk-bot/commit/93e1030fcc4ce65d6c95189470a386fb42e309d7))
* **F7:** recrear dirs de logs tras factory reset ([c054d8e](https://github.com/Zer0x25/sdk-bot/commit/c054d8e9e0cfade5541a4ccf0c06d6481ab34d46))
* **gateway:** BRAIN_API_BASE lee env (sanea hardcodeo R7); default :8000 preservado, dev usa :5100 ([b26384e](https://github.com/Zer0x25/sdk-bot/commit/b26384ed80fe48fec31f9c7ce5243f5f3e6ac19a))
* **gateway:** corregir lint no-useless-assignment en handler de reconexion ([277e4b5](https://github.com/Zer0x25/sdk-bot/commit/277e4b5d39e3354ab50fa9fbf795051838b5878e))
* **gateway:** corrige bug factory-reset (ctx.sock-&gt;ctx.adapter) y limpia código muerto ([89ec31a](https://github.com/Zer0x25/sdk-bot/commit/89ec31a62ee8379f61b20d23facaa4883a269145))
* **gateway:** descartar sesion a medias al conectar (evita 401 loggedOut en arranque) ([4ff010a](https://github.com/Zer0x25/sdk-bot/commit/4ff010a29dd1da7809243885d1a68422c8aa8131))
* **gateway:** en desvinculación desde móvil no borrar creds (re-pair mismo número = todo igual) ([d535364](https://github.com/Zer0x25/sdk-bot/commit/d53536466a0d0e4e58446c5946d51502ca8c128d))
* **gateway:** evitar 515 Stream Errored en pairing (syncFullHistory off + browser/version + no cortar socket) ([826b610](https://github.com/Zer0x25/sdk-bot/commit/826b610fe1ba42987969a9c34d5f36065e5adae4))
* **gateway:** loguear razon real de connection.close en WhatsApp (statusCode/err) ([a7ccff5](https://github.com/Zer0x25/sdk-bot/commit/a7ccff55da38c257fbdb6a2b28ff201c683845b5))
* **gateway:** quitar version inventada que causaba 405 en handshake (sin QR) ([bf46308](https://github.com/Zer0x25/sdk-bot/commit/bf46308d9f3b9b4963a336284d4479d11824e270))
* **gateway:** reabrir ventana QR en /qr/refresh para que el panel reciba el QR en standby ([4ed993d](https://github.com/Zer0x25/sdk-bot/commit/4ed993d73f9ee837ac7437675d31ff568629fc03))
* **gateway:** reconectar tras primer intento de pairing fallido (515/401 transitorio) ([c775e81](https://github.com/Zer0x25/sdk-bot/commit/c775e8125755b9ec381b9555d343ea2e6d81ec7a))
* **gateway:** resolve telegram logger, typecheck errors and message routing ([2b54009](https://github.com/Zer0x25/sdk-bot/commit/2b540093b2ccf4c7e8b88ea9df3589f7b09fe173))
* **gateway:** restaurar syncFullHistory y proteger socket durante pairing (515) ([1ea8d6d](https://github.com/Zer0x25/sdk-bot/commit/1ea8d6dc5a84e18b257404d1d6cef46e7fb59ba8))
* **gateway:** standby sin pairing en vez de bucle de reconexion ([a9e4783](https://github.com/Zer0x25/sdk-bot/commit/a9e47834b515100a8cf5e704ddde15bfdfd9835b))
* **gateway:** unref registerSentMessage timer and clean up unused variable warnings ([51f2635](https://github.com/Zer0x25/sdk-bot/commit/51f2635e4ee475b4ee52b16d75b446a2def30d39))
* Implement bulkUpsertContactsMetadata for high performance and wrap sock.sendMessage in try/catch to prevent Connection Closed crashes ([d31827b](https://github.com/Zer0x25/sdk-bot/commit/d31827b62d3038c06e517b00378ba9638daf23a8))
* Implement Typing TTL (4.5s) and Safety Timeout (12s) to prevent stuck messages when client regrets typing ([690747f](https://github.com/Zer0x25/sdk-bot/commit/690747f34868ad04be756d30b3e50c284c2b209a))
* **logs:** detectar re-escritura a igual tamaño por mtime en tail SSE ([ce0ca08](https://github.com/Zer0x25/sdk-bot/commit/ce0ca083609c2732e0b8e4cf8c072d6879402a43))
* **logs:** resolve active log file for deletion and unref timers ([5380cc5](https://github.com/Zer0x25/sdk-bot/commit/5380cc5f8ea64ee0dae9ebbc4de7d4a0399009e5))
* **logs:** SSE no recarga historial en reescritura a igual tamaño ([9f8c0c7](https://github.com/Zer0x25/sdk-bot/commit/9f8c0c7f57cb0d6f16b74d6044273a32747001df))
* **pairing:** complete WhatsApp link when phone accepts mid-stream close ([24ef62c](https://github.com/Zer0x25/sdk-bot/commit/24ef62c65191f93e99c279ab595c618ce437c0dc))
* **pairing:** descartar QR obsoletos en el panel ([3024170](https://github.com/Zer0x25/sdk-bot/commit/3024170f7e88d73e05fb6e2584346a710f7a9351))
* **pairing:** no confundir socket QR con sesion vinculada ([3ee7b74](https://github.com/Zer0x25/sdk-bot/commit/3ee7b742c32da4942b24ef1f0b69c021c8ff4f1a))
* **pairing:** no relanzar gateway si el servicio ya está activo (evita matar el QR) ([919da00](https://github.com/Zer0x25/sdk-bot/commit/919da00978177ce995e13f5a9c1d9701b3948509))
* **pairing:** reopen QR window on explicit refresh (button produced no image) ([ebe470b](https://github.com/Zer0x25/sdk-bot/commit/ebe470b514a417417ef6718396cc32814e81cc27))
* **panel:** cookie de estado OAuth en SameSite=None para sobrevivir redirect de Google ([babe7b4](https://github.com/Zer0x25/sdk-bot/commit/babe7b49fb023dadc018ad96baa175e8a86beeeb))
* **panel:** corregir errores de lint/typecheck que ponían el CI en rojo ([d50db9e](https://github.com/Zer0x25/sdk-bot/commit/d50db9e880d231938c0732d98f7902d10de9047d))
* **panel:** forzar redirect_uri OAuth a la URL pública canónica ([379499c](https://github.com/Zer0x25/sdk-bot/commit/379499c621e9e19e7c2c1733adc8893de3a3a841))
* **panel:** incorporar rutas de contactos, perfiles y stream SSE de logs al bus interno ([6325223](https://github.com/Zer0x25/sdk-bot/commit/6325223d274fb36845d781c05a9a06d217fee1c0))
* **panel:** preservar query strings y headers en proxy al bus interno ([156a9af](https://github.com/Zer0x25/sdk-bot/commit/156a9afe7ce78f26bc96a7d6cce6ddf2c026d715))
* **panel:** sesión OAuth en SameSite=Lax; state server-side ([f7719d8](https://github.com/Zer0x25/sdk-bot/commit/f7719d87423f903ddcdd25bc8dd3ef88f6a356bc))
* **panel:** sesión persistente con Max-Age además de Expires ([b639b63](https://github.com/Zer0x25/sdk-bot/commit/b639b638c3cfeb6bb489fc248fbdcada747f2303))
* **preload:** usar logPresencia.info en debug de precarga (craseba throw) ([d0bc185](https://github.com/Zer0x25/sdk-bot/commit/d0bc18542a35101c8fa1c0e2feb2a209a3312f9e))
* Refine 8s De-bounce timer to start only after client stops typing and postpones while actively composing ([c363be6](https://github.com/Zer0x25/sdk-bot/commit/c363be6bb0d4807d03ab9412645a3d18444b0ef0))
* Renew Safety Timeout dynamically during active typing so slow typists are never cut off ([e9b8d37](https://github.com/Zer0x25/sdk-bot/commit/e9b8d37c0ee6694bb8ffdd489bf40dba84790c07))
* Resolve Phone and LID dual candidate IDs in getCandidateIdsForPresence for bulletproof Baileys presence tracking ([f744c20](https://github.com/Zer0x25/sdk-bot/commit/f744c205c18199d3c8c32c0cc9db3deab0bb23fc))
* **sdk-bot:** evitar crash-loop por lock en contenedores PID 1 ([228b12e](https://github.com/Zer0x25/sdk-bot/commit/228b12e355dedcda820165b188430106e5c261e2))
* **sdk-bot:** evitar duplicados y completar instalador ([0f0a5a3](https://github.com/Zer0x25/sdk-bot/commit/0f0a5a317515b637c62505797aa8af0bc197000a))
* **sync:** exportar CHUNK_SIZE en messageSyncQueue (simetría con agenda) ([d654664](https://github.com/Zer0x25/sdk-bot/commit/d6546647decd0f658b021eeb3b479727073602c8))
* **sync:** procesar historial de mensajes por chunks (mismo patrón que agenda) ([9002307](https://github.com/Zer0x25/sdk-bot/commit/9002307cb3c24394a959f9bfd79a5bdc645e1803))
* **tests:** prevent test runner hanging on telegram poller and infinite SSE ([e1ceca4](https://github.com/Zer0x25/sdk-bot/commit/e1ceca424ff2dc413bc8cff273a56b35570d2a04))
* **ui-movil:** pestaña Contactos optimizada para movil ([6c30a27](https://github.com/Zer0x25/sdk-bot/commit/6c30a274a68cee164382ddd4f71d71b179682f4b))
* **ui-movil:** scroll horizontal pestañas y wrap toolbar perfiles ([62eb765](https://github.com/Zer0x25/sdk-bot/commit/62eb76530d56f26f7bd3d16604ec23255c16829a))


### Performance Improvements

* **sync:** bajar CHUNK_SIZE 300→100 en colas de agenda y mensajes ([bbfd53f](https://github.com/Zer0x25/sdk-bot/commit/bbfd53f930dc91d9d2bec232668529eba201978c))

## [0.3.0](https://github.com/Zer0x25/sdk-bot/compare/v0.2.0...v0.3.0) (2026-10-20)


### Features

* **brain,stt:** non-blocking async execution, WAL mode and tests ([c366026](https://github.com/Zer0x25/sdk-bot/commit/c366026894e9d3e03a398a062f97aaac125c3525))
* **brain:** Gemini 3.1 Flash Lite como modelo primary por defecto ([4c8f475](https://github.com/Zer0x25/sdk-bot/commit/4c8f475f4eb81edbb4d4c029fbfd68ec52056d26))
* **brain:** tuning centralizado + capa de humanizacion (estilo/temp/top_p) ([f5f32fe](https://github.com/Zer0x25/sdk-bot/commit/f5f32fe0dc128cf7560fb1de11dbf10ca8e5c789))
* build durable conversations platform and operator inbox ([#4](https://github.com/Zer0x25/sdk-bot/issues/4)) ([7526edc](https://github.com/Zer0x25/sdk-bot/commit/7526edcb09d5964bacd68b1e1c07cf2cf5f81dde))
* **dev:** dev.sh up/down/status + reset no interactivo + panel reset reconecta en caliente ([990d529](https://github.com/Zer0x25/sdk-bot/commit/990d5299129e543e02c544d60b5d0b64268b05bb))
* **gateway:** add telegram integration and refactor admin services ([1814789](https://github.com/Zer0x25/sdk-bot/commit/18147899abae68a2077f14fd236359ea50435f90))
* **gateway:** controles anti-abuso y anti-cambio de numero en pairing ([db7a119](https://github.com/Zer0x25/sdk-bot/commit/db7a119ba739ba8626bb7ca249ddc4c6fd712ded))
* **gateway:** multi-channel adapter hub architecture, UI pairing fixes, and self-chat detection ([0bbf461](https://github.com/Zer0x25/sdk-bot/commit/0bbf461aa0f50f2eba675e21002f2444cdd6a735))
* **gateway:** Opción B en cambio de número - borrar y re-pair limpio + persistir en settings DB ([27f9fac](https://github.com/Zer0x25/sdk-bot/commit/27f9fac00ab06ebb2c1c9372231daf0beb82cb10))
* **gateway:** simulacion humana + AFK tunables via .env.tuning ([3bf78af](https://github.com/Zer0x25/sdk-bot/commit/3bf78aff0e25d15f9389547a1b63f0ca55781779))
* **pairing:** friendlier WhatsApp/Telegram pairing flow ([c6dbbf4](https://github.com/Zer0x25/sdk-bot/commit/c6dbbf44d982ab9dd396bb4d96fe363ed8b20ec1))
* **panel:** implement status token security, origin validation and tests ([a9196ce](https://github.com/Zer0x25/sdk-bot/commit/a9196ce458370ec3367fc9559ea49b62da80f36b))
* **panel:** rename tabs to WhatsApp and Telegram with SVGs ([4f470cf](https://github.com/Zer0x25/sdk-bot/commit/4f470cf7091e8893e72ddb9f4f490ba02ed577ea))
* **stt:** transcripción local de audios WhatsApp/Telegram (faster-whisper) ([825ac4d](https://github.com/Zer0x25/sdk-bot/commit/825ac4ddd85585726868594ef59db9b95b2420b0))


### Bug Fixes

* **brain:** corrige 2 errores de lint en providers.py (f-string/zip strict) ([7320bb0](https://github.com/Zer0x25/sdk-bot/commit/7320bb03f06c9fc4921f62fe708939a9d58df931))
* **ci:** allow release PR checks with configured token ([#5](https://github.com/Zer0x25/sdk-bot/issues/5)) ([69618d4](https://github.com/Zer0x25/sdk-bot/commit/69618d42765985801d73dec52549bd812f4d65ae))
* **ci:** reemplaza install-smoke por dev-smoke y corrige dev.sh up multi-componente ([e4528f9](https://github.com/Zer0x25/sdk-bot/commit/e4528f98d0e1120dd73812f36214579ff56dd61f))
* **gateway:** corregir lint no-useless-assignment en handler de reconexion ([277e4b5](https://github.com/Zer0x25/sdk-bot/commit/277e4b5d39e3354ab50fa9fbf795051838b5878e))
* **gateway:** corrige bug factory-reset (ctx.sock-&gt;ctx.adapter) y limpia código muerto ([89ec31a](https://github.com/Zer0x25/sdk-bot/commit/89ec31a62ee8379f61b20d23facaa4883a269145))
* **gateway:** descartar sesion a medias al conectar (evita 401 loggedOut en arranque) ([4ff010a](https://github.com/Zer0x25/sdk-bot/commit/4ff010a29dd1da7809243885d1a68422c8aa8131))
* **gateway:** en desvinculación desde móvil no borrar creds (re-pair mismo número = todo igual) ([d535364](https://github.com/Zer0x25/sdk-bot/commit/d53536466a0d0e4e58446c5946d51502ca8c128d))
* **gateway:** evitar 515 Stream Errored en pairing (syncFullHistory off + browser/version + no cortar socket) ([826b610](https://github.com/Zer0x25/sdk-bot/commit/826b610fe1ba42987969a9c34d5f36065e5adae4))
* **gateway:** loguear razon real de connection.close en WhatsApp (statusCode/err) ([a7ccff5](https://github.com/Zer0x25/sdk-bot/commit/a7ccff55da38c257fbdb6a2b28ff201c683845b5))
* **gateway:** quitar version inventada que causaba 405 en handshake (sin QR) ([bf46308](https://github.com/Zer0x25/sdk-bot/commit/bf46308d9f3b9b4963a336284d4479d11824e270))
* **gateway:** reabrir ventana QR en /qr/refresh para que el panel reciba el QR en standby ([4ed993d](https://github.com/Zer0x25/sdk-bot/commit/4ed993d73f9ee837ac7437675d31ff568629fc03))
* **gateway:** reconectar tras primer intento de pairing fallido (515/401 transitorio) ([c775e81](https://github.com/Zer0x25/sdk-bot/commit/c775e8125755b9ec381b9555d343ea2e6d81ec7a))
* **gateway:** resolve telegram logger, typecheck errors and message routing ([2b54009](https://github.com/Zer0x25/sdk-bot/commit/2b540093b2ccf4c7e8b88ea9df3589f7b09fe173))
* **gateway:** restaurar syncFullHistory y proteger socket durante pairing (515) ([1ea8d6d](https://github.com/Zer0x25/sdk-bot/commit/1ea8d6dc5a84e18b257404d1d6cef46e7fb59ba8))
* **gateway:** unref registerSentMessage timer and clean up unused variable warnings ([51f2635](https://github.com/Zer0x25/sdk-bot/commit/51f2635e4ee475b4ee52b16d75b446a2def30d39))
* **logs:** resolve active log file for deletion and unref timers ([5380cc5](https://github.com/Zer0x25/sdk-bot/commit/5380cc5f8ea64ee0dae9ebbc4de7d4a0399009e5))
* **pairing:** complete WhatsApp link when phone accepts mid-stream close ([24ef62c](https://github.com/Zer0x25/sdk-bot/commit/24ef62c65191f93e99c279ab595c618ce437c0dc))
* **pairing:** reopen QR window on explicit refresh (button produced no image) ([ebe470b](https://github.com/Zer0x25/sdk-bot/commit/ebe470b514a417417ef6718396cc32814e81cc27))
* **tests:** prevent test runner hanging on telegram poller and infinite SSE ([e1ceca4](https://github.com/Zer0x25/sdk-bot/commit/e1ceca424ff2dc413bc8cff273a56b35570d2a04))

## [0.2.0](https://github.com/Zer0x25/sdk-bot/compare/v0.1.0...v0.2.0) (2026-08-16)


### Features

* Add /name and /alias commands for manual contact naming in Self-Chat ([0f65973](https://github.com/Zer0x25/sdk-bot/commit/0f659731fa7f5189a1307100519053611d72f46c))
* Add Human Handoff, Anti-Spam De-bounce Queue, and Human Typing Simulation ([81fee2e](https://github.com/Zer0x25/sdk-bot/commit/81fee2e09515d0dd079c09710ba4383a4622621d))
* Add IgnoreList, contacts DB auto-matching, dual Phone/LID metadata, and refactor Gateway & Brain into modular architecture ([3c10be2](https://github.com/Zer0x25/sdk-bot/commit/3c10be2674356f8ed069076a2df16dc185b0ef4e))
* Add makeInMemoryStore for full phone address book sync via /sync command ([6bf73b9](https://github.com/Zer0x25/sdk-bot/commit/6bf73b9260fef310b7fcba09939ab810d870a1bf))
* add multi-bubble human typing simulation (7-10 chars/s) and silent error alerts to Self-Chat ([e03aa38](https://github.com/Zer0x25/sdk-bot/commit/e03aa3812497192a2335cdfde1c058e6512c6826))
* Add reset-session script (npm run reset) for easy full contact re-sync and fix isSelfChat detection ([8274760](https://github.com/Zer0x25/sdk-bot/commit/827476088ffbfdb83ceaef7374999fa3590061e7))
* Add Smart Delta Sync with 24h TTL cache and /sync admin command ([483b9a8](https://github.com/Zer0x25/sdk-bot/commit/483b9a8bbdbf672d9b823ef22e9ed1bb6219f991))
* **comandos:** ayuda contextual — COMMAND_USAGE centralizado + usageOf/syntaxError; todo error de sintaxis responde con el help del comando (/ia /humano /limpiar /ignorar /permitir /quitar /buscar /nombre /update) y validación de target extendida a /ia /humano /limpiar /nombre ([790dee5](https://github.com/Zer0x25/sdk-bot/commit/790dee598c52d558794c947c6105af3bc1bffe41))
* dashboard Brain con estado real (ok/caído/sin llamadas) + ✕ limpiar búsqueda ([844438a](https://github.com/Zer0x25/sdk-bot/commit/844438a54bd987a762dfb6cb32a0a6723ea65610))
* **dashboard:** ampliar métricas operativas ([7a5026e](https://github.com/Zer0x25/sdk-bot/commit/7a5026e0e286a5ea972123dfd5eb50a1f96e20ed))
* **dashboard:** distinguish idle and pairing states ([0d037c6](https://github.com/Zer0x25/sdk-bot/commit/0d037c688c3bd735d26f0fa01b19f20050053c80))
* **debounce & ai:** implement adaptive stochastic debounce, multi-bubble sentence splitting, and 90s provider fallback cascade ([aa3d31c](https://github.com/Zer0x25/sdk-bot/commit/aa3d31c67e20a0ba3a254c0cb42f9b60edc96261))
* **deploy/termux:** backup/restore automático de secretos (~/.sdk-bot-secrets) y update-termux.sh para actualizar sin re-pegar keys ni re-vincular WhatsApp ([7f54fbd](https://github.com/Zer0x25/sdk-bot/commit/7f54fbd08315ea229db4c338a01f575dcd607c9c))
* **deploy:** activar OAuth Google en panel de producción ([d0cdc99](https://github.com/Zer0x25/sdk-bot/commit/d0cdc9994d7456e66593954f143c9c540292d5b8))
* **deploy:** add docker production workflow ([0f8d19b](https://github.com/Zer0x25/sdk-bot/commit/0f8d19b66eb2eaf911a2c8036d3838cb0b01da8e))
* **deploy:** dev.sh para alternar entre instancias manuales (dev) y systemd (prod) sin conflictos de lock ([ff3352d](https://github.com/Zer0x25/sdk-bot/commit/ff3352d16e46c39fb6c98c98be76027280b56b9f))
* **deploy:** exponer panel via Caddy (bot.zer0x.org) en proxy_net ([ab27694](https://github.com/Zer0x25/sdk-bot/commit/ab276945933acc391479ad50822ccb6ac1d9ebba))
* **deploy:** unificación multi-plataforma — deploy/{linux,termux,windows}; setup-termux.sh idempotente (runit + boot), scripts Windows, requirements-termux.txt sin google-generativeai; docs integradas en main ([a662912](https://github.com/Zer0x25/sdk-bot/commit/a662912876ba34b77e5bd9f41bd2ac7fa0253596))
* **dev:** admin-web/status bind leen ADMIN_WEB_HOST/STATUS_HOST (default 127.0.0.1); permite 0.0.0.0 para acceso por Tailscale ([2ede785](https://github.com/Zer0x25/sdk-bot/commit/2ede7858e62cc456071c6e6808b7a1a80f8c6f6f))
* Enable syncFullHistory: true in makeWASocket to force complete address book payload from WhatsApp Web ([e1c993a](https://github.com/Zer0x25/sdk-bot/commit/e1c993aa79efd3c7f551a5e1cf345b9e1cb06957))
* expand country detection to Americas & Europe and add native language metadata for AI brain ([f8f6336](https://github.com/Zer0x25/sdk-bot/commit/f8f63367abe5194072646c4818ebe1cb120e9491))
* **F1:** logs rotados (pino-roll + RotatingFileHandler), pool de concurrencia global (máx 3 FIFO), retry 1x transitorio en brain, reconnect con backoff exponencial 2s-60s, índices RAM phone/lid/dígitos y watchdog systemd en deploy/ ([9c6b36f](https://github.com/Zer0x25/sdk-bot/commit/9c6b36fb1983439e624f8e735bbf96165d3d8a86))
* **F2:** seguridad y privacidad — API key opcional en brain (X-API-Key, middleware + bind 127.0.0.1), rate-limit por user_id en /chat y por admin en gateway, sanitización markdown en /buscar y /exportar, fix de downloadMediaMessage (ctx tipo-correcto en Baileys 7) ([070c263](https://github.com/Zer0x25/sdk-bot/commit/070c2631dc7f9ba475e6e592e72531ec66be263b))
* **F3-P7:** JSDoc estricto + typecheck — tsc -p jsconfig.json (checkJs + strictNullChecks) sobre 12 módulos núcleo con // [@ts-check](https://github.com/ts-check). Typedefs compartidos: ContactRecord, SettingsDB/ContactsDB, UserMetadata, CommandDef, GlobalState; errMsg() en logger.js para catches tipados unknown (e.message directo ya no compila). Guards de nullabilidad (targetKey) y estado de settings saneados. Script npm run typecheck + paso en CI gateway. ROADMAP P7 y AGENTS.md actualizados ([55671c6](https://github.com/Zer0x25/sdk-bot/commit/55671c66212a939aca4935383969fc8ba3b49c89))
* **F4-P1/P2:** memoria de conversación persistente en SQLite — brain/memory.py migra de RAM (dict, se perdía al reiniciar) a memory.db con append_exchange incremental, get_history con ventana temporal 24h (sweep por chat + global cada 50 escrituras) y truncado por mensajes (15) y tokens aproximados (2000). Aislamiento multi-bot desde el diseño: columna bot_id + índice (bot_id,user_id,created_at); el gateway envía bot_id = su número (ADMIN_PHONE/LID) en /chat y /reset-memory. 6 tests nuevos (test_memory.py). Verificado en prod: recordó el nombre tras reiniciar el brain; mismo user en bots distintos no comparte memoria; reset aislado por bot ([8e1844b](https://github.com/Zer0x25/sdk-bot/commit/8e1844b194078bf2bf18e47ed35c958133a6946b))
* **F4-P3:** salud y métricas — brain GET /health (uptime, proveedores, rate-limit, stats SQLite, sin API key) + memory.get_db_stats; gateway services/statusServer.js (HTTP local 127.0.0.1:3100, env STATUS_PORT): GET /status (conexión, bot, contactos, contadores, buffers/presencias/inFlight, pool de IA, rate-limiter, memoria) y GET /health; runtime wired en index.js (open/close/reconnecting); unref del cleanup interval para no colgar los tests; 3 tests nuevos. Fix: count(DISTINCT) inválido en SQLite. Docs ROADMAP/AGENTS ([370745e](https://github.com/Zer0x25/sdk-bot/commit/370745eecfb4be23ac0675fee20072b16887b619))
* **F4-P4:** cola persistente de mensajes — si el brain falla con error transitorio, el mensaje del cliente se encola en disco (gateway/queue/pending_messages.jsonl, JSONL, máx 50 items env SDK_MESSAGE_QUEUE_MAX, TTL 24h, persistencia atómica tmp+rename) y se responde cuando el brain vuelve. services/messageQueue.js (enqueue/peek/removeHead/attempts máx 5) + flush en messageHandler (FIFO, respeta chatInFlight y el pool global, pausa 2-5s) disparado por un brain call exitoso (debounce 3s) o timer cada 30s (index.js, unref). processAIChat re-lanza el error en modo fromQueue para no perder mensajes; alerta al admin con throttle 15 min y aviso de encolado. Métrica queue en GET /status. 6 tests (tests/messageQueue.test.js + helper tmpQueue). Verificado en vivo: enqueue→reinicio simulado→dequeue. Docs ROADMAP/AGENTS ([1b8a7c5](https://github.com/Zer0x25/sdk-bot/commit/1b8a7c5ecca2f2ec8ead41c9f0e597c43329f781))
* **F4-P5:** broadcasts y mensajes programados — /broadcast &lt;texto&gt; y /programar &lt;HH:MM&gt; &lt;texto&gt; (hoy si la hora no pasó, si no mañana) con confirmación en 2 pasos (responde 'si'/'cancelar', interceptada en messageHandler antes de la IA); /broadcast cancelar y /broadcast estado. services/broadcastService.js: worker de 1 mensaje/tick (10s en index.js, solo con conexión abierta), límite diario por contacto (env SDK_BROADCAST_DAILY_LIMIT, default 2), persistencia atómica en gateway/broadcast_db.json (env SDK_BROADCAST_DB_PATH) con cursor resume-safe (sending→pending al recargar, crash nunca re-envía), omite ignorados/handoff/no-agenda, notificación al admin al finalizar. Métrica broadcast en GET /status. 7 tests. ROADMAP: multitenant descartado por decisión del admin — queda anotado para futura ampliación del repo. Docs AGENTS ([e73657c](https://github.com/Zer0x25/sdk-bot/commit/e73657cc0a00bc25d97575d83f01a9b998ab3be6))
* **F4-P6:** kill-switch de broadcasts — apagados por defecto, toggle /broadcast on|off persistido en broadcast_db.json (campo enabled), arranque con SDK_BROADCAST_ENABLED=1 (lo setea deploy/linux/sdk-bot-gateway.service). Guards: enqueueBroadcast devuelve null si está apagado, tick no-op, tryConfirm avisa si se apagó entre confirmar y enviar, /programar y /broadcast rechazan; setEnabled(false) cancela pendientes/en curso. Estado visible en /broadcast estado y GET /status. 4 tests nuevos (default off, env on, cancelación al apagar, persistencia tras recarga) + worker tests encienden explícitamente; 11 tests en total. Fix: SDK_BROADCAST_ENABLED se filtraba entre tests (restore no lo borraba). Docs ROADMAP/AGENTS ([d93a34f](https://github.com/Zer0x25/sdk-bot/commit/d93a34f0e866e26e62b8f799db23dce418ba82b3))
* **F6-P1:** panel de administración web opcional — services/adminWebServer.js (consumidor, montado con SDK_ADMIN_WEB_ENABLED=1, hook de 2 líneas en index.js; el motor no cambia sin el env): POST /api/command ejecuta los comandos admin vía commandHandler con sock virtual (texto → bloques, documentos → base64 descargable), GET /api/status reutiliza buildStatus, front estático gateway/admin-web/index.html (tarjetas con polling 10s + terminal). Puerto ADMIN_WEB_PORT default 3200, solo 127.0.0.1. 8 tests. ROADMAP F6-1 marcado, AGENTS.md actualizado ([9d40f3a](https://github.com/Zer0x25/sdk-bot/commit/9d40f3af3dc6d14d4cad2611606c17aa727018c3))
* **F6-P2:** agenda de contactos en el panel web — GET /api/contacts (búsqueda q, filtro por estado, paginación), GET /api/contacts/&lt;key&gt; (detalle), POST /api/contacts/&lt;key&gt;/estado (permitir/ignorar/neutro/handoff vía setNumberState) y /perfil (setContactProfile); consume contactsRepository/stateService sin modificarlos. Front: tabla con búsqueda, filtro, badges y chips de acción + selector de perfil. Verificado en vivo con la agenda real (705 contactos). 6 tests nuevos (71 total). ROADMAP F6-2 marcado ([ddb3397](https://github.com/Zer0x25/sdk-bot/commit/ddb3397a09146ace92dd34bc216e1db264ae7dcf))
* **F6-P2:** contactos con scroll infinito y búsqueda en vivo con debounce ([dc8b3e3](https://github.com/Zer0x25/sdk-bot/commit/dc8b3e31234f10ff657e99519008676f2c17c3d7))
* **F6-P3:** dashboard fichas Brain Running/Stopped/Stand-by + heartbeat + Servicios ([40044b1](https://github.com/Zer0x25/sdk-bot/commit/40044b1c1d85c4ae708dccb7f26a886344642d01))
* **F6-P3:** dashboard fichas interactivas y estados granular ([6d08b87](https://github.com/Zer0x25/sdk-bot/commit/6d08b87aefc74bdcec5a4105d15c7977fb54998a))
* **F6-P3:** logs en vivo por SSE en el panel web — GET /api/logs con seguimiento de rotación/truncación por tamaño+mtime, filtro por componente/nivel e historial (history=0 sin hist, ausente=100 default). Cubre el formato real de pino-roll (gateway.1.log, numero antes de .log) tomando el de mayor mtime como activo, asi funciona aunque el activo este renombrado sin gateway.log. Front: pestana Logs en vivo (Gateway/Brain) con EventSource. 4 tests (rotacion, truncacion, brain override, default-history); npm run check 77/77 verde. ROADMAP F6-3 y F6-tests marcados, AGENTS/ROADMAP corrigen puerto 3201 (3200 lo ocupa sse-bridge). RELEVO.md eliminado. ([d46cdc3](https://github.com/Zer0x25/sdk-bot/commit/d46cdc356e3ccd403c5e5d054e8cc31153fddcc5))
* **F6-P3:** rediseño fichas dashboard - orden y nombres ([30f1106](https://github.com/Zer0x25/sdk-bot/commit/30f11069b192d54833677280777e474d1aa98acc))
* **F6-P4/R4:** pairing y reset desde el panel + sync de agenda completa por chunks ([00037f1](https://github.com/Zer0x25/sdk-bot/commit/00037f12bdb38290422879586e7c7fe31b5a2aab))
* **F6-P4:** panel en pestañas + pairing condicionado a la sesión — fixes QR/session ([10fc9f7](https://github.com/Zer0x25/sdk-bot/commit/10fc9f78d741364a059158c2c5b61072171fc14f))
* **F6-P5:** pestaña de perfiles en el panel web — importar/exportar/editar perfiles SOUL del brain ([420e1c0](https://github.com/Zer0x25/sdk-bot/commit/420e1c0bf53623912640c1819f4c37de3a088b0c))
* **F7:** reset limpio (factory reset) — punto único de borrado + CLI/web/self-chat ([caf25ce](https://github.com/Zer0x25/sdk-bot/commit/caf25ce8e559a20d5622915443dd9a4d94e5faa7))
* **handoff:** expiración automática de handoff a las 24 horas hacia estado neutro ([0124eae](https://github.com/Zer0x25/sdk-bot/commit/0124eae791bd30d38680b874f235344c00ced60b))
* Implement Active Presence Check Loop before sending to AI as proposed by user ([2662fd6](https://github.com/Zer0x25/sdk-bot/commit/2662fd6db5269d925238e62e334b6c4a71b3666b))
* implement adaptive debounce timers and enhance concurrency handling ([0fbcbf1](https://github.com/Zer0x25/sdk-bot/commit/0fbcbf144aaac186b4a86187646e9422dc50e853))
* **logs:** boton Limpiar trunca historial real del archivo activo ([a427f3c](https://github.com/Zer0x25/sdk-bot/commit/a427f3ca4cc7a57e2cec64267dca83bd57203b6a))
* **pairing:** unify QR and code pairing state ([b6db95a](https://github.com/Zer0x25/sdk-bot/commit/b6db95a4ae60a025951f28bd94c83bc4b9439456))
* **panel:** botón Encender brain en dashboard + aviso de brain down en pairing ([0410c37](https://github.com/Zer0x25/sdk-bot/commit/0410c37dd336fca5b525b1d99896a9d1e0f1c3ac))
* **panel:** desacoplar panel web en 3er proceso independiente con bus interno y refresh de QR ([1751538](https://github.com/Zer0x25/sdk-bot/commit/17515381741b69a2bd63bb6ec39f9c3ebb443967))
* **panel:** login con Google OAuth 2.0 y documentación ([629f793](https://github.com/Zer0x25/sdk-bot/commit/629f793d276d58544165e212fd1c4673f819491a))
* **panel:** OAuth solo en producción; dev queda abierto (mock) ([1fe7585](https://github.com/Zer0x25/sdk-bot/commit/1fe7585c3c016365e563aaef64bc686af12ec9d3))
* **perfiles:** comando /perfil eliminar &lt;key&gt; — DELETE /profiles/{key} en brain, brainService.deleteProfileFile(), default protegido, caché invalidada y docs ([b8f4bdf](https://github.com/Zer0x25/sdk-bot/commit/b8f4bdf1d9dd226cd97d52e08e783ecda50b492e))
* **preload:** Opción C — precarga web-like desde store RAM de Baileys (hilo real) ([382efac](https://github.com/Zer0x25/sdk-bot/commit/382efaca2dc28daa15bf2cdae1a68e9f2579725a))
* **preload:** precarga de historial en presencia (Opción A, web-like) ([1f2929c](https://github.com/Zer0x25/sdk-bot/commit/1f2929ce005119d7cca680f9307e72bdee04637a))
* **profiles:** implement modular SOUL profiles, per-contact profile assignment, and /perfil admin command ([fd7d5a7](https://github.com/Zer0x25/sdk-bot/commit/fd7d5a79b7b13d4e8a35d2f72415d44ed7958538))
* **profiles:** move SOUL profiles to editable .md files with WhatsApp export/import workflow ([6b099f2](https://github.com/Zer0x25/sdk-bot/commit/6b099f244df75d914bf766e2ebfda7cb4978ddd8))
* protección de instancia única en brain y gateway (locks PID, --restart, handlers SIGTERM/SIGINT) ([d875bfe](https://github.com/Zer0x25/sdk-bot/commit/d875bfeb784068ae838acba152cb62fe90c7e15a))
* SDK-Bot initial release - WhatsApp Gateway + AI Brain ([a2c3993](https://github.com/Zer0x25/sdk-bot/commit/a2c3993edc14478324403891fe0f9888b889531b))
* **ui:** mejoras móvil y estandarización panel admin ([103e06b](https://github.com/Zer0x25/sdk-bot/commit/103e06be0b5696ffad5960e2bf4fef6176023545))
* **ui:** ventana Logs - salto de linea y categoria en brain ([7a3c130](https://github.com/Zer0x25/sdk-bot/commit/7a3c130ad2364291581f3f5c9c50b56a29bbfe19))
* Upgrade De-bounce Queue to 8s Resettable Inactivity Timer with presence.update composing detection ([289915d](https://github.com/Zer0x25/sdk-bot/commit/289915d196ce4f532cfd0bdd2b9350d151754d11))


### Bug Fixes

* Add strict presence logic gate check in onTimeout and map Baileys presence states across Phone and LID JIDs ([124a46a](https://github.com/Zer0x25/sdk-bot/commit/124a46a00e5927efcc67d2bf7a5ee991f62cdb76))
* **brain:** import de google-genai defensivo (fallback Gemini opcional en Termux) ([50a745c](https://github.com/Zer0x25/sdk-bot/commit/50a745ccaf6deb1e3c82c3b6d6f5702fe4ff5f95))
* **brain:** quitar emoji ℹ️/♻️ que rompia RUF001 en CI ([f5bec60](https://github.com/Zer0x25/sdk-bot/commit/f5bec6054d3590e56c9e72d07d83e75e5ad9cd32))
* Call sock.presenceSubscribe to enable active presence stream (composing/paused) from WhatsApp servers ([468f9f6](https://github.com/Zer0x25/sdk-bot/commit/468f9f698b63c467dc82cab618b186120f032936))
* Check local RAM activePresences state first before triggering WhatsApp socket refresh ([1769dde](https://github.com/Zer0x25/sdk-bot/commit/1769dde71ab40428c65958fe8b70e3e5b0e7f712))
* **ci:** lint gateway — quitar new URL (no-undef) y getPreloadedHistory sin usar ([b49c53e](https://github.com/Zer0x25/sdk-bot/commit/b49c53ebd41c4bf15587287b186885e03744e3bf))
* **comandos:** validador de target en /permitir /ignorar /quitar — rechaza texto basura y &lt;7 dígitos (evitaba 'undefined' en la respuesta y registros inválidos) ([3ecf53c](https://github.com/Zer0x25/sdk-bot/commit/3ecf53cec67019edee5306845168f45ca8785f7c))
* Compatible Baileys v7 contactStore for seamless startup and full /sync support ([50fada9](https://github.com/Zer0x25/sdk-bot/commit/50fada97002ef2504247b48535433b41c3b107e1))
* **contacts:** permitir cambiar estado in-situ y volver al perfil por defecto ([c7d9214](https://github.com/Zer0x25/sdk-bot/commit/c7d9214bb9047b9d494899b889cb6f242290e628))
* **contacts:** soportar acciones infinitivo (permitir/ignorar) en backend y UI ([c586dd2](https://github.com/Zer0x25/sdk-bot/commit/c586dd220a6c25949d16e8f1def8234aa6c39107))
* **deploy:** install.sh arranca los services y detiene instancias manuales; Wants en vez de Requires para no cascadear en restarts del brain ([476f4db](https://github.com/Zer0x25/sdk-bot/commit/476f4db17983721e9e0def7eb5aca0a55b977d8c))
* **deploy:** reasignar puertos prod a rangos PROD segun PORT_ALLOCATION ([f5dc132](https://github.com/Zer0x25/sdk-bot/commit/f5dc1327826478d56623ea40f1d300171692c140))
* desversionar gateway/settings_db.json (privacidad — contiene números de teléfono; AGENTS.md lo exige) y añadirlo a .gitignore ([fc4c034](https://github.com/Zer0x25/sdk-bot/commit/fc4c03411eb59c223e8e917a7a56d0f8602d2a7b))
* Direct De-bounce logic gate to always re-arm 8s timer on physical message arrival and reset residual typing state ([0d01065](https://github.com/Zer0x25/sdk-bot/commit/0d0106598075a46db1e20816296c8cc541d2b802))
* Enable markOnlineOnConnect and send presence to fix WhatsApp dropping composing events ([a977948](https://github.com/Zer0x25/sdk-bot/commit/a9779480c18ed5844e0e0a9d77b94f614c1f62ac))
* F0 bugfixes — serialización de chat (B1), TTL buffers (B2), TTL perfiles (B3), fetchStatus array (B4), chunk respuestas admin (B5) y sanitización bio 422 (B6) ([0cff0ab](https://github.com/Zer0x25/sdk-bot/commit/0cff0abf5147fddc6593bebf75807950da39e1ec))
* **F3:** config.js con rutas de /tmp commitadas por error en 351fa1a (leak de tmpPaths.js) — desde ese commit prod escribía su DB real en /tmp y arrancaba con allowed_all en vez de ignored_all/lucia2. Restauradas rutas __dirname con override por env vars; tmpPaths ahora solo setea SDK_CONTACTS_DB_PATH/SDK_SETTINGS_DB_PATH y nunca reescribe el fuente ([804f35f](https://github.com/Zer0x25/sdk-bot/commit/804f35f71183b6e0322822df80b046c558cff92f))
* **F4-P1:** orden de mensajes por id en vez de created_at — los timestamps float podían colisionar en el mismo tick y mezclar el orden user/assistant de intercambios adyacentes (falló en CI, no local). ORDER BY id = orden de inserción garantizado; created_at solo filtra la ventana de 24h ([d96cd31](https://github.com/Zer0x25/sdk-bot/commit/d96cd31da38de55d68980f9930e9a25ce36c5818))
* **F4-P6/F2:** defaults seguros de deploy — el unit systemd ya no setea SDK_BROADCAST_ENABLED (broadcasts OFF por defecto, el admin los enciende con /broadcast on); globalMode default en deploy fresco pasa de allowed_all a ignored_all (db.js/config.js, nadie habla con el bot hasta que el admin permita); lo persistido siempre manda. 2 tests nuevos en tests/db.test.js (65 total). Docs AGENTS/ROADMAP actualizadas ([93e1030](https://github.com/Zer0x25/sdk-bot/commit/93e1030fcc4ce65d6c95189470a386fb42e309d7))
* **F7:** recrear dirs de logs tras factory reset ([c054d8e](https://github.com/Zer0x25/sdk-bot/commit/c054d8e9e0cfade5541a4ccf0c06d6481ab34d46))
* **gateway:** BRAIN_API_BASE lee env (sanea hardcodeo R7); default :8000 preservado, dev usa :5100 ([b26384e](https://github.com/Zer0x25/sdk-bot/commit/b26384ed80fe48fec31f9c7ce5243f5f3e6ac19a))
* **gateway:** standby sin pairing en vez de bucle de reconexion ([a9e4783](https://github.com/Zer0x25/sdk-bot/commit/a9e47834b515100a8cf5e704ddde15bfdfd9835b))
* Implement bulkUpsertContactsMetadata for high performance and wrap sock.sendMessage in try/catch to prevent Connection Closed crashes ([d31827b](https://github.com/Zer0x25/sdk-bot/commit/d31827b62d3038c06e517b00378ba9638daf23a8))
* Implement Typing TTL (4.5s) and Safety Timeout (12s) to prevent stuck messages when client regrets typing ([690747f](https://github.com/Zer0x25/sdk-bot/commit/690747f34868ad04be756d30b3e50c284c2b209a))
* **logs:** detectar re-escritura a igual tamaño por mtime en tail SSE ([ce0ca08](https://github.com/Zer0x25/sdk-bot/commit/ce0ca083609c2732e0b8e4cf8c072d6879402a43))
* **logs:** SSE no recarga historial en reescritura a igual tamaño ([9f8c0c7](https://github.com/Zer0x25/sdk-bot/commit/9f8c0c7f57cb0d6f16b74d6044273a32747001df))
* **pairing:** descartar QR obsoletos en el panel ([3024170](https://github.com/Zer0x25/sdk-bot/commit/3024170f7e88d73e05fb6e2584346a710f7a9351))
* **pairing:** no confundir socket QR con sesion vinculada ([3ee7b74](https://github.com/Zer0x25/sdk-bot/commit/3ee7b742c32da4942b24ef1f0b69c021c8ff4f1a))
* **pairing:** no relanzar gateway si el servicio ya está activo (evita matar el QR) ([919da00](https://github.com/Zer0x25/sdk-bot/commit/919da00978177ce995e13f5a9c1d9701b3948509))
* **panel:** cookie de estado OAuth en SameSite=None para sobrevivir redirect de Google ([babe7b4](https://github.com/Zer0x25/sdk-bot/commit/babe7b49fb023dadc018ad96baa175e8a86beeeb))
* **panel:** corregir errores de lint/typecheck que ponían el CI en rojo ([d50db9e](https://github.com/Zer0x25/sdk-bot/commit/d50db9e880d231938c0732d98f7902d10de9047d))
* **panel:** forzar redirect_uri OAuth a la URL pública canónica ([379499c](https://github.com/Zer0x25/sdk-bot/commit/379499c621e9e19e7c2c1733adc8893de3a3a841))
* **panel:** incorporar rutas de contactos, perfiles y stream SSE de logs al bus interno ([6325223](https://github.com/Zer0x25/sdk-bot/commit/6325223d274fb36845d781c05a9a06d217fee1c0))
* **panel:** preservar query strings y headers en proxy al bus interno ([156a9af](https://github.com/Zer0x25/sdk-bot/commit/156a9afe7ce78f26bc96a7d6cce6ddf2c026d715))
* **panel:** sesión OAuth en SameSite=Lax; state server-side ([f7719d8](https://github.com/Zer0x25/sdk-bot/commit/f7719d87423f903ddcdd25bc8dd3ef88f6a356bc))
* **panel:** sesión persistente con Max-Age además de Expires ([b639b63](https://github.com/Zer0x25/sdk-bot/commit/b639b638c3cfeb6bb489fc248fbdcada747f2303))
* **preload:** usar logPresencia.info en debug de precarga (craseba throw) ([d0bc185](https://github.com/Zer0x25/sdk-bot/commit/d0bc18542a35101c8fa1c0e2feb2a209a3312f9e))
* Refine 8s De-bounce timer to start only after client stops typing and postpones while actively composing ([c363be6](https://github.com/Zer0x25/sdk-bot/commit/c363be6bb0d4807d03ab9412645a3d18444b0ef0))
* Renew Safety Timeout dynamically during active typing so slow typists are never cut off ([e9b8d37](https://github.com/Zer0x25/sdk-bot/commit/e9b8d37c0ee6694bb8ffdd489bf40dba84790c07))
* Resolve Phone and LID dual candidate IDs in getCandidateIdsForPresence for bulletproof Baileys presence tracking ([f744c20](https://github.com/Zer0x25/sdk-bot/commit/f744c205c18199d3c8c32c0cc9db3deab0bb23fc))
* **sdk-bot:** evitar crash-loop por lock en contenedores PID 1 ([228b12e](https://github.com/Zer0x25/sdk-bot/commit/228b12e355dedcda820165b188430106e5c261e2))
* **sdk-bot:** evitar duplicados y completar instalador ([0f0a5a3](https://github.com/Zer0x25/sdk-bot/commit/0f0a5a317515b637c62505797aa8af0bc197000a))
* **sync:** exportar CHUNK_SIZE en messageSyncQueue (simetría con agenda) ([d654664](https://github.com/Zer0x25/sdk-bot/commit/d6546647decd0f658b021eeb3b479727073602c8))
* **sync:** procesar historial de mensajes por chunks (mismo patrón que agenda) ([9002307](https://github.com/Zer0x25/sdk-bot/commit/9002307cb3c24394a959f9bfd79a5bdc645e1803))
* **ui-movil:** pestaña Contactos optimizada para movil ([6c30a27](https://github.com/Zer0x25/sdk-bot/commit/6c30a274a68cee164382ddd4f71d71b179682f4b))
* **ui-movil:** scroll horizontal pestañas y wrap toolbar perfiles ([62eb765](https://github.com/Zer0x25/sdk-bot/commit/62eb76530d56f26f7bd3d16604ec23255c16829a))


### Performance Improvements

* **sync:** bajar CHUNK_SIZE 300→100 en colas de agenda y mensajes ([bbfd53f](https://github.com/Zer0x25/sdk-bot/commit/bbfd53f930dc91d9d2bec232668529eba201978c))

## [0.1.0]

- Initial tagged release. Homelab CI-gated deploy with `--force-recreate` and
  systemd --user boot unit.
