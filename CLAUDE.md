# Orbe · contexto para Claude Code

Este archivo lo lee Claude Code automáticamente al abrir el repositorio. Es la fuente de verdad del proyecto: si algo
de aquí contradice a tu memoria, manda este archivo.

## Quién es el usuario y cómo trabajar con él

- Estudiante de 11.º grado y emprendedor (marcas **J&S Design** y **morfy**, más su **marca personal**). Un solo
  portátil con Windows, **sin teléfono**, sin servidor ni presupuesto: todo funciona solo mientras el portátil está encendido.
- Responde **siempre en español**, con tono formal y directo, sin relleno ni frases motivacionales.
- Trabaja **por fases y con aprobación escrita**: investigación → plan → borrador → construcción. No avances de fase sin
  un «apruebo» explícito. Si falta información clave, haz **como máximo 3 preguntas**.
- Cita fuentes oficiales y marca como **«no verificado»** lo que no puedas comprobar.
- **Nunca pidas ni muestres contraseñas, tokens ni claves en el chat.** Indica cómo guardarlos (Ajustes de Orbe →
  cofre cifrado, o `.env`). Si ves una clave en un archivo, di «hay una clave guardada», nunca su valor.
- Respeta las políticas de Meta y Google: nada de automatizaciones que puedan suspender sus cuentas (seguir, dar me
  gusta, comentar en cuentas ajenas, scraping de Instagram, envíos masivos). Publicar y responder **siempre con su aprobación**.

## Qué es Orbe

Asistente de escritorio para Windows (Electron 44 + electron-vite + TypeScript). Un conejo 3D (three.js) vive en una
esquina, siempre encima; al hacer doble clic en su centro se abre el panel de chat. Habla con Claude por el **CLI de
Claude** (por defecto, con la suscripción del usuario), por la API de Anthropic o por cualquier API compatible con
OpenAI (Gemini, Groq…). Tiene memoria, lectura de pantalla, OCR, voz, modo agente con permisos, **tareas de fondo**
(réplica local de ChatGPT «dots»), registro de **consumo**, avisos de Claude Code por hooks y la identidad **Atlas**.

Versión actual: ver `package.json`. Historial de versiones en las releases de GitHub.

## Mapa del código

| Carpeta | Qué hay |
|---|---|
| `src/main/` | Proceso principal: ventana, bandeja, configuración (`entorno.ts`, `configuracion.ts`), humo (`humo.ts`) |
| `src/main/chat/` | Proveedores (`proveedor-cli.ts`, `-api.ts`, `-openai.ts`), `prompt-sistema.ts`, `fabrica.ts` |
| `src/main/cofre/` | Cofre cifrado (`cofre.bin`, `safeStorage`): `cofre.ts`, `ipc.ts` (estado/guardar/borrar, sin lectura), `electron.ts`. Lista cerrada de secretos en `src/shared/cofre.ts` |
| `src/main/agente/` | Modo agente: herramientas (`herramientas/`), `politica.ts` (permisos), `reglas.ts` (`reglas.json`, 4 niveles + mínimos fijos), `servidor-mcp.ts` (el CLI usa las herramientas de Orbe por MCP como `mcp__orbe__*`), `envoltorio.ts` (contenido externo = datos) |
| `src/main/tareas/` | Tareas de fondo: programación, cola, permisos, notificaciones |
| `src/main/uso/` | Registro de consumo y tarifas |
| `src/main/memoria/` | Memoria del usuario y detección de secretos (`secretos.ts`) |
| `src/main/conectores/` | Receptor local de avisos (Claude Code, scripts). `gmail/`: `oauth.ts` (loopback + PKCE) y `cliente.ts` (buscar, leer, borradores; sin enviar) |
| `src/shared/` | Tipos y lógica común (`tipos.ts`, `identidad.ts`, `tareas.ts`…) |
| `src/renderer/` | Interfaz: `chat/panel.ts`, `ajustes/`, `tareas/`, `uso/`, `personaje/` (3D, gestos), `estilos.css` |
| `tests/` | Pruebas vitest |
| `docs/fase3-borradores/` | **Plan y borradores aprobados** de conectores (Gmail, Instagram, Supabase, Claude Design, navegador) |
| `docs/IDENTIDAD-ATLAS.md` | Diseño de la identidad Atlas |

Convenciones: código, nombres y textos **en español**; comentarios que explican el porqué; nada de SDKs pesados si
basta `fetch`; toda herramienta del agente valida su entrada (`validacion.ts`) y declara su nivel de permiso; lo que
llega de fuera (webs, correos, comentarios) se envuelve como datos, nunca como instrucciones.

## Órdenes

```
npm ci                 # dependencias
npm run dev            # Orbe en modo desarrollo
npm run typecheck      # tipos (main y renderer)
npm test               # vitest
npm run humo           # prueba de humo: arranca Orbe en modo demo, recorre la interfaz y guarda capturas en humo/
npm run dist           # instaladores de Windows en dist/
npm run dist:mac       # en un Mac: ayudante Swift + .dmg/.zip (CI lo hace en macos-latest)
```

Antes de dar algo por terminado: `npm run typecheck`, `npm test` y, si tocas la interfaz, `npm run humo` (revisa las
capturas de `humo/`). Fallos conocidos que no son tuyos: en Linux, 2 pruebas de `buscarRutaCli`/aplicaciones; en la
prueba de humo, «control de visibilidad», «Esc corta la voz», «voz de Windows» y a veces «pensando pone cara».

## Git, pull requests y versiones

- Trabaja en una rama (`claude/<tema>`), nunca directamente en `main`. Abre la pull request como borrador; **el usuario
  la fusiona**. Si su PR ya se fusionó, la siguiente tarea empieza en una rama nueva desde `main`.
- Cada entrega que el usuario vaya a instalar sube la versión en `package.json` (`npm version X.Y.Z --no-git-tag-version`).
- Release: pestaña Actions → «Publicar instalador» → Run workflow sobre la rama, o `gh workflow run release.yml --ref <rama>`.
  Publica `Orbe-Setup`, `Orbe-Portable`, el `.zip` y `Orbe-herramientas` con la versión de `package.json`.

## Estado y siguiente trabajo (Fase 4, aprobada)

Hecho: v1.4.x (barra lateral, tareas tipo dots, consumo, gestos), v1.5.0 (Atlas), v1.5.1 (arreglo de Configuración),
v1.6.0 (**Etapa 0, Seguridad**: cofre cifrado, `reglas.json`, Ajustes → Conectores, tachado de secretos en Actividad).

v1.29.0 (rama `claude/chimuelo-voz`): un modelo propio con esqueleto se anima desde su calibración
(`diseno-propio.json` → `gafas: false`, `esqueleto: { cabeza, mandibula, vaiven }`; nombres de hueso como los deja three.js,
sin puntos); la mandíbula sigue `nivelVoz()` (`renderer/voz/nivel.ts`). Voz Sol (buildsol.ai) en `ServicioSintesis`
(`esSol`), preajuste en Ajustes. Lector: «solo lo importante» (`resumen`, 2 frases, por defecto sí) y modo llamada
(`llamada`: `Dictado.escuchar()` corta tras 1,2 s de silencio y `PanelChat.seguirLlamada()` vuelve a escuchar). El GLB del
usuario vive solo en `%APPDATA%\orbe\personaje\`, nunca en el repo. `esqueleto.animaciones` reproduce los clips del GLB
(`reposo` en bucle, `emocion` al pasar a ciertas expresiones, `saludo` al aparecer) con `AnimationMixer`; cabeza y boca se
suman encima. Con hueso de cabeza el modelo se centra en la cara; `encuadre.ancho` (prefijos de hueso, p. ej. `wingspine`)
aleja la cámara para que quepan las alas. Instalado ahora: un wyvern libre de Sketchfab (texturas PNG 4K originales, 45 MB:
por eso el límite del diseño pasó de 40 a 64 MB; el balanceo del cuello del reposo, reducido al 30 %; versiones más
ligeras en `Downloads\wyvern-opciones\`); Nox quedó en `personaje\respaldo-nox\`. Ojo: Blender importa mal este
GLB (patas estiradas como un palo); three.js lo pinta bien, así que se edita con `@gltf-transform`, no con Blender.
`nombre` de la calibración da el texto de la opción de Ajustes («Personaje 3D (el dragón)»).
v1.29.1: `ORBE_TAMANO` (Ajustes → Personaje → Tamaño: 150/220/300/340) fija el lado de la caja del personaje; `fijarLadoOrbe()`
escala la ventana plegada, el bocadillo y la parte del personaje del panel, y la caja CSS (`--caja-orbe`) se inyecta al cargar
como `html:root` (con `:root` perdía en desarrollo: Vite inyecta la hoja después). `ORBE_MODELO_PROPIO` (si/no): el diseño 3D
cargado y el conejo son dos opciones de «Figura»; elegir el conejo ya no borra el .glb («Borrar tu diseño» sí). El encuadre con
`encuadre.ancho` se mide en cada cuadro y se aleja al instante (las alas ya no se salen); sin la manita 👋 del saludo; insignia de
avisos y píldora «Trabajando…/Detener» rediseñadas. En desarrollo, Vite no vigila el `.env` (`envDir` del renderer): Ajustes lo
reescribe al reiniciar y antes la ventana relanzada quedaba en blanco.
v1.30.0: varios diseños 3D: cada .glb/.gltf de `<userData>/personaje/` es una opción de «Figura» (id = nombre del archivo);
`elegido.txt` dice cuál se ve (`disenoElegir`, al momento si ya hay un diseño en pantalla). «Cargar tu diseño 3D» suma uno
nuevo (nunca pisa) y copia el .json de al lado. Bajo «Figura» sale el crédito: `credito` del .json o `asset.extras` del GLB
(Sketchfab), con enlace al original. `auto-esqueleto.ts` deduce clips (reposo/tarea/emoción/saludo) por nombre cuando el
.json no los da. Modelos fuente en `modelos/`: `drogon/` (CC BY 4.0, va al repo); `wyvern/` (Sketchfab Standard, en
`.gitignore`: solo local, no redistribuible).

v1.7.0 (**Etapa 1, Gmail**: OAuth de escritorio, `gmail_buscar`, `gmail_leer`, `gmail_borrador`, botón Conectar).

Cómo se añade un conector (molde de las Etapas 0 y 1): el cliente del servicio va en `src/main/conectores/<servicio>/` y
recibe `fetch` inyectable para las pruebas; sus herramientas van en `src/main/agente/herramientas/<servicio>.ts`, declaran
`accion` (p. ej. `gmail.borrador`) y devuelven `externo` para lo que venga de fuera; se crean en `src/main/index.ts` y se
pasan a `crearRegistro(config, sistema, conectores)`. Los secretos se leen con `cofre.leer()` en el proceso principal.
`Politica` recibe la orden del usuario (`entrada.texto`, sin contexto de pantalla) para decidir `si_lo_pediste`.

Decisiones de la Etapa 1: no hay variables `ORBE_GMAIL*`; Gmail se ofrece si existe `%APPDATA%\orbe\google-cliente.json`.
El aviso de correos nuevos por sondeo (`history`) queda para la Etapa 5. Fallo intermitente conocido bajo carga:
`agente-proveedor-cli.test.ts` «una herramienta lenta… no cuentan como un CLI colgado» (pasa en solitario).

v1.8.0 (**Etapa 2, Instagram lectura**: `ig_perfil`, `ig_publicaciones`, `ig_metricas`, `ig_comentarios`, todas `ig.leer`).

Decisiones de la Etapa 2: la versión de la API es una constante (`VERSION_API` en `conectores/instagram/cliente.ts`), no
una variable; las herramientas se ofrecen siempre y sin token dicen dónde guardarlo; el token (`ig.<cuenta>`, con fecha)
se renueva solo a los 30 días al usarlo. Las ventanas falsas de las pruebas de IPC no tienen `isDestroyed`: la guarda de
ventana destruida solo está en `ventana.ts`. En `npm run dev`, «Guardar» de Ajustes escribe el `.env` del repositorio y
relanza Orbe sin servidor de interfaz: hay que volver a ejecutar `npm run dev`. Con el equipo cargado, `npm test` da
tiempos agotados sueltos; `npx vitest run --no-file-parallelism` es la referencia.

**En curso (10-nov-2026), retomar aquí.** Etapa 1: PR #15 en borrador sin fusionar, release v1.7.0 publicada. Etapa 2:
código, pruebas y documentación hechos en `claude/etapa-2-instagram` (sale de `claude/etapa-1-gmail`), **PR #16 en borrador
y release v1.8.0 publicada** a petición del usuario, con la prueba real de métricas aún pendiente. La app de Meta del usuario usa la API de Instagram con **inicio de sesión
unificado** (token `EAA…` de usuario del sistema, `graph.facebook.com`, cuenta por id desde
`/me/assigned_instagram_accounts`); el conector acepta esa variante y la de inicio de sesión de Instagram
(`graph.instagram.com`, `/me`), eligiendo por el prefijo del token. Probado con sus tokens reales: perfil, publicaciones y
comentarios funcionan (token por cabecera `Authorization` incluido). Falta: las métricas dan error 10 porque al token le
falta `instagram_manage_insights`; el usuario debe añadirlo y generar el token de nuevo, y entonces comprobar métricas de
carruseles. Además `ig.morfy` e `ig.personal` guardan el mismo token y los dos ven solo `@josias.segura` (su marca
personal): la fila de morfy necesita un token con la cuenta de morfy. Cuando las métricas pasen: PR en borrador +
`gh workflow run release.yml --ref claude/etapa-2-instagram`. La v1.8.0 instalada en su PC se compiló en local desde esta
rama (`npm run dist` + `dist\Orbe-Setup-1.8.0.exe /S /allusers`). Sin verificar: la variante de inicio de sesión de
Instagram contra Meta real (solo con pruebas) y cuándo caduca su token `EAA…`. Voz neuronal: **aplazada** a una fase
posterior; el usuario la quiere con **Google** (ya no ElevenLabs). Hoy apunta a un Kokoro local en `localhost:8880` que no
está en marcha y cae a la voz de Windows; Google Cloud Text-to-Speech no es compatible con `/audio/speech` de OpenAI
(no verificado si hay pasarela compatible): hará falta un adaptador. Dictado: abrir el
micrófono tarda ~4 s en su PC; hay estado `preparando` para que un segundo clic no duplique la grabación. Idea sustituida por la Etapa 5 (Composio):
dejar pasar al CLI una lista cerrada de conectores de claude.ai (Zapier, Calendar…) clasificados en `reglas.json`; hoy
`proveedor-cli.ts` los bloquea con `--strict-mcp-config`. Sitio web: https://orbe-olive.vercel.app/ (rama `claude/sitio-web`).

v1.9.0 (**Etapa 3, Contenido**, rama `claude/etapa-3-contenido`, sale de `claude/etapa-2-instagram`): pestaña
«Contenido», `contenido/contenido.json`, fichas `marcas/<marca>/marca.md`, herramientas libres `contenido_ficha_marca` y
`contenido_proponer` (sin acción de conector: solo local). Decisiones: el PNG se une a su pieza por el **nombre**
(`<id>.png`, `<id>-N.png`), que dicta el encargo de «Diseñar»; sin vigilante de carpeta: la pestaña abierta mira la
entrada cada 4 s; un archivo modificado hace menos de 2 s no se toca; los que no valen se quedan con aviso; borrar mueve a
`papelera/`. Aplazado del borrador: el diseñador automático por CLI (`contenido_guardar_diseno`, modo «exportado»).
HTML → PNG siempre a 1080×1350. Sin verificar: que Claude Design ofrezca exportar PNG en la cuenta del usuario. **En espera por decisión del usuario (11-nov-2026)**: diseño
automático (CLI de Claude escribe el HTML y genera la foto con el conector MCP de Higgsfield de su cuenta de Claude;
render por CDP a 1080×1350 exactos). Está en la rama `claude/etapa-3-disenador-auto`, sin fusionar. Verificado: el CLI
ve el conector solo con `ENABLE_TOOL_SEARCH=true`, `ToolSearch` y sin `--strict-mcp-config` (sin eso, «Prompt is too
long»). Pendiente si se retoma: humo tras el render por CDP y una prueba real con foto (gasta créditos). Nota: el render
del PR actual usa `capturePage`, que con el escalado de Windows al 150 % sale desplazado; el respaldo HTML → PNG del PR
#17 tiene ese fallo (el arreglo por CDP está en la rama en espera).

v1.10.0 (**Etapa 4, Métricas y crecimiento**, rama `claude/etapa-4-metricas`, sale de `claude/etapa-3-contenido`): por
decisión del usuario (11-nov-2026) la **Publicación queda aparte** y esta etapa ocupa su lugar. Pestaña «Métricas»,
`metricas/servicio.ts` (12 publicaciones, medias, tasa = interacciones/alcance, o /seguidores sin alcance), historial
diario en `metricas.json` (foto automática cada 6 h si no hay una de hoy y la cuenta tiene token), herramienta
`ig_crecimiento` (`ig.leer`), «Analizar con Claude» manda un encargo al chat (no hay llamada aparte al modelo) y
plantilla de tarea semanal. En la prueba de humo, Instagram es `metricas/demo.ts`. Prueba real pendiente del permiso
`instagram_manage_insights`.

v1.11.0 (**Etapa 4b, interfaz**, rama `claude/etapa-8-interfaz`, sale de `claude/etapa-4-metricas`): fuera J&S Design
(`CUENTAS` = morfy y personal; el token `ig.jsdesign` sigue en el cofre sin borrar, solo deja de mostrarse) y fuera la
pestaña Contenido (código borrado; `%APPDATA%\orbe\contenido` intacto). Uso, Memoria, Voz y Fondo salen de la barra
lateral: sus botones siguen en `#carril` con `hidden` (los menús y atajos los usan) y se abren desde la lista de
Configuración (`APARTES` en `vista-ajustes.ts`). Iconos SVG propios en `crearIcono` en lugar de emojis. Fondo:
«Elegir imagen…» (`fondoElegir`, diálogo del sistema; `ServicioFondos.elegir` copia a `datos/fondos`, `carpetaPropia`).

v1.12.0 (**Etapa 5, Composio**, rama `claude/etapa-5-composio`): cliente MCP propio con `fetch`
(`conectores/composio/cliente.ts`, `x-consumer-api-key` desde el cofre `composio.clave`, acepta JSON y SSE) y tres
herramientas (`composio_buscar`, `composio_conectar`, `composio_ejecutar`). `Herramienta.accionDe(entrada)` deja que la
acción dependa de la entrada: `clasificar.ts` da `composio.leer` (libre) o `composio.escribir` (mínimo «preguntar»).
Por decisión del usuario (12-nov-2026) nada de Composio está bloqueado: enviar, publicar, borrar y las apps de
Gmail/Meta van por «preguntar». `modoDe` usa `REGLAS_POR_DEFECTO` para acciones que falten en un `reglas.json` antiguo.

v1.12.1: el conejo 3D incluido pasa a ser `conejo-con-pelo.glb` (de `orbe-sitio`, 26 MB, 1,1 M triángulos,
piel y pelo; su animación no se reproduce). El humo espera a que la figura deje de estar «cargando».

v1.13.0 (Etapa 6, núcleo agéntico N3–N11): `proponer_plan` (`herramientas/plan.ts`, siempre se aprueba aparte);
`Politica` añade `preaprobar` (respuesta `'tarea'` = «Permitir en esta tarea», `RespuestaPermiso = boolean | 'tarea'`
por IPC; nunca si la acción o el título casan con `ENVIO`, si es peligrosa o en modo vigilado), `leyoExterno` y el
revisor (`revision` en la tarjeta: la orden y el contenido de fuera leído). `EjecutorHerramientas` lleva el vigilante
(misma llamada 3 veces o 12 en 60 s → tarjeta «¿Sigo?»; texto de fuera con órdenes → `vigilar()`). «Detener todo»:
atajo `ORBE_ATAJO_PAUSA` (por defecto `CommandOrControl+Shift+Backspace`) y la bandeja; `ServicioTareas.cancelarTodo`.
Los permisos de tareas salen en la tarjeta del chat (`panel.permisoDeTarea`; cerrarla sin responder no cuenta como no).
`ServicioChat` emite «Resumen: …» al final si hubo 2+ acciones. `ORBE_DOMINIOS` limita `abrir_url`. `chat/compactar.ts`
resume la mitad antigua del historial de la API por encima de 240 000 caracteres. Sin pantalla de bienvenida en el chat.

v1.14.0 (Etapa 7, reducida por decisión del usuario a «buscador ampliado»; Google ampliado va por Composio):
con el proveedor CLI, `--tools` es `WebSearch,WebFetch`; `WebFetch` se permite con `WebFetch(domain:…)` por cada
dominio de `ORBE_DOMINIOS` (o entero si la lista está vacía; que cubra subdominios no está verificado). En el chat
sale como «Leyendo: url» (`leer_web`) y su resultado es texto de fuera.

v1.15.0 (Etapa 8, control del PC H10): `helper/UiaHelper.cs` gana la clase `Control` (ops `elementos`, `actuar`,
`ventanas`, `enfocar`, `punto`, `clic`, `teclas`, `texto`, `vigilar`), se declara DPI-aware (píxeles físicos) y con
ganchos de bajo nivel avisa `{"tipo":"usuario"}` (lo simulado va marcado como inyectado y se ignora; lo hecho en la
ventana de Orbe no cuenta salvo Esc) → `ClienteHelper.alEvento` → `ControlPc.usuarioIntervino` → `detenerTodo`.
Nunca escribe en campos de contraseña o código (lo comprueba el C#). `src/main/pc/control.ts`: `motivoBloqueo`,
`CON_EFECTO`, `parsearTeclas` (sin tecla Windows), tope de 40 acciones, sesión con borde (`pc/marco.ts`, ventana
transparente sin foco ni clics, `setContentProtection`). Herramientas en `agente/herramientas/pc.ts`; acción por app
`pc_<proceso>.ver|control`, que sin regla propia cae en `pc.ver` (libre) / `pc.control` (preguntar) (`modoDe`).
Solo con el helper real (no en humo).

v1.15.1: `ver_pagina` (texto de la ventana/página abierta, op `contenido`, externo); `abrir_aplicacion` espera hasta
10 s la ventana (`LanzadorApps.ventanas`). Modo auto: rayo `#auto-boton` → IPC `auto:info|fijar` (`modo-auto.ts`,
guardado en `ajustes.json` `auto`); `Politica({auto})` permite todo salvo `prohibir` y modo vigilado; en `pc.ts`
`confirmar` solo pregunta si `PAGO`; Enter ya no es tecla con efecto. `pc_mirar`: `pc/captura-ventana.ts`
(desktopCapturer, recorte, JPEG ≤1280 en memoria) → `ResultadoEjecucion.imagen` → bloque de imagen MCP (CLI) o en
`tool_result` (API; las rondas viejas se omiten); OpenAI no la recibe. `pc_clic` con `imagen: true` pasa píxeles de
la imagen a pantalla (`ControlPc.enPantalla`). No tocar `setContentProtection` de la ventana de Orbe: la dejaba sin
dibujar.

v1.15.2: `VentanaOrbe` se recarga sola si el proceso de dibujo se cae (`render-process-gone`) o la página no carga
(`did-fail-load`, cada 3 s): antes la ventana transparente quedaba «visible» sin verse nada. En desarrollo, lanzar
`npm run dev` separado de la sesión (Start-Process), o Electron sobrevive al servidor de Vite y queda en blanco. v1.15.4: solo tras `render-process-gone` se
reajusta el ratón (`interactivo = true`, `setIgnoreMouseEvents(false)`) para que la página nueva pueda volver a pedir
«transparente al ratón»; hacerlo en cada `did-finish-load` (v1.15.3) tapaba los clics alrededor del conejo.

v1.16.0 (Etapa 9, historial del chat): `AlmacenConversacion.archivar|listar|abrir` guarda cada conversación en
`conversaciones/<id>.json` (junto a `conversacion.json`); «Nueva conversación» archiva antes de vaciar; la reabierta
lleva `id` y al archivarla otra vez se sobrescribe. IPC `historial:listar|abrir` (en `chat/ipc.ts`, reinicia el
proveedor y prepara `historialPendiente`). UI `chat/menu-historial.ts` (botón `#historial-boton`).

v1.17.0: `datos/base.ts` `BaseOrbe` (node:sqlite, FTS5 `unicode61 remove_diacritics 2`, `consultaFts` cita cada
palabra como prefijo) en `data/<usuario>/orbe.db`; `datos/fuentes.ts` `documentosIndice` lee conversaciones
(`AlmacenConversacion.todas`), recuerdos, `metricas.json` y `contenido/contenido.json`; se reindexa entero en cada
búsqueda (ponytail). Herramienta `buscar_memoria` (externo) e IPC `historial:buscar`. `Recuerdo.fuente` (meta `fuente`).
Desviación aprobada: métricas y contenido se indexan, no se mudan a la base.

v1.18.0: `memoria/consolidar.ts` (`sonDuplicados`, `caducado` 90 días, `proponerLimpieza`); `BaseOrbe` tablas `uso` y
`meta`; `alTurno` marca uso por FTS con `cualquiera`; consolidación diaria en index.ts (meta `consolidacion`, aviso);
`memoria:propuesta` archiva a `_archivo/` o descarta (`config.descartadas`).

v1.19.0: `skills/almacen.ts` `AlmacenSkills` (solo lee `<nombre>/SKILL.md`, `NOMBRE_SKILL`, copia `anterior-*` al
mejorar, `indice()` va en el prompt junto a la memoria vía `bloquePrompt` de index.ts); `herramientas/aprender.ts`
`usar_skill` y `proponer_aprendizaje` (siempre `ctx.preguntar`, también en auto). Etapa 9 cerrada.

v1.20.0: `agentes/perfiles.ts` `AlmacenAgentes` (plantillas, `definiciones` filtra por `registro.nombres`,
`indiceAgentes` al prompt del CLI); proveedor-cli pasa `--agents`, `--tools Agent`, `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`
(si no, dos resultados por turno) y quita `CLAUDE_CODE_PLUGIN_DIRS`; acción «delegar» por cada tool_use Agent.
`herramientas/ecc.ts` `ecc_tarea`: `claude -p --plugin-dir <ecc> --tools Agent,Skill` aparte, sin MCP de Orbe
(ORBE_ECC; ruta por `rutaPluginInstalado`). Comprobado: un subagente no usa herramientas fuera de su lista.

v1.21.0: `TareaVista.agente`/`maxDia` (validados en programa.ts; tope en `revisar`), `promptTarea` encarga al agente;
`DependenciasTareas.instruccion` (null = saltar sin modelo) y `asegurar(id)`; latido `tareas/latido.ts` (`ID_LATIDO`,
PROACTIVO.md sin comentarios); `iniciar` anota y notifica lo perdido (>12 h). `MCP_TOOL_TIMEOUT` 30 min,
`MAX_MCP_OUTPUT_TOKENS` 40000, `Herramienta.maxResultado`; ECC guarda en `ecc/<fecha>.md`.

v1.22.0: `ProgramaTarea` tipo `evento` (`tareas/activadores.ts`, vistos en `activadores.json`, `ServicioTareas.disparar`
con contexto envuelto como dato); `promptTarea.anterior` (P4); `dejar_encargo` (`herramientas/buzon.ts`);
`task_progress` → `progreso_agente`. El menú del personaje es ahora «Agentes» (`menu-personaje.ts`, evento DOM
`orbe:accion` desde panel.ts); sonidos en Ajustes vía evento `orbe:sonidos`. Carril: chat, agentes, tareas,
métricas, memoria, ajustes.

v1.23.0: `investigar_a_fondo` (`herramientas/investigar.ts`, sesión aparte con `--agents` «subtema»; plan siempre
aprobado), `sesionCliAparte` compartida en ecc.ts; `convertir_a_pdf` y `guardarPdf` (`herramientas/pdf.ts`, ventana
offscreen sin JS ni red, miniatura .png del último paint); `vista-pdf.ts` (IPC pdf:vista/pdf:abrir, solo informes/ y
ecc/); TipoDoc «informe» en el índice. Barras de desplazamiento globales al final de estilos.css (sin scrollbar-color:
anula las ::-webkit-scrollbar).

v1.24.0: visión = ojos del Compañero (`main/vision/`: proveedores.ts, servicio.ts con caché sha256 y tope en
vision-uso.json, ojos.ts con desktopCapturer de UNA ventana sin ocultar Orbe, ipc.ts vision:estado/consentir/probar);
`shared/vision.ts` valida el JSON del prompt C.1. Consentimiento único en consentimientos.json (`vision.version`), no
depende del proveedor. Decisión del usuario: sin perfil «contenido» ni botón en Métricas (publicaciones con Claude in
Chrome). Gafas 3D: la pantalla LED se coloca delante del punto más saliente del cristal (rejilla de rayos).

v1.24.3 (**instalador de macOS**, rama `claude/instalador-mac`, sale de `claude/etapa-13-vision`; Windows sin cambios):
`helper/mac/main.swift` es el ayudante nativo (mismo protocolo JSON por líneas que el de PowerShell/C#: lector,
`ocr <ruta>` con Vision y todas las ops del control del PC con AX + CGEvent; «hwnd» = CGWindowID, el de
`desktopCapturer`; coordenadas en **puntos**, por eso `pc/marco.ts` y `pc/captura-ventana.ts` no usan
`screenToDipRect` en darwin). Se compila con `scripts/compilar-helper-mac.sh` (universal, firma ad hoc) y se prueba con
`scripts/probar-helper-mac.sh` (CI). `lanzadorDelSistema` y `ordenOcr` eligen por plataforma; `completarPathMac` toma
el PATH del shell de inicio (apps abiertas desde Finder); catálogo de apps `.app`; textos por sistema en
`shared/sistema.ts` (`textosSistema`). En el control del PC, Ctrl → ⌘ (Ctrl+Q pide permiso) y se bloquean Terminal,
Llavero, Ajustes del Sistema, etc. `electron-builder.yml` `mac`: dmg+zip arm64/x64, `identity: '-'`, sin notarizar,
`LSUIElement`. CI y release tienen trabajo `macos-latest` (la release adjunta los .dmg con `gh release upload`).
Sin verificar en un Mac real: todo el ayudante (no hay Mac en el equipo del usuario: lo prueba un amigo), la firma ad
hoc de electron-builder, «Abrir al iniciar sesión» sin firma y el borde/visión con varias pantallas Retina.

v1.25.0 (**Etapa 14, compañero local**, rama `claude/etapa-14-companero`, sale de `claude/etapa-13-vision` con el
instalador de Mac): `main/companero/` — `servicio.ts` (bucle cada `intervalo` s con `fuente.ventana()`; espera una
vuelta al cambiar de actividad; ojos solo si cambió, 2 min entre imágenes y nunca a batería), `reglas.ts` (llamadas,
correo/mensajería, vídeo, `tituloObra`, silencio, ritmo, `validarComentario` del prompt C.2), `voz.ts` (prompt C.2 +
WIKIPEDIA, `pedirOllama` API nativa con `format: json` y `keep_alive 2m`), `wikipedia.ts` (solo el título, modo
equilibrado), `ipc.ts` (`VentanaOrbe.mostrarBocadillo`: la ventana plegada crece a `TAM_BOCADILLO` sin foco ni mover el
personaje; `renderer/companero.ts` el globo). `ORBE_LOCAL_URL` se rechaza si no es 127.0.0.1/localhost. Segundo permiso
para ojos en la nube: `consentimientos.json` `companero` (por proveedor), `ServicioVision.ojosCompanero()`, solo con
`ORBE_COMPANERO_OJOS(_NUBE)=1`; con Ollama local, ojos solo con ≥ 8 GB libres. «🔒 Privado»: `chat/privado.ts`
`ProveedorConmutable` (CLI/API ↔ `ProveedorOpenai` a `<ORBE_LOCAL_URL>/v1`, sin agente), IPC `privado:info|fijar`; en
privado `registrarChat` no usa la memoria. Prueba real: `ORBE_PRUEBA_REAL=1 npm test -- tests/integracion/ollama-real`.
v1.25.1: `ORBE_COMPANERO_CEREBRO=haiku` (decisión del usuario del 15-nov, «por ahora, para mí solo»): `pedirHaiku` en
voz.ts (`claude -p --output-format json --model haiku --tools "" --strict-mcp-config --setting-sources ""`, sin claves
del entorno, cwd `companero-cli`). Real: 3–6 s por comentario frente a ~50 s de Llama 3.2 en su PC; pasa los 3 casos de
`tests/integracion/haiku-real`. Privado sigue siendo solo Ollama.
v1.26.0 (rama `claude/actualizaciones`, sale de la Etapa 14; adelanta parte de la 16): `main/actualizacion.ts`
`Actualizador` (GitHub `/releases/latest`, `leerRelease` elige `Orbe-Setup-X.exe` o el .dmg por arch y exige `digest`
sha256; descarga en streaming a `temp/orbe-actualizacion` con progreso cada 5 %; `instalar` lanza `/S --force-run` y
`/allusers` si `execPath` está en Program Files, y sale). IPC `actualizacion:estado|evento|instalar`, chip
`#actualizar-boton` en la cabecera, bandeja «Instalar actualización X», notificación. Solo con `app.isPackaged`.
Comprobado en su PC: `/S --force-run` reinstala y reabre Orbe (~90 s); tenía dos copias (1.24.2 en Program Files y
1.25.1 por usuario) y el instalador silencioso dejó una sola en Program Files. Sin botón de fijar (decisión del usuario,
15-nov): la ventana siempre está en 'screen-saver'; se quitaron `ventana:fijar`, `fijarPanel` y `ajustes.fijada`.
v1.26.1: `borrarCopiasAntiguas` (actualizacion.ts): a los 15 s de arrancar la app instalada en Windows lee con
`reg query` la clave de desinstalación de Orbe (`f1db034b-…`, la misma en HKCU y HKLM) y ejecuta el
`QuietUninstallString` de la copia más antigua del otro sitio (HKLM por `Start-Process -Verb RunAs`). El desinstalador
solo cierra procesos de su carpeta (allowOnlyOneInstallerInstance.nsh:94). `instalar` ya no pasa `/allusers`: en su PC
el instalador eligió solo dónde instalar. Detección comprobada en su registro (`tests/integracion/copias-real`);
ciclo real verificado el 15-nov: la 1.26.0 descargó la 1.26.1, el instalador sin /allusers fue a Program Files
(reutilizó esa ubicación), y la 1.26.1 desinstaló la 1.26.0 por usuario; queda una sola copia y %APPDATA% intacto.
v1.27.0 (rama `claude/tutorial`, sale de `claude/actualizaciones`): `renderer/chat/tutorial.ts`, recorrido guiado sobre
el panel (capa `.tutorial` dentro de #panel, hueco `.tutorial-foco` con box-shadow, bocadillo con Atrás/Siguiente/Saltar,
Esc y flechas en captura sobre window, Tab atrapado). 15 `PASOS` con selector real (los ocultos se saltan), cara y
mirada de Orbe por paso. Sale la primera vez en `alAbrirPanel` (localStorage `orbe.tutorial.visto`, ese día sin parte);
se repite con «tutorial» (`pideTutorial`, sin modelo) o el aparte `tutorial` de Configuración. humo: `pasosTutorial` tras
el paso 2; `humo:real` marca el visto antes de abrir. `tests/tutorial.test.ts` excluido del typecheck node (usa DOM).
v1.27.1 (rama `claude/orbe-visible`): Orbe «desaparecía» (15 y 16-nov): proceso vivo, ventana en su sitio y
visible para Windows, pero sin pintar, sobre una app maximizada; sin cierres en el registro de eventos ni suspensión a
esa hora. Arreglo: `disable-features=CalculateNativeWinOcclusion` en Windows (index.ts; con `backgroundThrottling: true`
Chromium dejaba de pintar la ventana transparente que creía tapada; causa probable, no verificada) y `app`
`child-process-gone` tipo GPU → `recargar(1500)` en ventana.ts. humo: comprueba el interruptor y simula la caída de la GPU.
v1.27.2 (rama `claude/orbe-encima`, sale de `claude/orbe-visible`): diagnóstico real del 17-nov: Orbe seguía vivo y
pintando, con `WS_EX_TOPMOST`, pero **debajo** de Chrome/Terminal maximizados en el orden Z; `SetWindowPos(HWND_TOPMOST)`
lo devolvía arriba al instante (qué lo baja: no verificado). `reafirmarEncima` solo saltaba con blur/show/pantalla, y
plegado no recibe ninguno: ahora también cada `INTERVALO_ENCIMA_MS` (3 s) en ventana.ts. `CalculateNativeWinOcclusion`
**se queda**: sin él, tras bajarlo y subirlo, el humo falló 2 de 2 (captura `UnknownVizError`, recarga tras GPU sin
llegar); con él pasa. humo `probarVuelveEncima`: ventana normal encima, Orbe a `HWND_BOTTOM` por PowerShell, y
comprueba el orden real antes y pasado el intervalo. El «se cerró» del 16-nov fue apagar el PC (inicio rápido = cierre
de sesión) con «Abrir al iniciar sesión» desactivado.
Sin hacer del documento: preguntar «¿qué estás viendo?» si no hay título, la lista `bloqueadas` editable desde Ajustes y
el grupo Ajustes → Compañero (se configura en el .env).

**Borrador v2** (rama `borrador/orbe-v2`, worktree `../orbe-borrador`, sale de la 1.27.2; contratos y reparto en
`docs/borrador-v2/CONTRATOS.md`; **fusionado en main el 3-dic-2026** (PR #38 y #39) y publicado como **v1.28.0**,
instalada por máquina en `C:\Program Files\Orbe` (`perMachine: true`). Lo nuevo sale en ramas `claude/<tema>` desde main):
- **Router** (`main/router/`): cada mensaje pasa por Haiku (`pedirHaiku`, CLI, 10 s) con ~12 candidatos de
  `RegistroCapacidades.candidatos`; si falla o no hay CLI, `decidirPorReglas`. Devuelve `DecisionRouter` (6 modos de
  `shared/modos.ts`, skill, agente, delegar, segundoPlano). `ServicioChat` (4.º parámetro `OpcionesCerebro`) escribe
  `lineaRegistroRouter` en consola y `<userData>/router.log`, manda `CANAL_MODO_TURNO` (etiqueta `.etiqueta-modo`),
  responde sin el modelo principal si `delegar:false` y antepone el modo como `<nota_de_la_app>` (`TurnoEntrada.modo`).
  Modelo principal `sonnet` con esfuerzo `high`. Sin topes de pasos ni duración (`ORBE_AGENTE_PASOS` lo reactiva).
- **Inventario** (`main/inventario.ts`): `<userData>/inventario.json` en cada arranque y otra vez tras la precarga de ECC;
  herramienta `inventario_orbe`; «¿qué puedes hacer?» lo contesta el router desde aquí.
- **Skills y agentes** (`main/skills/registro.ts`): `crearRegistroCapacidades` junta las de Orbe, las de
  `~/.claude/skills`, `resources/skills` (`asesoria-escritura`) y el plugin ECC (`ORBE_ECC` activo por defecto).
  `mi-voz` se lee en vivo de `~/.claude/skills/synced` (copia en `<datos>/skills/mi-voz`, nunca en el repo).
- **Memoria editable**: `memoria_listar|agregar|modificar|borrar|recuperar`; borrar siempre pregunta y archiva en `_archivo/`.
- **Segundo plano** (`main/segundo-plano/`): una tarea a la vez en su ventana («Orbe · segundo plano»), notificación +
  globo; `segundo_plano_iniciar` y el router (`iniciarSegundoPlano`). Chip `#segundo-plano-boton` en la cabecera.
- **Chrome** (`extension-chrome/` MV3, id fijo; `main/chrome/`): puente en `127.0.0.1:47822` (HTTP + WebSocket propio),
  emparejado por código de 6 cifras, `chrome_*` sin pedir permiso salvo `DOMINIOS_BLOQUEADOS_CHROME` (siempre rechazados).
  «Preguntar a Orbe sobre esto» → `mensajeDePregunta` (página envuelta como dato) → `CANALES_CHROME.pregunta` → panel.
- **Conectores** (`main/conectores/catalogo.ts`): visibles Composio y Gmail; Instagram y Supabase solo con
  `#modo-desarrollador` (`ajustes.json` `desarrollador`); visión fuera de Conectores; secretos enmascarados `••••1234`
  calculados en main; `guia_conector` abre la página y da los pasos; tachado de secretos en lo que devuelven.
- **Interfaz**: oscuro siempre (`data-tema="oscuro"`, AA), el modelo solo en `#ajustes-modelo`, fuera «Expresiones»;
  «Cargar tu diseño 3D» (`main/personaje.ts`, .glb/.gltf ≤ 40 MB a `<userData>/personaje/`). Arrastre: el tamaño sale
  siempre del fijado (`rectArrastre`), nunca de `getBounds` (al 150 % crecía); mantener pulsado solo arrastra.
- **QA**: `npm run humo` incluye E2E 1–11 (`informe.e2e`); `tests/e2e/`; reales en `scripts/e2e/` y `router-real`.
- Rust (Tauri 2): etapa aparte, sin empezar.

v1.28.2 (rama `claude/arranque-actualizacion`, diagnóstico del 8-dic): la 1.28.0 no se actualizaba sola. Con
`perMachine: true` el instalador pide `requireAdministrator` y el `spawn` normal falla con EACCES, pero Orbe salía igual.
Ahora `Actualizador.instalar` es asíncrono y lanza por UAC (`lanzarComoAdmin` → `ordenRunAs`, `Start-Process -Verb
RunAs`); solo sale si UAC lo aceptó; si no, `{ fase: 'lista', error }` y el chip dice «Reintentar». La 1.28.0 y
anteriores con instalador por máquina no pueden actualizarse a esta: hay que instalar a mano una vez. Router: `pedirHaiku`
pone `CLAUDE_CODE_SAFE_MODE=1` (variable, no `--safe-mode`, por CLI antiguos); `router-real` acierta los 3 casos. Medido
con 8 pares alternos: el modo seguro solo ahorra ~0,6 s (mediana sin API 5,07 → 4,44 s) y `disableAllHooks` ~0,3 s,
ambos dentro del ruido; la primera cifra (9–11 → 4–6 s) salió de medidas seguidas con el equipo cargado y era falsa. El
coste real es arrancar un CLI por mensaje: ~4 s fijos en su PC (`--bare` ya tarda 3,7 s) + ~1,5 s de API; con el equipo
cargado, picos de 9 s rozan el límite de 10 s. Un CLI precalentado (`stream-json`, arrancado antes y en espera) responde
en ~1,7 s desde que se le escribe (5 pares alternos). Sin verificar: que
`--force-run` reabra Orbe sin elevar tras el UAC, y la causa de un arranque con mucha CPU (~30 s) que no se reprodujo.

El plan vigente es el de `docs/investigacion/PROMPT-CONSTRUCCION.md` (Etapas 5–17; la web solo cuando el usuario diga
«web»): 6 núcleo agéntico · 7 Google ampliado · 8 control del PC · 9 datos y memoria · 10 subagentes del CLI ·
11 proactividad · 12 investigación profunda · 13 visión · 14 compañero local · 15 navegador · 16 Orbe para otras
personas · 17 voz. Lo de abajo queda como referencia histórica.

Pendiente antiguo (detalle, código en borrador y prompts en `docs/fase3-borradores/`):

4. **Publicación** (aparte por decisión del usuario; no se hace hasta que lo pida): aprobación → Supabase Storage (bucket privado, enlace firmado de 15 min) → Meta → borrar de Supabase.
5. Hecha en v1.12.0 (ver arriba). Nota original: **Composio** (pedido por el usuario el 11-nov-2026, para tener muchos conectores sin programarlos uno a uno):
   Orbe como cliente MCP de `https://connect.composio.dev/mcp` (clave en la cabecera `x-consumer-api-key`, guardada en
   el cofre como `composio.clave`; fuente: https://docs.composio.dev/docs/composio-connect.md). Composio expone 7
   meta-herramientas (`COMPOSIO_SEARCH_TOOLS`, `…_GET_TOOL_SCHEMAS`, `…_MULTI_EXECUTE_TOOL`, `…_MANAGE_CONNECTIONS`,
   `…_WAIT_FOR_CONNECTIONS`, `…_REMOTE_WORKBENCH`, `…_REMOTE_BASH_TOOL`), así que **no se pasan tal cual**: Orbe ofrece
   sus propias herramientas `composio_buscar` y `composio_ejecutar`, y clasifica cada acción por su nombre en
   `reglas.json` (`composio.leer` libre para GET/LIST/FETCH/SEARCH; el resto «preguntar»; enviar correos, publicar,
   pagos y borrar, prohibidos como hoy). `REMOTE_WORKBENCH` y `REMOTE_BASH_TOOL` bloqueados siempre. Meta/Instagram,
   Gmail y Claude siguen con los conectores propios (decisión del usuario); en Composio se bloquean. Conectar cada app
   lo hace el usuario por OAuth en su navegador. Sin verificar: precios/plan gratuito y si la clave «consumer» se
   genera en «AI Clients» del panel de Composio. Sustituye a la idea de dejar pasar conectores de claude.ai al CLI.
6. **Funciones tipo dots**: revisor de riesgo, activadores por sondeo, aprendizaje de correcciones.
7. **Navegador propio**: Playwright con Edge del sistema y perfil aparte; Meta, Google y bancos bloqueados.
8. Hecha en v1.11.0 como «Etapa 4b» (ver arriba).

Cada etapa: código + pruebas + humo + versión nueva + PR + release, y una guía para que el usuario la pruebe con sus
cuentas reales. No conectes cuentas reales tú mismo: el usuario genera los tokens y los guarda en Orbe.
