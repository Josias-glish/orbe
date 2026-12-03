# Borrador v2 · contratos y reparto

Rama de integración `borrador/orbe-v2` (worktree `../orbe-borrador`), sale de la 1.27.2 (`claude/orbe-encima`).
Cada parte trabaja en `borrador/orbe-v2-<parte>` (worktree `../orbe-v2-<parte>`). **Nada de push, PR ni release.**
Solo el usuario fusiona con main.

## Decisiones del usuario (22-nov-2026, Fase 0)

| # | Decisión |
|---|---|
| Modos | 6: general, productividad, escritura, investigacion, programacion, navegacion. Los elige Orbe; etiqueta discreta en el chat |
| Router | Haiku por el CLI (suscripción, sin coste extra); respaldo por reglas locales si falla |
| Modelo principal | Sonnet (`sonnet`) con esfuerzo alto, ahorrando tokens (Haiku responde lo trivial) |
| Topes | Sin topes de pasos, turnos ni duración. Quedan Detener, permisos, reglas y el vigilante de bucles |
| ECC | Todos los agentes y skills (incluido Rust). Solo texto: Orbe nunca ejecuta scripts de ECC |
| mi-voz | Se lee en vivo de `~/.claude/skills/synced/*/mi-voz/SKILL.md`; copia de respaldo dentro de Orbe |
| Memoria | Agregar y modificar sin preguntar (avisa); **borrar pide confirmación**; lo borrado va a `_archivo/` |
| Segundo plano | Una tarea a la vez, en **ventana propia**; aviso con notificación de Windows + globo del conejo |
| Chrome | MV3, lee **y actúa** sin pedir permiso; lo bloqueado (Meta, cuentas de Google, bancos, contraseñas) se rechaza siempre |
| Conectores | Visibles: Composio y Gmail. Instagram/Meta y Supabase: solo con «Modo desarrollador». Visión fuera de Conectores |
| Expresiones | Fuera la sección de expresiones de Ajustes; en su lugar «Cargar tu diseño 3D» (.glb/.gltf). El conejo es el diseño por defecto y sigue poniendo caras solo |
| Interfaz | Oscuro siempre (sin interruptor), contraste AA; el nombre del modelo solo en Ajustes |
| Rust | Etapa aparte después de este borrador (Tauri 2). No se toca aquí |

## Contratos (no cambiar sin pedirlo al orquestador)

- `src/shared/modos.ts`: `IdModo`, `DescripcionModo`, `DecisionRouter`, `CANAL_MODO_TURNO` + `AvisoModo`,
  `lineaRegistroRouter`, `SKILL_MI_VOZ`, `SKILL_ASESORIA`.
- `src/shared/capacidades.ts`: `EntradaSkill`, `EntradaAgente`, `RegistroCapacidades`, `Inventario`.
- `src/shared/conectores.ts`: `FichaConector`, `VisibilidadConector`, `EstadoSecretoVisible`, `enmascarar`.
- `src/shared/segundo-plano.ts`: `TareaSegundoPlano`, `CANALES_SEGUNDO_PLANO`, `TITULO_VENTANA_SEGUNDO_PLANO`.
- `src/shared/puente-chrome.ts`: `OrdenChrome`, `RespuestaChrome`, `PreguntaDesdeChrome`, `PUERTO_PUENTE_CHROME`, `dominioBloqueado`.

### Puntos de unión con nombre fijo (QA prueba contra esto)

| Qué | Nombre |
|---|---|
| Registro del router | cada decisión escribe `lineaRegistroRouter(d)` con `console.info` **y** la añade a `<userData>/router.log` |
| Etiqueta del modo | en cada respuesta del asistente: `<span class="etiqueta-modo" data-modo="<id>">Nombre</span>` |
| Inventario | `<userData>/inventario.json` (tipo `Inventario`), regenerado al arrancar; herramienta `inventario_orbe` |
| Herramientas de memoria | `memoria_agregar`, `memoria_modificar`, `memoria_borrar` (esta última con `ctx.preguntar`) |
| Segundo plano | herramienta `segundo_plano_iniciar` + IPC de `CANALES_SEGUNDO_PLANO`; ventana con `TITULO_VENTANA_SEGUNDO_PLANO` |
| Configuración guiada | herramienta `guia_conector` (`{ id }`): abre `guia.url` y devuelve los pasos |
| Chrome | servidor en `127.0.0.1:PUERTO_PUENTE_CHROME`; `GET /estado` sin token → `{ ok, emparejada }`; herramientas `chrome_*` |
| Ajustes → Conectores | cada fila `[data-conector="<id>"]`; interruptor `#modo-desarrollador` (guardado en `ajustes.json` `desarrollador`) |
| Ajustes → modelo | el nombre del modelo solo en `#ajustes-modelo`; en la cabecera del chat ya no existe `#modelo` |
| Diseño 3D | botón `#cargar-diseno-3d` en Ajustes → Personaje; no queda ningún texto «expresiones» en Ajustes |
| Tema | `document.documentElement.dataset.tema === 'oscuro'` |
| Posición | `ajustes.json` `posicion: { x, y }` (ya existe) |

### Enchufes entre partes (se cablean en `src/main/index.ts` al integrar)

| Quién ofrece | Qué | Quién lo usa |
|---|---|---|
| Skills | `crearRegistroCapacidades(opciones): RegistroCapacidades` en `src/main/skills/registro.ts` | Cerebro (router e inventario), `usar_skill` |
| Conectores | `fichasConectores(): FichaConector[]` y `conectoresInventario(): FichaConectorInventario[]` en `src/main/conectores/catalogo.ts` | Cerebro (inventario), Ajustes |
| Memoria y segundo plano | `ServicioSegundoPlano.iniciar(encargo, titulo?)` en `src/main/segundo-plano/servicio.ts` | Cerebro (cuando el router marca `segundoPlano`), herramienta `segundo_plano_iniciar` |
| Cerebro | `webContents.send(CANAL_MODO_TURNO, AvisoModo)` por turno | Interfaz (preload `alModo` + `.etiqueta-modo`) |
| Chrome | `alPreguntar(p: PreguntaDesdeChrome)` inyectado en el puente | Cerebro/ServicioChat (abre el panel y manda el mensaje) |

Cada parte recibe lo ajeno **por parámetro** (inyección), con un doble de prueba en sus tests, para no depender de que
la otra rama esté hecha.

## Reparto: quién toca qué

| Parte | Rama | Archivos propios |
|---|---|---|
| 1 Interfaz | `-interfaz` | `src/main/ventana.ts`, `geometria.ts`, `src/renderer/**` salvo lo de otras partes, `estilos.css`, `src/renderer/ajustes/vista-ajustes.ts` (salvo la sección Conectores) |
| 2 Cerebro | `-cerebro` | `src/main/router/**` (nuevo), `src/main/inventario.ts` (nuevo), `src/main/chat/**`, `src/main/agente/bucle.ts`, `sesion.ts`, `servidor-mcp.ts`, `entorno.ts`, `herramientas/investigar.ts` |
| 3 Skills y agentes | `-skills` | `src/main/skills/**`, `src/main/agentes/**`, `herramientas/aprender.ts`, `herramientas/ecc.ts`, `resources/skills/**` (nuevo) |
| 4 Memoria y segundo plano | `-memoria` | `src/main/memoria/**`, `src/main/tareas/**`, `src/main/segundo-plano/**` (nuevo), `herramientas/memoria.ts` (nuevo), `src/renderer/segundo-plano/**` (nuevo), `src/renderer/memoria/**` |
| 5 Chrome | `-chrome` | `extension-chrome/**` (nuevo), `src/main/chrome/**` (nuevo), `herramientas/chrome.ts` (nuevo) |
| 6 Conectores y seguridad | `-conectores` | `src/main/conectores/**`, `src/main/cofre/**`, `src/shared/cofre.ts`, `herramientas/guia-conector.ts` (nuevo), `src/renderer/ajustes/conectores-ui.ts` (nuevo; la sección sale de vista-ajustes) |
| 7 QA | `-qa` | `src/main/humo.ts`, `tests/e2e/**` (nuevo), `scripts/e2e/**` (nuevo). No escribe código de producción |

Archivos compartidos (`src/main/index.ts`, `src/preload/index.ts`, `src/main/agente/herramientas/index.ts`,
`src/shared/tipos.ts`, `electron-builder.yml`, `electron.vite.config.ts`, `package.json`): cada parte añade **solo** el
mínimo para enchufar lo suyo, en un bloque marcado `// v2:<parte>`; el orquestador resuelve los choques al integrar.
CSS de otras partes: en un bloque `/* === v2:<parte> === */` al final de `estilos.css`.

## Reglas para todas las partes

- Código, nombres y textos en español; comentarios que explican el porqué; nada de dependencias nuevas sin necesidad
  (si hace falta una, se justifica en el resumen). Seguir `CLAUDE.md`.
- Nada de secretos en la interfaz, el código, los registros ni el repositorio.
- No romper: lectura de pantalla, abrir apps y webs, búsqueda.
- Antes de entregar: `npm run typecheck` y `npx vitest run --no-file-parallelism` en verde (salvo los fallos conocidos
  de `CLAUDE.md`). **En la Fase 2 solo Interfaz ejecuta `npm run humo`**; QA lo ejecuta en la Fase 4 (usa una carpeta
  temporal compartida y dos a la vez chocan).
- Commits en tu rama con mensaje claro y `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sin push.
- Al terminar, un resumen: qué cambió por punto (A1–D17), archivos, pruebas y lo que quede pendiente.
