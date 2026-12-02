# Política temporal de borrado

El reset de fábrica sigue deshabilitado por las guardas de bus, CLI y self-chat. El runtime ya conecta el coordinador al preflight y wipe de `createResetWipeBridge`, pero las rutas de reset rechazan la solicitud antes de invocarlo. El coordinador conserva un preflight que falla cerrado por defecto para otros llamadores; `failClosedResetWipe` permanece disponible para los flujos legacy que no usan el puente. La conexión del puente no activa el reset ni autoriza por sí sola una purga.

## Inventario de rutas efectivas

El inspector comparte el resolvedor de rutas con los consumidores de estado del
Gateway. Lee la configuración efectiva de arranque para la sesión de WhatsApp,
contactos, settings, broadcasts, el archivo SQLite, adjuntos, cola persistente y
logs. Identifica también los sidecars SQLite, temporales conocidos y los
archivos heredados de cola cuyo nombre coincide con el que genera el Gateway.

La raíz de estado proviene de la configuración de despliegue. En local se usa
`gateway/`. El layout de Compose declara `/var/lib/sdk-bot` para el estado y
`/app/gateway/logs` como directorio separado reservado a logs del Gateway.
El llamador debe aportar esas raíces desde una fuente de confianza y aportar
las rutas de memoria, proveedores y lock del proceso Brain. Cuando Brain usa
rutas propias para perfiles o logs, el llamador también debe aportarlas.
Los candidatos deben ser rutas absolutas canónicas debajo de la raíz autorizada.
En el volumen separado de logs, el inventario selecciona únicamente
`gateway.log` y las rotaciones `gateway.<n>.log` de primer nivel.

El inventario protege la memoria Brain y sus sidecars, los proveedores,
perfiles, logs y archivos de entorno, así como los locks de ambos procesos,
la guarda del Gateway y el journal con su marcador. Rechaza colisiones,
symlinks, enlaces duros y tipos de archivo inesperados. Comprueba que las
raíces existan como directorios. La comprobación del montaje pertenece a la
validación del despliegue. El puente aislado repite el inventario bajo la
guarda de instancia y ancla el borrado a los descriptores aprobados.

El volumen de logs de Brain permanece protegido. Brain sigue activo durante la
coordinación y su writer no participa en el drenaje del Gateway; el wipe no
puede borrar esos logs con seguridad mientras el proceso sigue escribiendo.
El archivo de proveedores también permanece protegido porque Brain exige
`providers: "preserve"`. El aviso de reset identifica ambos como retenidos para
diagnóstico, recuperación y continuidad de credenciales.

## Contrato de un solo uso del coordinador

`resetCoordinator.run()` es de **un solo uso por instancia**. Dos purgas simultáneas sobre los mismos recursos del proceso nunca están permitidas: la primera cierra todos los recursos registrados y fija una época de Brain, así que una segunda purga operaría sobre bombas, adaptadores, journal y época ya cerrados. El pestillo `started` se libera solo cuando el intento es demostrablemente terminal y ninguna purga posterior puede solaparse: `RESET_RECOVERY_REQUIRED`, `RESET_WIPE_UNAVAILABLE`, `RESET_QUIESCE_TIMEOUT` y cualquier fallo previo a la purga devuelven el código real en un reintento, y el proceso debe detenerse y recuperarse (el journal sigue exigiendo recuperación). Tras una purga comprometida —`RESET_PARTIAL`, `RESET_POST_PURGE_FAILED`, `RESET_RESTART_PENDING` o resultado incierto (`purged: null`)— el pestillo permanece cerrado a propósito: nadie debe reintentar una segunda purga mientras la primera ya comprometió memoria. Un coordinador es un mango desechable: para cada intento nuevo se construye uno nuevo tras la recuperación. La liberación es una compuerta, no un bypass: nunca permite dos purgas solapadas ni convierte un fallo en reintento silencioso.

## Causas del drenaje

`resetLifecycle.quiesce()` devuelve `RESET_CLOSE_FAILED` con `causes`: los códigos específicos de cada cierre fallido y de cada operación admitida que falló. Un fallo de drenaje no se aplana: quien recibe el resultado distingue `RESET_RESOURCE_DRAIN_FAILED` de un fallo genérico sin perder información. Un cierre que no se detiene sigue devolviendo `RESET_QUIESCE_TIMEOUT`, y una operación admitida que falla no bloquea el drenaje de los demás recursos.

## Primitiva Linux aislada

El helper `native/reset-wipe-linux.c` recibe una ruta relativa y su tipo
(`file` o `dir`). El descriptor heredado 3 identifica la raíz autorizada abierta para lectura.
El descriptor 4 mantiene abierto el objeto aprobado por el llamador.
Los argumentos restantes identifican los descriptores heredados de los
objetos protegidos. El llamador debe fijar la identidad de la raíz y su
montaje, abrir los descriptores bajo exclusión y aportar todos los objetos
protegidos que existan. El helper reserva también los nombres del journal y
sus marcadores. La raíz misma queda fuera de la operación.

En el layout de dos volúmenes, el preflight exige un montaje persistente en el
punto exacto de logs, distinto del de estado, y un logger asociado a esa
identidad. Tras el recibo de Brain, el coordinador de prueba deja de admitir
escrituras al transporte y espera el drenaje y el cierre confirmado del worker
antes de entrar en `wiping`. Las llamadas posteriores al logger y a sus hijos
descartan la escritura. El puente vuelve a fijar ambos montajes, comprueba la
identidad registrada en el preflight y exige la confirmación del cierre.
Abre cada archivo de log bajo su propio montaje y protege el resto de ese
volumen. Los errores de cierre conservan `closing`. Una sustitución detectada
durante el borrado deja `wiping`. La futura conexión al runtime debe acreditar
la exclusión de cualquier otro escritor sobre los dos montajes.

La resolución usa `openat2` bajo descriptores de directorio y rechaza
symlinks, travesías fuera de la raíz y cruces de montaje, incluso bind mounts
en el mismo dispositivo. El helper exige que la raíz y los directorios
inspeccionados pertenezcan al UID efectivo y carezcan de escritura para
grupo u otros. Solo admite directorios y archivos regulares sin hardlinks.
La exclusión operativa debe impedir escritores del mismo UID o
privilegiados en el árbol, sus ancestros y la cuarentena. Un escritor con
esos permisos puede modificar objetos incluso mediante descriptores abiertos.
[openat2(2)](https://man7.org/linux/man-pages/man2/openat2.2.html)

Primero inspecciona el árbol. Después crea `.reset-wipe` con modo 0700 en
la raíz del mismo montaje, guarda la ruta de origen y sincroniza el registro
y sus directorios. `renameat2(RENAME_NOREPLACE)` traslada el candidato.
El helper compara el árbol capturado con lo planeado antes de retirar
entradas desde ese directorio privado. Una sustitución detectada se
restaura si el padre sigue siendo el mismo y el nombre sigue libre.
Si el origen fue ocupado, conserva ambas entradas. Un directorio de
cuarentena existente bloquea cualquier nuevo intento.
[renameat2(2)](https://man7.org/linux/man-pages/man2/rename.2.html)

El código 0 exige completar el borrado y las sincronizaciones del
directorio. El código 2 indica rechazo o restauración completa antes de
borrar entradas. El código 3 o una salida por señal exigen recuperación
manual. Los fallos intermedios pueden dejar `.reset-wipe/source` y los
datos restantes en `.reset-wipe/entry`. Si falla la última sincronización,
la cuarentena puede haber desaparecido y el journal deberá conservar la
fase de recovery. La primitiva borra entradas del sistema de archivos.
La recuperación revisa manualmente el origen y la captura.
[fsync(2)](https://man7.org/linux/man-pages/man2/fsync.2.html)

Las pruebas Linux compilan y ejecutan el helper sobre temporales con
`node --test tests/resetWipeLinux.test.js` desde el Gateway. La imagen Docker
lo compila en una etapa separada y lo instala como
`/usr/local/libexec/sdk-bot/reset-wipe-linux`, root-owned y modo `0555`. El
runtime arma el inventario con las rutas efectivas, el journal ya validado y
la guarda de instancia. El preflight también comprueba el montaje de logs
separado y la identidad del helper antes de autorizar el wipe. Esto deja el
puente listo para una prueba aislada, pero no admite una solicitud de reset:
`FACTORY_RESET_DISABLED` sigue bloqueando esa frontera.

## Contrato del journal y del arranque

La factoría `createResolvedResetJournal` valida el almacenamiento antes de crear el journal; el constructor de bajo nivel aún recibe un directorio confiable del llamador. Compose configura `SDK_RESET_JOURNAL_PATH=/var/lib/sdk-bot/.reset-journal.json` y `SDK_RESET_JOURNAL_DOCKER=1`; el valor local predeterminado es `gateway/.reset-journal.json`. En producción deberá configurarse explícitamente antes de desplegar el código que lo exija. El resolvedor exige un montaje en Docker, pero una ruta o punto de montaje no demuestran por sí solos persistencia al recrear el contenedor.

Los códigos públicos reservados son `RESET_JOURNAL_UNCONFIGURED`, `RESET_JOURNAL_STORE_UNAVAILABLE`, `RESET_JOURNAL_CORRUPT` y `RESET_RECOVERY_REQUIRED`. El bootstrap usa esos códigos para distinguir recovery de la disponibilidad operativa. Un journal presente o ilegible requiere recovery; únicamente podrá finalizarse automáticamente un `restart_pending` versionado, completo y verificado. Las fases anteriores, formatos antiguos y resultados inciertos no se borran ni se reanudan automáticamente.

J1 escribe `schemaVersion: 1`, `createdAt` y `updatedAt`, impone las transiciones `quiescing` → `purging` → `closing` → `wiping` → `restart_pending`, y conserva solo el recibo mínimo de Brain y conteos del wipe. El reporte de entrada exige arrays de strings para `deleted`, `missing` y `errors`, con `errors` vacío. El journal guarda los conteos, sin los textos de entrada.

`finalize(resetId)` solo acepta un `restart_pending` completo y del ID esperado. Antes de eliminar el journal, guarda una copia validada en `.reset-journal.lock` y sincroniza primero el lock y luego su directorio. Tras eliminar el journal, sincroniza el directorio otra vez. Solo entonces retira el lock. La última validación del directorio y del montaje ocurre con el marcador todavía presente. Si falla un paso antes de retirarlo, el recibo sigue disponible aunque ya se haya borrado el journal principal. El retiro del marcador confirma la operación. Un error posterior al cerrar el descriptor de solo lectura no cambia el resultado. El retiro del lock no requiere otro `fsync`: cualquier reaparición del marcador tras un corte deja recovery, y el borrado del journal ya estaba sincronizado. El inventario protege ambos archivos y sus hardlinks. La consulta vuelve a leer el journal si los dos archivos parecían ausentes. Así cubre el caso en que otro proceso publica el journal y retira el lock entre ambas lecturas. Un lock huérfano requiere reconciliación manual.

El acceso usa descriptores de Linux y `/proc/self/fd`. Cada componente se abre sin seguir enlaces y las operaciones se anclan al descriptor del directorio validado. Se vuelve a comprobar su identidad durante la operación. En Docker se compara el ID de montaje del descriptor con el punto exacto declarado en `mountinfo` y se rechazan los sistemas de archivos en memoria `tmpfs` y `ramfs`. Un cambio detectado devuelve `RESET_JOURNAL_STORE_UNAVAILABLE` y no redirige operaciones al reemplazo. Esta comprobación conserva la identidad durante la vida del objeto. Entre procesos, el operador debe conservar el mismo volumen de estado y controlar el directorio y sus ancestros. Un volumen vacío distinto montado en la misma ruta carece de la identidad del almacenamiento anterior. La [matriz J4](../../deploy/docker/README.md#matriz-aislada-de-recovery-j4) prueba la recreación con el mismo volumen.

`node index.js` valida el almacén y toma la guarda de instancia antes de consultar el journal. La consulta devuelve el registro y la presencia del lock del journal en la misma decisión. Si el resultado está vacío y sin lock, carga `runtime.js`. Si hay un `restart_pending` válido y sin lock, lo finaliza y vuelve a consultar con el mismo objeto antes de cargar el runtime. Cualquier fase anterior, estado no legible, almacén inválido o error de finalización activa recovery.

La guarda de arranque usa `flock` de Linux sobre `SDK_GATEWAY_LOCK_PATH.guard`, interpretado como el nombre del archivo de PID con el sufijo `.guard`. El archivo de PID conserva su formato y el descriptor de la guarda dura hasta que sale el proceso. El archivo `.guard` permanece en su sitio y no se debe borrar mientras pueda haber instancias. Un reset futuro que escriba el journal debe ejecutarse bajo la misma exclusión. En un host Linux fuera de Docker con `NODE_ENV=production`, declara `SDK_RESET_JOURNAL_DOCKER=0` y configura la ruta absoluta del journal en el directorio `gateway/` del repositorio. El almacenamiento debe existir. Plataformas sin el soporte Linux requerido quedan en recovery.

Recovery crea el lifecycle en fase `recovery`. El listener de salud en `STATUS_HOST` y `STATUS_PORT` responde 200 en `/health` con `ready: false` y 503 en `/ready`. En arranque normal, `/ready` responde 200 después de inicializar el runtime. El proceso en recovery registra el código, fase, ID y resultado de purga disponibles. Contactos, SQLite, adaptadores, monitores, temporizadores de trabajo y el bus normal quedan fuera de ese arranque.

El bus mínimo de recovery usa `INTERNAL_BUS_HOST` e `INTERNAL_BUS_PORT`. Exige la misma firma de Panel que la API v1, con verificación de actor, método, destino, cuerpo, expiración y replay. `GET /status` requiere `admin:write`. `GET /v1/session` requiere `conversations:read` y devuelve el actor verificado, política pausada en `ignored_all`, un cursor vacío con epoch propio del proceso y el diagnóstico. Las demás solicitudes con firma válida reciben 503 `RESET_RECOVERY_REQUIRED`. El diagnóstico está limitado al estado, disponibilidad, código, fase, ID y resultado de la purga. Los dos Paneles permiten actualizar esa lectura manualmente. El reset permanece deshabilitado.


## Integración del coordinador J5

El bootstrap entrega al runtime el mismo journal validado y la guarda de instancia
sigue en poder del Gateway. El bus interno y la confirmación de self-chat
comparten una entrada que comprueba `FACTORY_RESET_DISABLED` antes de invocar
el coordinador. El CLI local rechaza la operación antes de parar procesos. Se
retiran el borrado directo y el relanzamiento de las rutas de fábrica.

El runtime conecta `createResetWipeBridge` al coordinador con las rutas de
Compose: el estado y el journal viven en `/var/lib/sdk-bot`, el código del
Gateway en `/app/gateway` y sus logs en un volumen separado. Brain y Gateway
comparten la ruta explícita `/var/lib/sdk-bot/.brain.lock`; los perfiles de
Brain se exponen al Gateway en solo lectura para protegerlos en el inventario.
La imagen incluye el helper Linux de ruta fija, root-owned y modo `0555`.

La guarda del Gateway se conserva desde bootstrap y el preflight/wipe reciben
esa misma instancia. El preflight local con layout válido pasa sin escribir el
journal; el caso de logs en el mismo montaje que el estado falla cerrado. El
coordinador queda conectado, pero el bus, el CLI y la confirmación de self-chat
siguen rechazando la operación mientras `FACTORY_RESET_DISABLED` esté activo.
No se habilita Brain ni se ejecuta una purga o wipe.

El reinicio verificado desde `restart_pending`, el drenaje del self-chat, la
revisión del set de escritores y las matrices J4 de crash/recreación quedaron
cubiertos por pruebas aisladas. El PR #42 añade la prueba entre procesos y CI
pasó en Node 22 y 24, Brain y contratos. La revisión estática integral no
encontró un bypass de la guarda ni recovery que cargue runtime con un journal
incompleto. La integración dormida de BUG-085 queda cerrada.

La activación es una unidad separada. Antes de considerarla hay que verificar
el valor efectivo de `BRAIN_RESET_STATE_ENABLED` cargado desde `brain/.env` y
revisar la configuración real del despliegue. Las pruebas no ejecutan Brain ni
el wipe real. Mantener `FACTORY_RESET_DISABLED` activo hasta completar esa
unidad. BUG-083 no forma parte de esta unidad.

## Recibo durable de Brain

`POST /reset-state` exige una clave válida y la activación explícita
`BRAIN_RESET_STATE_ENABLED=1`. El cuerpo requiere `resetId` y
`providers: "preserve"`. La activación queda fuera de la configuración de
despliegue y del flujo de fábrica. `POST /reset-memory` conserva el alcance
de un chat.

Brain guarda el ID, la época y los conteos borrados en la base de memoria.
La purga de mensajes y generaciones, el avance de época y el recibo se
confirman en una sola transacción SQLite con sincronización `FULL`. La
base y los archivos de proveedores se conservan. Los recibos duran lo mismo
que la base, sin ventana de caducidad. Un ID usado devuelve la época y los
conteos del primer commit, incluso tras otros resets o al reabrir la base.
El checkpoint se informa por separado y puede devolver `busy`. Si falla
después del commit, un reintento con el mismo ID recupera el recibo.

El coordinador del Gateway dispone del cliente autenticado detrás del preflight
cerrado. Envía una sola solicitud con plazo para cabeceras y cuerpo, sin seguir
redirecciones. Requiere el mismo ID, una época positiva, conteos enteros
seguros, confirmación de que los proveedores se conservaron y un checkpoint
`TRUNCATE` completo con cero frames pendientes. Un error HTTP o de transporte,
un recibo inválido o un checkpoint ocupado dejan el journal en `purging` con
`purged: null`. El coordinador detiene el flujo antes de cerrar recursos u
ordenar el wipe. Los journals previos con `busy: true` quedan disponibles para
diagnóstico y requieren recuperación manual.

Chat, generación, invalidación y limpieza por chat comprueban la época de
admisión en sus transacciones. Brain devuelve HTTP 409 `RESET_EPOCH_CHANGED`
si alguna intenta leer contexto o escribir datos con una época anterior.
La garantía de idempotencia depende de conservar la base y sus recibos al
cambiar de almacenamiento o restaurar un respaldo.
