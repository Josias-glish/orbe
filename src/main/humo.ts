import { app, BrowserWindow, nativeImage, Notification, screen } from 'electron'
import { CANALES, type ResultadoMemoria } from '../shared/tipos'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { guardarAjustes, leerAjustes } from './ajustes'
import { ALTO_EXTRA_ORBE, HOLGURA_ORBE, TAM_COLAPSADO, TAM_PANEL_MIN, panelDeVentana, posicionPorDefecto } from './geometria'
import { CANAL_MODO_TURNO, SKILL_ASESORIA, type AvisoModo } from '../shared/modos'
import { CANALES_SEGUNDO_PLANO, TITULO_VENTANA_SEGUNDO_PLANO, type TareaSegundoPlano } from '../shared/segundo-plano'
import { PUERTO_PUENTE_CHROME } from '../shared/puente-chrome'
import {
  HERRAMIENTAS_CONTRATO,
  HERRAMIENTAS_REGRESION,
  PETICIONES_MODOS,
  PETICION_ASESORIA,
  PREGUNTA_INVENTARIO,
  buscarSecretos,
  coberturaInventario,
  contrasteSobrePila,
  describirHallazgo,
  erroresInventario,
  erroresManifiesto,
  esModo,
  leerRegistroRouter,
  parsearColor,
  type DecisionLeida,
  type Rgba
} from '../../tests/e2e/apoyo'
import type { ServicioMemoria } from './memoria/servicio'
import type { CapturaDemo } from './pantalla/captura-demo'
import type { OcrDemo } from './pantalla/ocr-demo'
import type { BusActividad } from './conectores/actividad'
import type { FuenteDemo } from './pantalla/fuente-demo'
import { INTERVALO_ENCIMA_MS, VentanaOrbe } from './ventana'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { textosSistema } from '../shared/sistema'

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Mensaje neutro para ver la respuesta de demostración. Antes era «Hola, ¿qué puedes hacer por mí?», pero en la v2 esa
 * pregunta la contesta el router con el inventario (E2E 3) y las comprobaciones de voz y fondo esperan el texto de demo.
 */
const MENSAJE_DEMO = 'Muéstrame una respuesta de ejemplo'

/** Carpetas de Chromium dentro de userData: caché y bases binarias, no registros de Orbe. */
const CARPETAS_CHROMIUM = /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|blob_storage|Session Storage|Local Storage|IndexedDB|Network|Shared Dictionary|Service Worker|WebStorage|Crashpad|shared_proto_db|VideoDecodeStats|uia-cache)$/

/** Los archivos de texto (registros, JSON, notas) de la carpeta de datos de la prueba, para buscar claves en ellos. */
function archivosDeTexto(dir: string): string[] {
  const salida: string[] = []
  let nombres: string[] = []
  try {
    nombres = readdirSync(dir)
  } catch {
    return salida
  }
  for (const nombre of nombres) {
    const ruta = join(dir, nombre)
    let info
    try {
      info = statSync(ruta)
    } catch {
      continue
    }
    if (info.isDirectory()) {
      if (!CARPETAS_CHROMIUM.test(nombre)) salida.push(...archivosDeTexto(ruta))
    } else if (/\.(log|json|md|txt|env)$/i.test(nombre) || nombre === '.env') {
      if (info.size < 2_000_000) salida.push(ruta)
    }
  }
  return salida
}

/** Lo que la prueba de humo necesita del lector de pantalla y de la memoria para ensayarlos sin tocar datos reales. */
export interface ExtrasHumo {
  fuente: FuenteDemo
  /** Lo mismo que hace el atajo «leer pantalla». */
  leerConAtajo: () => Promise<void>
  /** La memoria de la prueba (con notas de mentira), para comprobar también por el lado del proceso principal. */
  memoria: ServicioMemoria
  /** La captura de mentira de la prueba (para hacerla fallar a propósito y contar cuántas veces se ocultó la ventana). */
  captura: CapturaDemo
  ocr?: OcrDemo
  /** El bus de avisos de los conectores, para simular un aviso de Claude Code. */
  actividad?: BusActividad
  /**
   * v2 (gancho pedido por QA, opcional): llama a una herramienta del registro real como lo haría el modelo, con un
   * `preguntar` propio en lugar de la tarjeta del chat. Con él, E2E 6 prueba `memoria_*` de verdad; sin él, solo por IPC.
   */
  herramientas?: {
    llamar(nombre: string, entrada: unknown, preguntar: (titulo: string) => Promise<boolean>): Promise<{ texto: string; esError: boolean }>
  }
}

/** Lo que el humo anota de cada E2E (por número) para el informe. */
type ResumenE2E = Record<string, { fallos: string[]; manual?: string }>

/**
 * Prueba de humo (`npm run humo`): arranca con un proveedor y un lector de pantalla de mentira, recorre
 * los estados del orbe, una conversación de ejemplo y la lectura de pantalla, guarda capturas del render
 * en humo/ y sale (con código 1 si alguna comprobación falla).
 * Con `real` (`npm run humo:real`) conversa de verdad con Claude a través de la configuración del usuario.
 */
/**
 * Pone una ventana normal encima de Orbe, manda a Orbe al fondo con la API de Windows (como cuando Windows lo bajaba
 * debajo de Chrome) y mira el orden real de las ventanas justo después y pasado el intervalo de reafirmado.
 */
async function probarVuelveEncima(orbe: BrowserWindow): Promise<string> {
  const b = orbe.getBounds()
  const tapa = new BrowserWindow({ ...b, show: false, frame: false, focusable: false, skipTaskbar: true })
  tapa.showInactive()
  await new Promise((r) => setTimeout(r, 300))
  const hwnd = (w: BrowserWindow): string => w.getNativeWindowHandle().readBigUInt64LE(0).toString()
  const guion = `Add-Type @'
using System; using System.Runtime.InteropServices;
public class Z { [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
[DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c); }
'@
function Get-Encima { $w = [Z]::GetWindow([IntPtr]${hwnd(tapa)}, 3); while ($w -ne [IntPtr]::Zero) { if ($w -eq [IntPtr]${hwnd(orbe)}) { return 'encima' }; $w = [Z]::GetWindow($w, 3) }; 'debajo' }
[void][Z]::SetWindowPos([IntPtr]${hwnd(orbe)}, [IntPtr]1, 0, 0, 0, 0, 0x13)
$a = Get-Encima; Start-Sleep -Milliseconds ${INTERVALO_ENCIMA_MS + 1500}; "antes=$a despues=$(Get-Encima)"`
  try {
    const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-Command', guion])
    return stdout.trim()
  } catch (error) {
    return String(error)
  } finally {
    tapa.destroy()
  }
}

export async function ejecutarHumo(orbe: VentanaOrbe, real = false, extras?: ExtrasHumo): Promise<void> {
  const carpeta = join(process.cwd(), 'humo')
  mkdirSync(carpeta, { recursive: true })
  const wc = orbe.ventana.webContents
  const informe: Record<string, unknown> = {}
  const fallos: string[] = []
  /** Anota un fallo si la condición no se cumple; el resultado final lo recoge. */
  const comprobar = (nombre: string, ok: boolean, detalle?: unknown): void => {
    if (!ok) fallos.push(detalle === undefined ? nombre : `${nombre} (${JSON.stringify(detalle)})`)
  }
  // v2 (QA): copia de lo que sale por la consola del proceso principal, para leer las líneas `[router]` (E2E 4) y
  // buscar claves en los registros (E2E 10). La salida sigue apareciendo igual.
  const salidaConsola: string[] = []
  const aTexto = (a: unknown): string => {
    if (typeof a === 'string') return a
    if (a instanceof Error) return a.stack ?? String(a)
    try {
      return JSON.stringify(a) ?? String(a)
    } catch {
      return String(a) // circular
    }
  }
  for (const nivel of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[nivel].bind(console)
    console[nivel] = (...args: unknown[]): void => {
      salidaConsola.push(args.map(aTexto).join(' '))
      original(...args)
    }
  }

  const js = <T = unknown>(codigo: string): Promise<T> => wc.executeJavaScript(codigo) as Promise<T>
  const capturas: Record<string, string> = {}
  informe.capturas = capturas
  const capturar = async (nombre: string): Promise<void> => {
    const imagen = await wc.capturePage()
    const png = imagen.toPNG()
    const { width, height } = imagen.getSize()
    const ventana = orbe.ventana.getBounds()
    capturas[nombre] =
      `${width}x${height} (ventana ${ventana.width}x${ventana.height}, ${orbe.estaExpandido ? 'expandida' : 'colapsada'}, ${orbe.estaVisible ? 'visible' : 'OCULTA'})`
    // Una captura casi vacía indica que la ventana no estaba pintando: la prueba no valdría de nada.
    comprobar(`captura ${nombre} vacía`, png.length > 3000, capturas[nombre])
    writeFileSync(join(carpeta, `${nombre}.png`), png)
  }
  /** Escribe en el campo de entrada y pulsa Enter, como haría una persona. */
  const escribirYEnviar = (texto: string): Promise<unknown> =>
    js(`(() => {
      const t = document.getElementById('entrada');
      t.value = ${JSON.stringify(texto)};
      t.dispatchEvent(new Event('input', { bubbles: true }));
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`)
  const estadoOrbe = (): Promise<string> => js('window.__orbeDiagnostico().estado')
  const contar = (selector: string): Promise<number> => js(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
  /** Espera a que termine la respuesta en curso (el botón vuelve a ser «Enviar»). */
  const esperarFin = async (maximoMs: number): Promise<boolean> => {
    const limite = Date.now() + maximoMs
    while (Date.now() < limite) {
      const enCurso = await js<boolean>(`document.getElementById('enviar').classList.contains('detener')`)
      if (!enCurso) return true
      await esperar(150)
    }
    return false
  }
  const existe = (selector: string): Promise<boolean> => js(`document.querySelector(${JSON.stringify(selector)}) !== null`)
  const textoDe = async (selector: string): Promise<string> =>
    (await js<string | null>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`)) ?? ''
  const textosDe = (selector: string): Promise<string[]> =>
    js(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent)`)
  /** Pulsa el primer elemento que cumpla el selector, como un clic de verdad. */
  const pulsar = (selector: string): Promise<boolean> =>
    js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; e.click(); return true })()`)
  const esperarSelector = async (selector: string, maximoMs: number): Promise<boolean> => {
    const limite = Date.now() + maximoMs
    while (Date.now() < limite) {
      if (await existe(selector)) return true
      await esperar(100)
    }
    return false
  }
  const mismos = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

  /** Con la configuración abierta, vuelve a la lista de grupos (si hace falta) y abre el que se llame así. */
  const abrirGrupoAjustes = async (nombre: RegExp): Promise<boolean> => {
    if (!(await existe('#ajustes:not([hidden])'))) {
      await pulsar('#ajustes-boton')
      await esperarSelector('#ajustes:not([hidden])', 3000)
    }
    if (!(await existe('#ajustes .ajustes-grupos'))) {
      await js(`document.querySelector('#ajustes .memoria-cabecera .boton-icono')?.click()`)
      await esperarSelector('#ajustes .ajustes-grupos', 2000)
    }
    const ok = await js<boolean>(`(() => {
      const g = [...document.querySelectorAll('#ajustes .ajustes-grupo[data-grupo]')].find((b) => new RegExp(${JSON.stringify(nombre.source)}, 'i').test(b.textContent));
      if (!g) return false; g.click(); return true })()`)
    await esperar(300)
    return ok
  }
  /** Enciende o apaga «Modo desarrollador» (`#modo-desarrollador`, contrato de Conectores) como un clic de verdad. */
  const fijarDesarrollador = async (encendido: boolean): Promise<boolean> => {
    const hay = await js<boolean>(`(() => {
      const c = document.getElementById('modo-desarrollador'); if (!c) return false;
      const marcado = c.type === 'checkbox' ? c.checked : c.getAttribute('aria-pressed') === 'true' || c.getAttribute('aria-checked') === 'true';
      if (marcado !== ${encendido}) c.click(); return true })()`)
    await esperar(500)
    return hay
  }
  /** `ajustes.json` tal cual (la clave `desarrollador` es de la v2 y aún no está en el tipo `Ajustes` de esta rama). */
  const ajustesCrudos = (): Record<string, unknown> => leerAjustes() as Record<string, unknown>

  /** El recorrido guiado: sale solo la primera vez, se recorre, se cierra con Esc sin cerrar el panel y se puede repetir. */
  const pasosTutorial = async (): Promise<void> => {
    const t: Record<string, unknown> = {}
    informe.tutorial = t
    const abierto = (): Promise<boolean> => existe('.tutorial .tutorial-bocadillo')
    const dentroDelPanel = (): Promise<boolean> =>
      js(`(() => {
        const p = document.getElementById('panel').getBoundingClientRect();
        const b = document.querySelector('.tutorial-bocadillo').getBoundingClientRect();
        return b.left >= p.left - 0.5 && b.right <= p.right + 0.5 && b.top >= p.top - 0.5 && b.bottom <= p.bottom + 0.5;
      })()`)
    const tecla = (key: string): Promise<unknown> =>
      js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`)

    comprobar('el tutorial aparece solo al abrir el panel la primera vez', await esperarSelector('.tutorial .tutorial-bocadillo', 2500))
    t.primero = await textoDe('#tutorial-titulo')
    comprobar('empieza saludando', String(t.primero).includes('Hola'), t.primero)
    await capturar('2b-tutorial-inicio')
    const total = Number((await textoDe('.tutorial-cuenta')).split('/')[1])
    t.total = total
    comprobar('tiene al menos 10 pasos', total >= 10, total)
    const titulos: string[] = [String(t.primero)]
    const fuera: string[] = []
    for (let i = 1; i < total; i++) {
      await pulsar('.tutorial-siguiente')
      await esperar(260)
      const titulo = await textoDe('#tutorial-titulo')
      titulos.push(titulo)
      if (!(await dentroDelPanel())) fuera.push(titulo)
      if ([1, 2, 4, 8].includes(i)) await capturar(`2b-tutorial-${i + 1}`)
    }
    t.titulos = titulos
    comprobar('cada paso es distinto', new Set(titulos).size === total, titulos)
    comprobar('el bocadillo no se sale del panel', fuera.length === 0, fuera)
    comprobar('el último botón dice «Empezar»', (await textoDe('.tutorial-siguiente')) === 'Empezar')
    await capturar('2b-tutorial-final')

    await pulsar('.tutorial-atras')
    await esperar(200)
    comprobar('«Atrás» vuelve al paso anterior', (await textoDe('#tutorial-titulo')) === titulos[total - 2], await textoDe('#tutorial-titulo'))
    await tecla('ArrowRight')
    await esperar(200)
    comprobar('la flecha derecha avanza', (await textoDe('#tutorial-titulo')) === titulos[total - 1])
    await tecla('Escape')
    await esperar(250)
    comprobar('Esc cierra el tutorial y no el panel', !(await abierto()) && orbe.estaExpandido)
    comprobar('queda marcado como visto', (await js<string | null>(`localStorage.getItem('orbe.tutorial.visto')`)) === '1')

    // Se repite escribiendo «tutorial» (sin mensaje ni llamada al modelo) y «Saltar» lo cierra.
    await escribirYEnviar('tutorial')
    await esperar(300)
    comprobar('«tutorial» lo vuelve a abrir sin mandar nada', (await abierto()) && (await contar('.msg.usuario')) === 0)
    await pulsar('.tutorial-saltar')
    await esperar(200)
    comprobar('«Saltar» lo cierra', !(await abierto()))

    // Y desde la configuración: vuelve al chat y lo abre.
    await pulsar('#ajustes-boton')
    await esperar(400)
    await pulsar('[data-aparte="tutorial"]')
    await esperar(300)
    comprobar('«Ver el tutorial» de la configuración lo abre sobre el chat', (await abierto()) && (await js<boolean>(`document.getElementById('ajustes').hidden`)))
    await tecla('Escape')
    await esperar(250)
    comprobar('y se cierra otra vez', !(await abierto()) && orbe.estaExpandido)
  }

  /** Fase 3: lectura de pantalla bajo demanda, ensayada con un lector de mentira (nunca se lee la pantalla real). */
  const pasosPantalla = async ({ fuente, leerConAtajo }: ExtrasHumo): Promise<void> => {
    const p: Record<string, unknown> = {}
    informe.pantalla = p
    const hayBarra = '#pendiente:not([hidden]) .chip'
    const chipsPendientes = (): Promise<string[]> => textosDe('#pendiente .chip .chip-etiqueta')
    const ultimaRespuesta = (): Promise<string> => js(`[...document.querySelectorAll('.msg.asistente .contenido')].at(-1)?.textContent ?? ''`)
    const nuevaConversacion = async (): Promise<void> => {
      await pulsar('#nueva')
      await esperar(400)
    }

    // 6a. El ojo lee la ventana: el orbe hace su destello y aparecen los chips con lo que se enviaría
    await nuevaConversacion()
    fuente.escenario = 'contenido'
    await pulsar('#leer')
    await esperar(450)
    p.orbeLeyendo = await estadoOrbe()
    p.botonLeyendo = await existe('#leer.leyendo')
    await capturar('6a-leyendo')
    comprobar('el orbe pasa a «leyendo» al leer', p.orbeLeyendo === 'leyendo', p.orbeLeyendo)
    comprobar('el ojo late mientras lee', p.botonLeyendo === true)
    comprobar('aparece la barra de contexto', await esperarSelector(hayBarra, 4000))
    await esperar(300)
    p.chips = await chipsPendientes()
    p.orbeTrasLeer = await estadoOrbe()
    await capturar('6a-pendiente')
    comprobar('lee ventana y contenido', mismos(p.chips, ['Ventana', 'Contenido']), p.chips)
    comprobar('el orbe vuelve a reposo', p.orbeTrasLeer === 'reposo', p.orbeTrasLeer)

    // 6b. Vista previa de lo que viajaría: la dirección va sin parámetros
    await pulsar('#pendiente .chip-ventana')
    await esperar(150)
    p.vistaVentana = await textoDe('#pendiente .chip-vista-texto')
    comprobar(
      'la dirección se muestra sin parámetros',
      String(p.vistaVentana).includes('Dirección: https://example.com/recetas/tortilla\n') &&
        !/utm_source|abc123|sesion/.test(String(p.vistaVentana)),
      p.vistaVentana
    )
    comprobar('avisa de que se omitieron parámetros', String(p.vistaVentana).includes('omitido'))
    await pulsar('#pendiente .chip-contenido')
    await esperar(150)
    p.vistaContenido = (await textoDe('#pendiente .chip-vista-texto')).slice(0, 60)
    comprobar('la vista del contenido es la receta', String(p.vistaContenido).startsWith('Receta de tortilla'), p.vistaContenido)
    await capturar('6b-vista-contenido')

    // 6c. Quitar un chip: el contenido deja de enviarse y la ventana se queda; «Descartar» vacía la barra
    await pulsar('#pendiente .chip-contenido + .chip-quitar')
    await esperar(400)
    p.chipsTrasQuitar = await chipsPendientes()
    comprobar('quitar el contenido deja solo la ventana', mismos(p.chipsTrasQuitar, ['Ventana']), p.chipsTrasQuitar)
    await capturar('6c-sin-contenido')
    await pulsar('.pendiente-descartar')
    await esperar(250)
    p.barraOcultaTrasDescartar = await js(`document.getElementById('pendiente').hidden`)
    comprobar('descartar oculta la barra', p.barraOcultaTrasDescartar === true)

    // 6d. Con texto seleccionado solo viajan la ventana y la selección (el contenido entero sería ruido)
    fuente.escenario = 'seleccion'
    await pulsar('#leer')
    comprobar('aparece la barra con selección', await esperarSelector(hayBarra, 4000))
    await esperar(300)
    p.chipsSeleccion = await chipsPendientes()
    comprobar('con selección no se añade el contenido', mismos(p.chipsSeleccion, ['Ventana', 'Selección']), p.chipsSeleccion)
    await capturar('6d-seleccion')

    // 6e. Se envía con el contexto: la barra se vacía y los chips quedan colgados del mensaje
    await escribirYEnviar('¿Qué opinas de esta frase?')
    await esperar(500)
    p.barraOcultaAlEnviar = await js(`document.getElementById('pendiente').hidden`)
    p.terminoConContexto = await esperarFin(15_000)
    await esperar(500)
    p.adjuntosEnMensaje = await textosDe('.msg.usuario .adjuntos .chip .chip-etiqueta')
    p.acuseDemo = (await ultimaRespuesta()).slice(0, 70)
    comprobar('la barra se vacía al enviar', p.barraOcultaAlEnviar === true)
    comprobar('los chips cuelgan del mensaje', mismos(p.adjuntosEnMensaje, ['Ventana', 'Selección']), p.adjuntosEnMensaje)
    comprobar(
      'el modelo recibió ventana y selección, sin contenido',
      String(p.acuseDemo).includes('ventana, selección') && !String(p.acuseDemo).includes('contenido'),
      p.acuseDemo
    )
    await pulsar('.msg.usuario .adjuntos .chip-seleccion')
    await esperar(200)
    p.vistaAdjunto = (await textoDe('.msg.usuario .adjuntos .chip-vista-texto')).slice(0, 50)
    comprobar('el chip del mensaje despliega lo enviado', String(p.vistaAdjunto).startsWith('Cuaja la tortilla'), p.vistaAdjunto)
    await capturar('6e-enviado')

    // 6f. Sin leer la pantalla no viaja nada
    await escribirYEnviar('Gracias')
    await esperarFin(15_000)
    await esperar(400)
    p.adjuntosTotales = await contar('.msg.usuario .adjuntos')
    p.acuseSinLeer = (await ultimaRespuesta()).includes('Recibí contexto')
    comprobar('sin lectura no se adjunta nada', p.adjuntosTotales === 1 && p.acuseSinLeer === false, [p.adjuntosTotales, p.acuseSinLeer])

    // 6g. Muy poco texto: avisa (la captura de respaldo llega en la fase 4)
    await nuevaConversacion()
    fuente.escenario = 'poco'
    await pulsar('#leer')
    comprobar('aparece la barra con poco texto', await esperarSelector(hayBarra, 4000))
    await esperar(300)
    p.avisoPoco = await textoDe('#pendiente .pendiente-aviso')
    comprobar('avisa de que hay poco texto', /poco texto/i.test(String(p.avisoPoco)), p.avisoPoco)
    await capturar('6g-poco-texto')
    await pulsar('.pendiente-descartar')

    // 6h. Cuando el lector no puede, lo dice con claridad
    fuente.escenario = 'vacio'
    await pulsar('#leer')
    comprobar('aparece el aviso de ventana vacía', await esperarSelector('#pendiente:not([hidden]) .pendiente-aviso', 4000))
    p.avisoVacio = await textoDe('#pendiente .pendiente-aviso')
    comprobar('explica que no hay texto que leer', /no muestra texto/i.test(String(p.avisoVacio)), p.avisoVacio)
    await pulsar('.pendiente-descartar')

    fuente.escenario = 'sin_ventana'
    await pulsar('#leer')
    comprobar('sale la tarjeta de «sin ventana»', await esperarSelector('.tarjeta-error', 4000))
    p.errorSinVentana = await textoDe('.tarjeta-error .error-titulo')
    await capturar('6h-sin-ventana')
    await nuevaConversacion()

    fuente.escenario = 'error'
    await pulsar('#leer')
    comprobar('sale la tarjeta del lector roto', await esperarSelector('.tarjeta-error', 4000))
    p.errorLector = { titulo: await textoDe('.tarjeta-error .error-titulo'), mensaje: await textoDe('.tarjeta-error .error-mensaje') }
    await capturar('6h-error-lector')
    await nuevaConversacion()

    // 6i. El atajo lee con el panel cerrado y lo abre con el contexto ya listo
    fuente.escenario = 'contenido'
    orbe.establecerExpandido(false)
    await esperar(600)
    p.boundsAntesDelAtajo = orbe.ventana.getBounds()
    await leerConAtajo()
    await esperar(600)
    p.boundsTrasAtajo = orbe.ventana.getBounds()
    comprobar('el atajo abre el panel', orbe.ventana.getBounds().width > 300, p.boundsTrasAtajo)
    comprobar('el atajo deja el contexto listo', await esperarSelector(hayBarra, 4000))
    await esperar(300)
    p.chipsAtajo = await chipsPendientes()
    comprobar('el atajo lee ventana y contenido', mismos(p.chipsAtajo, ['Ventana', 'Contenido']), p.chipsAtajo)
    await capturar('6i-atajo')
    await pulsar('.pendiente-descartar')
    await esperar(300)
  }

  /** Memoria: gestor, notas, órdenes «recuerda que…», deshacer, conversación repuesta e interruptor. */
  const pasosMemoria = async ({ memoria }: ExtrasHumo): Promise<void> => {
    const m: Record<string, unknown> = {}
    informe.memoria = m
    const medidor = (): Promise<number> => js(`Number(document.querySelector('#memoria .medidor').getAttribute('aria-valuenow'))`)
    const gestorAbierto = (): Promise<boolean> => js(`!document.getElementById('memoria').hidden`)
    const filaDe = (tipo: string): string => `document.querySelector('#memoria .tipo-${tipo}').closest('.recuerdo')`
    /** Escribe en el cuadro de «nuevo recuerdo» y lo envía como haría una persona (Enter). */
    const anadirNota = (texto: string): Promise<unknown> =>
      js(`(() => {
        const t = document.querySelector('#memoria .memoria-texto');
        t.value = ${JSON.stringify(texto)};
        t.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#memoria .memoria-nueva').requestSubmit();
      })()`)
    const ultimaRespuesta = (): Promise<string> => js(`[...document.querySelectorAll('.msg.asistente .contenido')].at(-1)?.textContent ?? ''`)

    // 7a. El botón de memoria abre el gestor con lo importado de Claude (menos la referencia y la nota con una clave)
    await pulsar('#nueva')
    await esperar(400)
    await pulsar('#memoria-boton')
    comprobar('se abre el gestor', await esperarSelector('#memoria:not([hidden]) .recuerdo', 3000))
    await esperar(200)
    m.recuerdos = await textosDe('#memoria .recuerdo .recuerdo-texto')
    m.etiquetas = (await textosDe('#memoria .recuerdo .etiqueta-tipo')).sort()
    m.resumen = await textoDe('#memoria .memoria-resumen')
    m.chatOculto = await js(`document.querySelector('.panel-cuerpo').hidden`)
    comprobar('hay tres recuerdos importados', (m.recuerdos as string[]).length === 3, m.recuerdos)
    comprobar('son un perfil, una preferencia y un proyecto', mismos(m.etiquetas, ['Perfil', 'Preferencia', 'Proyecto']), m.etiquetas)
    comprobar('el gestor sustituye al chat', m.chatOculto === true)
    comprobar('el resumen cuenta lo que viaja', /3 recuerdos · [\d.]+ de 6\.?000 caracteres/.test(String(m.resumen)), m.resumen)
    await capturar('7a-gestor')

    // 7b. Abrir un recuerdo, marcar «texto completo» y comprobar que pesa más
    m.usadosAntes = await medidor()
    await js(`${filaDe('proyecto')}.querySelector('.recuerdo-titulo').click()`)
    await esperar(150)
    comprobar('se despliega el detalle', await existe('#memoria .recuerdo-detalle'))
    await js(`(() => { const c = document.querySelector('#memoria .recuerdo-detalle .memoria-opcion input'); c.checked = true })()`)
    await js(`[...document.querySelectorAll('#memoria .recuerdo-detalle .boton-memoria')].find((b) => b.textContent.includes('Guardar')).click()`)
    await esperar(400)
    m.usadosDespues = await medidor()
    comprobar('con el texto completo viaja más', (m.usadosDespues as number) > (m.usadosAntes as number), [m.usadosAntes, m.usadosDespues])
    comprobar('el proceso principal lo confirma', (memoria.bloquePrompt() ?? '').includes('Detalles del huerto de ejemplo'))
    await capturar('7b-detalle')

    // 7c. Dejar de usar un recuerdo
    await js(`${filaDe('preferencia')}.querySelector('.recuerdo-usar').click()`)
    await esperar(400)
    m.pesoDesactivado = await js(`${filaDe('preferencia')}.querySelector('.recuerdo-peso').textContent`)
    comprobar('un recuerdo desactivado no pesa', m.pesoDesactivado === '—', m.pesoDesactivado)
    comprobar('y deja de viajar', !(memoria.bloquePrompt() ?? '').includes('explicaciones breves'))

    // 7d. Añadir una nota a mano
    await anadirNota('Me encanta el cine de acción')
    await esperar(400)
    m.tras = await textosDe('#memoria .recuerdo .recuerdo-texto')
    comprobar('la nota nueva aparece', (m.tras as string[]).some((t) => t.includes('cine de acción')), m.tras)
    comprobar('y se guarda en la carpeta', memoria.estado().recuerdos.some((r) => r.titulo === 'Me encanta el cine de acción' && r.tipo === 'nota'))

    // 7e. Un dato delicado se rechaza y solo se guarda si el usuario insiste
    await anadirNota('mi contraseña es hunter22')
    await esperar(400)
    m.errorDelicado = await textoDe('#memoria .memoria-error')
    comprobar('avisa de que parece una contraseña', /Parece contener una contraseña/.test(String(m.errorDelicado)), m.errorDelicado)
    comprobar('ofrece guardarlo igualmente', await existe('#memoria .memoria-error .boton-memoria'))
    comprobar('no lo guardó', !memoria.estado().recuerdos.some((r) => r.titulo.includes('hunter22')))
    await capturar('7e-delicado')
    await js(`(() => { const t = document.querySelector('#memoria .memoria-texto'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })) })()`)

    // 7f. Volver a importar de Claude: no hay nada nuevo y dice qué dejó fuera y por qué
    await js(`[...document.querySelectorAll('#memoria .boton-memoria')].find((b) => b.textContent.includes('Importar')).click()`)
    await esperar(500)
    m.informe = await textoDe('#memoria .memoria-informe')
    comprobar('el informe cuenta lo importado y lo omitido', /3 sin cambios/.test(String(m.informe)) && /clave-demo/.test(String(m.informe)), m.informe)
    await js(`document.querySelector('#memoria .memoria-cuerpo').scrollTop = 9999`)
    await esperar(150)
    await capturar('7f-informe')

    // 7g. Volver al chat y pedir que recuerde algo: lo guarda la aplicación y el usuario ve el aviso
    await js(`document.querySelector('#memoria .memoria-cabecera .boton-icono').click()`)
    await esperar(300)
    comprobar('vuelve el chat', !(await gestorAbierto()) && (await js<boolean>(`!document.querySelector('.panel-cuerpo').hidden`)))
    await escribirYEnviar('Recuerda que mi comida favorita es la tortilla de patatas')
    await esperar(500)
    m.avisoGuardado = await textoDe('.msg.usuario .nota-memoria')
    comprobar('el mensaje enseña «Guardado en la memoria»', /Guardado en la memoria/.test(String(m.avisoGuardado)), m.avisoGuardado)
    comprobar('con un botón para deshacerlo', await existe('.msg.usuario .nota-memoria-deshacer'))
    comprobar('el proceso principal la guardó', memoria.estado().recuerdos.some((r) => r.cuerpo === 'Mi comida favorita es la tortilla de patatas'))
    await esperarFin(15_000)
    await esperar(400)
    m.acuseNota = (await ultimaRespuesta()).slice(0, 80)
    comprobar('el modelo recibió la nota de la aplicación', String(m.acuseNota).includes('nota de la app'), m.acuseNota)
    await capturar('7g-recordado')

    // 7h. Deshacer
    await pulsar('.msg.usuario .nota-memoria-deshacer')
    await esperar(400)
    m.avisoDeshecho = await textoDe('.msg.usuario .nota-memoria')
    comprobar('deshacer lo borra', /Recuerdo borrado/.test(String(m.avisoDeshecho)), m.avisoDeshecho)
    comprobar('y ya no está en la memoria', !memoria.estado().recuerdos.some((r) => r.cuerpo.includes('tortilla de patatas')))

    // 7i. Una orden con un dato delicado no se guarda, y se le explica al usuario
    await escribirYEnviar('Recuerda que mi contraseña es hunter22')
    await esperar(500)
    m.avisoRechazo = await js<string>(`[...document.querySelectorAll('.msg.usuario')].at(-1)?.querySelector('.nota-memoria')?.textContent ?? ''`)
    comprobar('explica por qué no se guardó', m.avisoRechazo === 'No se guardó: parece contener una contraseña o una clave', m.avisoRechazo)
    await esperarFin(15_000)
    await esperar(400)
    await capturar('7i-no-guardado')

    // 7j. Al reabrir la interfaz, la conversación se repone (aquí se recarga la página, como al volver a abrir Orbe)
    m.usuariosAntes = await contar('.msg.usuario')
    await wc.reload()
    await new Promise<void>((r) => (wc.isLoading() ? wc.once('did-finish-load', () => r()) : r()))
    await esperar(800)
    orbe.establecerExpandido(false)
    await esperar(300)
    orbe.establecerExpandido(true)
    await esperar(700)
    m.usuariosRepuestos = await contar('.msg.usuario')
    m.asistenteRepuestos = await contar('.msg.asistente')
    m.avisoRepuesto = await textoDe('#mensajes .aviso')
    comprobar('se reponen los mensajes del usuario', m.usuariosRepuestos === m.usuariosAntes && m.usuariosRepuestos === 2, [m.usuariosAntes, m.usuariosRepuestos])
    comprobar('se reponen las respuestas', m.asistenteRepuestos === 2, m.asistenteRepuestos)
    comprobar('avisa de que es la conversación anterior', /Conversación anterior restaurada/.test(String(m.avisoRepuesto)), m.avisoRepuesto)
    comprobar('no repite el aviso de la importación', !String(m.avisoRepuesto).includes('He cargado'))
    await capturar('7j-restaurada')

    // 7k. El interruptor apaga la memoria: no viaja nada y los recuerdos se ven atenuados
    await pulsar('#memoria-boton')
    await esperarSelector('#memoria:not([hidden]) .recuerdo', 3000)
    await js(`document.getElementById('memoria-activa').click()`)
    await esperar(400)
    m.interruptor = await textoDe('#memoria .interruptor-texto')
    comprobar('el interruptor dice «Apagada»', m.interruptor === 'Apagada', m.interruptor)
    m.resumenApagada = await textoDe('#memoria .memoria-resumen')
    comprobar('el resumen avisa de que no se usa nada', /Memoria apagada/.test(String(m.resumenApagada)), m.resumenApagada)
    comprobar('con la memoria apagada no viaja nada', memoria.bloquePrompt() === undefined)
    await capturar('7k-apagada')
    await js(`document.getElementById('memoria-activa').click()`)
    await esperar(300)
    comprobar('al encenderla vuelve a viajar', memoria.bloquePrompt() !== undefined)
    await pulsar('#memoria-boton')
    await esperar(300)
    comprobar('se cierra el gestor', !(await gestorAbierto()))
  }

  /** Captura de respaldo (fase 4): sugerencia, confirmación, vista previa, envío, poco texto, errores. */
  const pasosCaptura = async ({ fuente, captura }: ExtrasHumo): Promise<void> => {
    const c: Record<string, unknown> = {}
    informe.captura = c
    const base = captura.ocultadas
    const escribir = (texto: string): Promise<unknown> =>
      js(`(() => { const t = document.getElementById('entrada'); t.value = ${JSON.stringify(texto)}; t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    const oculto = (selector: string): Promise<boolean> => js(`document.querySelector(${JSON.stringify(selector)}).hidden`)
    const chipsPendientes = (): Promise<string[]> => textosDe('#pendiente .chip .chip-etiqueta')
    const ultimaRespuesta = (): Promise<string> => js(`[...document.querySelectorAll('.msg.asistente .contenido')].at(-1)?.textContent ?? ''`)
    const nueva = async (): Promise<void> => {
      await pulsar('#nueva')
      await esperar(400)
    }
    /** Pulsa la cámara y confirma, como haría una persona. */
    const capturarConfirmando = async (): Promise<void> => {
      await pulsar('#capturar')
      await esperarSelector('#confirmacion:not([hidden]) .confirmacion-capturar', 2000)
      await pulsar('.confirmacion-capturar')
    }

    // 8a. Una pregunta que suena visual sugiere la captura, pero no la hace
    await nueva()
    fuente.escenario = 'contenido'
    await escribir('¿Cómo se ve este diseño?')
    await esperar(250)
    c.sugerenciaVisual = await textoDe('#sugerencia .sugerencia-texto')
    comprobar('una pregunta visual sugiere la captura', /cómo se ve algo/.test(String(c.sugerenciaVisual)), c.sugerenciaVisual)
    comprobar('pero no la hace sola', captura.ocultadas === base)
    await capturar('8a-sugerencia')

    // 8b. La cámara pide confirmación explicando qué va a pasar; cancelar no captura nada
    await pulsar('#capturar')
    comprobar('pide confirmación', await esperarSelector('#confirmacion:not([hidden]) .confirmacion-capturar', 2000))
    c.textoConfirmacion = await textoDe('#confirmacion')
    comprobar('explica que oculta Orbe y que se verá antes de enviar', /Ocultaré Orbe/.test(String(c.textoConfirmacion)) && /antes de enviarla/.test(String(c.textoConfirmacion)), c.textoConfirmacion)
    comprobar('todavía no ha capturado', captura.ocultadas === base)
    await capturar('8b-confirmacion')
    await pulsar('.confirmacion-cancelar')
    await esperar(200)
    comprobar('cancelar no captura nada', captura.ocultadas === base && (await oculto('#confirmacion')))

    // 8c. Esc también cancela la confirmación, sin cerrar el panel
    await pulsar('#capturar')
    await esperarSelector('#confirmacion:not([hidden])', 2000)
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(250)
    comprobar('Esc cancela la confirmación', await oculto('#confirmacion'))
    comprobar('y el panel sigue abierto', orbe.estaExpandido)
    comprobar('sin capturar', captura.ocultadas === base)

    // 8d. Al confirmar, la captura queda pendiente con su vista previa ya desplegada
    await capturarConfirmando()
    comprobar('aparece el chip de la captura', await esperarSelector('#pendiente:not([hidden]) .chip-imagen', 5000))
    await esperar(400)
    c.chips = await chipsPendientes()
    c.resumenCaptura = await textoDe('#pendiente .chip-imagen .chip-resumen')
    c.miniatura = await js(`(() => { const i = document.querySelector('#pendiente .chip-miniatura'); return i ? [i.naturalWidth, i.naturalHeight] : null })()`)
    comprobar('es una sola captura', mismos(c.chips, ['Captura']), c.chips)
    comprobar('el resumen dice las medidas reducidas', /^1500×844 · [\d.]+ KB$/.test(String(c.resumenCaptura)), c.resumenCaptura)
    comprobar('la vista previa se despliega sola y carga', Array.isArray(c.miniatura) && (c.miniatura as number[])[0] > 100, c.miniatura)
    comprobar('Orbe se ocultó y volvió una vez', captura.ocultadas === base + 1 && captura.restauradas === base + 1, [captura.ocultadas, captura.restauradas])
    comprobar('la sugerencia desaparece', await oculto('#sugerencia'))
    await capturar('8d-captura')

    // 8e. Se envía con la captura: el modelo la recibe y el chip cuelga del mensaje
    await escribirYEnviar('¿Cómo se ve este diseño?')
    await esperar(500)
    comprobar('la barra se vacía al enviar', await oculto('#pendiente'))
    c.adjuntos = await textosDe('.msg.usuario .adjuntos .chip .chip-etiqueta')
    comprobar('el chip cuelga del mensaje', mismos(c.adjuntos, ['Captura']), c.adjuntos)
    await esperarFin(15_000)
    await esperar(400)
    c.acuse = (await ultimaRespuesta()).slice(0, 70)
    comprobar('el modelo recibió la captura', String(c.acuse).includes('captura'), c.acuse)
    await pulsar('.msg.usuario .adjuntos .chip-imagen')
    await esperar(300)
    c.miniaturaEnMensaje = await js(`(() => { const i = document.querySelector('.msg.usuario .adjuntos .chip-miniatura'); return i ? i.naturalWidth : 0 })()`)
    comprobar('la miniatura se ve en el mensaje enviado', (c.miniaturaEnMensaje as number) > 100, c.miniaturaEnMensaje)
    await capturar('8e-enviada')

    // 8f. Poco texto en la ventana: lo sugiere; se hace la captura desde la sugerencia y se puede quitar
    await nueva()
    fuente.escenario = 'poco'
    await pulsar('#leer')
    await esperarSelector('#pendiente:not([hidden]) .chip', 4000)
    await esperar(300)
    c.sugerenciaPoco = await textoDe('#sugerencia .sugerencia-texto')
    comprobar('con poco texto sugiere la captura', /¿Adjuntas una captura\?/.test(String(c.sugerenciaPoco)), c.sugerenciaPoco)
    comprobar('y la barra explica por qué', /muy poco texto/.test(await textoDe('#pendiente .pendiente-aviso')))
    await capturar('8f-poco-texto')
    await pulsar('#sugerencia .sugerencia-accion')
    await esperarSelector('#confirmacion:not([hidden]) .confirmacion-capturar', 2000)
    await pulsar('.confirmacion-capturar')
    comprobar('la captura se suma a lo leído', await esperarSelector('#pendiente .chip-imagen', 5000))
    await esperar(400)
    c.chipsConCaptura = await chipsPendientes()
    comprobar('ventana, contenido y captura', mismos(c.chipsConCaptura, ['Ventana', 'Contenido', 'Captura']), c.chipsConCaptura)
    comprobar('ya no sugiere otra', await oculto('#sugerencia'))
    await pulsar('#pendiente .chip-imagen + .chip-quitar')
    await esperar(400)
    c.chipsSinCaptura = await chipsPendientes()
    comprobar('quitar la captura deja lo demás', mismos(c.chipsSinCaptura, ['Ventana', 'Contenido']), c.chipsSinCaptura)
    await pulsar('.pendiente-descartar')

    // 8g. Si la captura falla: mensaje claro con «Reintentar», y Orbe vuelve
    await nueva()
    captura.falla = true
    const antes = captura.restauradas
    await capturarConfirmando()
    comprobar('sale la tarjeta de error', await esperarSelector('.tarjeta-error', 5000))
    c.errorCaptura = { titulo: await textoDe('.tarjeta-error .error-titulo'), detalle: await textoDe('.tarjeta-error .error-detalle code') }
    comprobar('es el error de captura', (c.errorCaptura as { titulo: string }).titulo === 'No he podido hacer la captura', c.errorCaptura)
    comprobar('con «Reintentar»', await existe('.tarjeta-error .boton-secundario'))
    comprobar('Orbe volvió a su sitio', captura.restauradas === antes + 1, [captura.restauradas, antes])
    await capturar('8g-error')
    captura.falla = false
    await pulsar('.tarjeta-error .boton-secundario')
    comprobar('«Reintentar» vuelve a pedir confirmación', await esperarSelector('#confirmacion:not([hidden])', 2000))
    await pulsar('.confirmacion-cancelar')
    await esperar(200)

    // 8h. Cerrar la sugerencia la silencia hasta el siguiente mensaje
    await nueva()
    await escribir('Mira esta imagen')
    await esperar(250)
    comprobar('la sugerencia aparece', !(await oculto('#sugerencia')))
    await pulsar('#sugerencia .sugerencia-cerrar')
    await esperar(150)
    await escribir('Mira esta imagen, por favor')
    await esperar(250)
    comprobar('cerrada, no vuelve mientras sigues escribiendo', await oculto('#sugerencia'))
    await escribir('')
  }

  /** Texto de una imagen (OCR en el equipo, sin pantallazo): menú, chip, envío, quitar, errores. */
  const pasosTextoImagen = async ({ fuente, captura, ocr }: ExtrasHumo): Promise<void> => {
    if (!ocr) return
    const o: Record<string, unknown> = {}
    informe.textoImagen = o
    const oculto = (selector: string): Promise<boolean> => js(`document.querySelector(${JSON.stringify(selector)}).hidden`)
    const chipsPendientes = (): Promise<string[]> => textosDe('#pendiente .chip .chip-etiqueta')
    const ultimaRespuesta = (): Promise<string> => js(`[...document.querySelectorAll('.msg.asistente .contenido')].at(-1)?.textContent ?? ''`)
    const nueva = async (): Promise<void> => {
      await pulsar('#nueva')
      await esperar(400)
    }
    const ocultadasAntes = captura.ocultadas

    // 8i. El botón abre un menú con las tres fuentes; Esc lo cierra sin hacer nada
    await nueva()
    comprobar('hay botón de texto de imagen', await existe('#texto-imagen'))
    await pulsar('#texto-imagen')
    comprobar('se abre el menú', await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-opcion', 2000))
    await esperar(250)
    o.opciones = await textosDe('#texto-imagen-menu .ocr-opcion-titulo')
    comprobar('con ventana, portapapeles y archivo', mismos(o.opciones, ['De la ventana', 'Del portapapeles', 'De un archivo…']), o.opciones)
    await capturar('8i-menu-texto-imagen')
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(200)
    comprobar('Esc cierra el menú', await oculto('#texto-imagen-menu'))
    comprobar('el panel sigue abierto', orbe.estaExpandido)
    comprobar('no ha leído nada todavía', ocr.pedidos.length === 0, ocr.pedidos)

    // 8j. Del portapapeles: chip «Texto de imagen» con la vista desplegada, sin ocultar Orbe
    await pulsar('#texto-imagen')
    await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-opcion', 2000)
    await pulsar('#texto-imagen-menu .ocr-opcion[data-origen="portapapeles"]')
    comprobar('aparece el chip del texto de imagen', await esperarSelector('#pendiente:not([hidden]) .chip-texto_imagen', 5000))
    await esperar(300)
    o.chips = await chipsPendientes()
    comprobar('es solo el texto de imagen', mismos(o.chips, ['Texto de imagen']), o.chips)
    o.vista = await textoDe('#pendiente .chip-vista')
    comprobar('la vista enseña el texto reconocido', String(o.vista).includes('ORBE30'), o.vista)
    comprobar('no es un pantallazo: Orbe no se ocultó', captura.ocultadas === ocultadasAntes, [captura.ocultadas, ocultadasAntes])
    comprobar('la copia temporal se liberó', ocr.liberadas === 1, ocr.liberadas)
    comprobar('sigue siempre encima', orbe.ventana.isAlwaysOnTop())
    await capturar('8j-texto-imagen')

    // 8k. Se envía: el modelo recibe el texto (no una imagen) y el chip cuelga del mensaje
    await escribirYEnviar('¿Qué código de descuento pone?')
    await esperar(500)
    o.adjuntos = await textosDe('.msg.usuario .adjuntos .chip .chip-etiqueta')
    comprobar('el chip cuelga del mensaje', mismos(o.adjuntos, ['Texto de imagen']), o.adjuntos)
    await esperarFin(15_000)
    await esperar(400)
    o.acuse = (await ultimaRespuesta()).slice(0, 80)
    comprobar('el modelo recibió el texto de imagen', String(o.acuse).includes('texto de imagen') && !String(o.acuse).includes('captura'), o.acuse)

    // 8l. Se suma a la lectura del ojo y se puede quitar dejando lo demás
    await nueva()
    fuente.escenario = 'contenido'
    await pulsar('#leer')
    await esperarSelector('#pendiente:not([hidden]) .chip', 4000)
    await pulsar('#texto-imagen')
    await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-opcion', 2000)
    await pulsar('#texto-imagen-menu .ocr-opcion[data-origen="ventana"]')
    await esperarSelector('#pendiente .chip-texto_imagen', 5000)
    await esperar(300)
    o.chipsJuntos = await chipsPendientes()
    comprobar('ventana, contenido y texto de imagen', mismos(o.chipsJuntos, ['Ventana', 'Contenido', 'Texto de imagen']), o.chipsJuntos)
    await pulsar('#pendiente .chip-texto_imagen + .chip-quitar')
    await esperar(400)
    o.chipsSin = await chipsPendientes()
    comprobar('quitarlo deja lo demás', mismos(o.chipsSin, ['Ventana', 'Contenido']), o.chipsSin)
    await pulsar('.pendiente-descartar')

    // 8m. Sin texto en la imagen: lo dice claro, sin «Reintentar»; si falla el OCR, con «Reintentar»
    await nueva()
    ocr.sinTexto = true
    await pulsar('#texto-imagen')
    await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-opcion', 2000)
    await pulsar('#texto-imagen-menu .ocr-opcion[data-origen="archivo"]')
    comprobar('sale la tarjeta de «sin texto»', await esperarSelector('.tarjeta-error', 5000))
    o.sinTexto = await textoDe('.tarjeta-error .error-titulo')
    comprobar('dice que no hay texto', o.sinTexto === 'No he encontrado texto', o.sinTexto)
    ocr.sinTexto = false
    await nueva()
    ocr.falla = true
    await pulsar('#texto-imagen')
    await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-opcion', 2000)
    await pulsar('#texto-imagen-menu .ocr-opcion[data-origen="portapapeles"]')
    await esperarSelector('.tarjeta-error', 5000)
    o.error = await textoDe('.tarjeta-error .error-titulo')
    comprobar('es el error del OCR', o.error === 'No he podido reconocer el texto', o.error)
    comprobar('con «Reintentar»', await existe('.tarjeta-error .boton-secundario'))
    await capturar('8k-error-ocr')
    ocr.falla = false
    await pulsar('.tarjeta-error .boton-secundario')
    comprobar('«Reintentar» vuelve a leer', await esperarSelector('#pendiente .chip-texto_imagen', 5000))
    await pulsar('.pendiente-descartar')

    // 8n. Fórmulas y química: modo «Fórmula», chip con miniatura, pedido escrito solo, y respuesta con KaTeX
    await nueva()
    await js(`(() => { const t = document.getElementById('entrada'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await pulsar('#texto-imagen')
    await esperarSelector('#texto-imagen-menu:not([hidden]) .ocr-modo', 2000)
    await pulsar('#texto-imagen-menu .ocr-modo[data-modo="formula"]')
    await esperar(200)
    o.tituloFormula = await textoDe('#texto-imagen-menu .ocr-menu-titulo')
    comprobar('el modo fórmula cambia el menú', /fórmula o una estructura química/.test(String(o.tituloFormula)), o.tituloFormula)
    await capturar('8n-menu-formula')
    await pulsar('#texto-imagen-menu .ocr-opcion[data-origen="portapapeles"]')
    comprobar('aparece el chip de la fórmula', await esperarSelector('#pendiente .chip-imagen', 5000))
    await esperar(300)
    o.chipsFormula = await chipsPendientes()
    comprobar('es una fórmula', mismos(o.chipsFormula, ['Fórmula']), o.chipsFormula)
    o.miniaturaFormula = await js(`(() => { const i = document.querySelector('#pendiente .chip-miniatura'); return i ? i.naturalWidth : 0 })()`)
    comprobar('con su miniatura para ver lo que se enviará', (o.miniaturaFormula as number) > 50, o.miniaturaFormula)
    o.pedido = await js(`document.getElementById('entrada').value`)
    comprobar('escribe el pedido si el campo estaba vacío', /resuélvela paso a paso/.test(String(o.pedido)), o.pedido)
    comprobar('tampoco se ocultó Orbe', captura.ocultadas === ocultadasAntes, [captura.ocultadas, ocultadasAntes])
    await capturar('8n-formula')
    await pulsar('#enviar')
    await esperarFin(15_000)
    await esperar(500)
    o.acuseFormula = (await ultimaRespuesta()).slice(0, 60)
    comprobar('el modelo recibió la fórmula', String(o.acuseFormula).includes('fórmula'), o.acuseFormula)
    o.katex = await js(`(() => { const m = [...document.querySelectorAll('.msg.asistente')].at(-1); return { linea: m.querySelectorAll('.katex').length, bloque: m.querySelectorAll('.katex-display').length, fraccion: m.querySelectorAll('.mfrac').length } })()`)
    const k = o.katex as { linea: number; bloque: number; fraccion: number }
    comprobar('las fórmulas se ven con KaTeX (en línea y en bloque)', k.linea >= 4 && k.bloque === 1 && k.fraccion >= 1, o.katex)
    o.fuenteKatex = await js(`document.fonts.check('16px KaTeX_Main')`)
    await capturar('8o-respuesta-formula')
  }

  /** Tamaño del panel (se puede cambiar arrastrando un borde) y fondo del chat. */
  const pasosPanel = async (): Promise<void> => {
    const p: Record<string, unknown> = {}
    informe.panel = p
    const bounds = (): { x: number; y: number; width: number; height: number } => orbe.ventana.getBounds()
    /** Con una escala de pantalla fraccionaria Windows puede redondear un píxel. */
    const casi = (a: number, b: number): boolean => Math.abs(a - b) <= 1
    /** Arrastra un agarre con eventos de puntero de verdad (pulsar, mover, soltar), como haría una persona. */
    const arrastrar = (selector: string, dx: number, dy: number): Promise<unknown> =>
      js(`(() => {
        const a = document.querySelector(${JSON.stringify(selector)});
        const r = a.getBoundingClientRect();
        const x0 = window.screenX + r.left + r.width / 2, y0 = window.screenY + r.top + r.height / 2;
        const ev = (tipo, x, y) => a.dispatchEvent(new PointerEvent(tipo, { bubbles: true, button: 0, pointerId: 7, screenX: x, screenY: y }));
        ev('pointerdown', x0, y0);
        ev('pointermove', x0 + ${dx} / 2, y0 + ${dy} / 2);
        ev('pointermove', x0 + ${dx}, y0 + ${dy});
        ev('pointerup', x0 + ${dx}, y0 + ${dy});
      })()`)
    const medidasPanel = (): Promise<{ ancho: number; alto: number; ventana: number[] }> =>
      js(`(() => { const r = document.getElementById('panel').getBoundingClientRect(); return { ancho: Math.round(r.width), alto: Math.round(r.height), ventana: [innerWidth, innerHeight] } })()`)

    // 9a. Redimensionar: arrastrar la esquina libre (arriba a la izquierda) agranda el panel y el orbe no se mueve
    await pulsar('#nueva')
    await esperar(300)
    comprobar('hay tres agarres en el panel abierto', (await contar('.agarre')) === 3)
    comprobar('los agarres no estorban si el panel está cerrado', (await js<string>(`getComputedStyle(document.querySelector('.agarre')).display`)) !== 'none')
    const antes = bounds()
    p.antes = antes
    // Primero se encoge (siempre hay sitio) y luego se vuelve a agrandar: así vale con cualquier tamaño de pantalla.
    await arrastrar('.agarre-xy', 30, 100)
    await esperar(300)
    const pequeno = bounds()
    comprobar('arrastrar hacia dentro encoge el ancho y el alto', casi(pequeno.width, antes.width - 30) && casi(pequeno.height, antes.height - 100), [antes, pequeno])
    await arrastrar('.agarre-xy', -150, -100)
    await esperar(400)
    const grande = bounds()
    p.grande = grande
    comprobar('arrastrar hacia fuera agranda el ancho (sin acumular desvíos)', casi(grande.width, antes.width + 120), [antes.width, grande.width])
    comprobar('y vuelve a crecer el alto', casi(grande.height, antes.height), [antes.height, grande.height])
    comprobar('el orbe no se mueve (esquina inferior derecha fija)', casi(grande.x + grande.width, antes.x + antes.width) && casi(grande.y + grande.height, antes.y + antes.height))
    const m = await medidasPanel()
    p.panelGrande = m
    comprobar('la interfaz sigue el tamaño de la ventana', m.ancho === m.ventana[0] && m.alto === m.ventana[1] - ALTO_EXTRA_ORBE, m)
    comprobar('el tamaño se guarda', JSON.stringify(leerAjustes().panel) === JSON.stringify(panelDeVentana(grande)), leerAjustes().panel)
    await capturar('9a-panel-grande')

    // 9b. Solo el ancho o solo el alto, con los bordes
    const antesX = bounds()
    await arrastrar('.agarre-x', -40, 999)
    await esperar(300)
    comprobar('el borde lateral solo cambia el ancho', casi(bounds().width, antesX.width + 40) && casi(bounds().height, antesX.height), [antesX, bounds()])
    const antesY = bounds()
    await arrastrar('.agarre-y', 999, 60)
    await esperar(300)
    comprobar('el borde superior solo cambia el alto', casi(bounds().height, antesY.height - 60) && casi(bounds().width, antesY.width), [antesY, bounds()])

    // 9c. Hay un mínimo
    await arrastrar('.agarre-xy', 3000, 3000)
    await esperar(300)
    const minimo = bounds()
    p.minimo = minimo
    comprobar('no se encoge más del mínimo', casi(minimo.width, TAM_PANEL_MIN.ancho) && casi(minimo.height, TAM_PANEL_MIN.alto + ALTO_EXTRA_ORBE), minimo)
    await capturar('9c-panel-minimo')

    // 9d. Recuerda el tamaño al cerrar y abrir
    await arrastrar('.agarre-xy', -160, -100)
    await esperar(300)
    const elegido = bounds()
    orbe.establecerExpandido(false)
    await esperar(300)
    orbe.establecerExpandido(true)
    await esperar(500)
    comprobar('al volver a abrir el panel conserva el tamaño', casi(bounds().width, elegido.width) && casi(bounds().height, elegido.height), [elegido, bounds()])
    comprobar('y el orbe colapsado sigue en su sitio', casi(bounds().x + bounds().width, antes.x + antes.width))

    // 9e. El fondo: botón, imagen aplicada, menú, otro fondo, visibilidad y apagarlo
    const imagenDelFondo = (): Promise<string> => js(`getComputedStyle(document.getElementById('fondo')).backgroundImage`)
    p.imagen1 = (await imagenDelFondo()).slice(0, 30)
    comprobar('hay una imagen de fondo aplicada', (await imagenDelFondo()).startsWith('url("data:image/jpeg;base64,'), p.imagen1)
    comprobar('el panel lo sabe (para dar más contraste)', await existe('#panel.con-fondo'))
    p.opacidad = await js<string>(`getComputedStyle(document.getElementById('fondo')).opacity`)
    comprobar('empieza con la visibilidad por defecto', Math.abs(Number(p.opacidad) - 0.5) < 0.05, p.opacidad)

    await escribirYEnviar(MENSAJE_DEMO)
    await esperar(500)
    await esperarFin(15_000)
    await esperar(400)
    await capturar('9e-con-fondo')

    await pulsar('#fondo-boton')
    comprobar('se abre el menú del fondo', await esperarSelector('#fondo-menu:not([hidden]) .boton-memoria', 2000))
    p.menu = await textoDe('#fondo-menu')
    comprobar('el menú dice cuántas imágenes hay', /3 imágenes/.test(String(p.menu)), p.menu)
    await capturar('9f-menu-fondo')

    const antesDeCambiar = await imagenDelFondo()
    await js(`[...document.querySelectorAll('#fondo-menu .boton-memoria')].find((b) => b.textContent === 'Otro fondo').click()`)
    await esperar(600)
    const despues = await imagenDelFondo()
    comprobar('«Otro fondo» cambia la imagen', despues !== antesDeCambiar && despues.startsWith('url("data:image/jpeg'))

    await js(`(() => { const r = document.querySelector('#fondo-menu input[type=range]'); r.value = '80'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await esperar(500)
    p.opacidad2 = await js<string>(`getComputedStyle(document.getElementById('fondo')).opacity`)
    comprobar('el control de visibilidad cambia lo que se ve', Math.abs(Number(p.opacidad2) - 0.8) < 0.05, p.opacidad2)
    comprobar('y la imagen no se vuelve a cargar', (await imagenDelFondo()) === despues)
    await capturar('9g-visibilidad-alta')

    await js(`(() => { const c = document.querySelector('#fondo-menu input[type=checkbox]'); c.click() })()`)
    await esperar(500)
    comprobar('apagar el fondo lo quita', !(await existe('#panel.con-fondo')) && (await imagenDelFondo()) === 'none')
    await js(`(() => { const c = document.querySelector('#fondo-menu input[type=checkbox]'); c.click() })()`)
    await esperar(700)
    comprobar('encenderlo lo devuelve', (await existe('#panel.con-fondo')) && (await imagenDelFondo()).startsWith('url("data:image/jpeg'))

    // Esc cierra el menú sin cerrar el panel
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(250)
    comprobar('Esc cierra el menú', await js<boolean>(`document.getElementById('fondo-menu').hidden`))
    comprobar('y el panel sigue abierto', orbe.estaExpandido)
    // Un clic fuera también lo cierra
    await pulsar('#fondo-boton')
    await esperarSelector('#fondo-menu:not([hidden])', 2000)
    await js(`document.getElementById('mensajes').click()`)
    await esperar(250)
    comprobar('un clic fuera cierra el menú', await js<boolean>(`document.getElementById('fondo-menu').hidden`))
  }

  /** Voz (leer las respuestas) y dictado por micrófono (con el micrófono falso de Chromium y una transcripción de mentira). */
  /** La bandeja no se crea en la prueba, pero su orden «nueva conversación» llega a la interfaz por este canal. */
  /** El personaje: figura, 20 expresiones, menú, rueda del ratón, avisos de conectores (Claude Code) y su globito. */
  const pasosPersonaje = async ({ actividad }: ExtrasHumo): Promise<void> => {
    const p: Record<string, unknown> = {}
    informe.personaje = p
    const diag = (): Promise<{ figura: string; expresion: string; estado: string }> => js('window.__orbeDiagnostico()')
    await js('window.__orbeFiguraLista()')
    p.diag = await diag()
    comprobar('la figura por defecto es el conejo 3D', (p.diag as { figura: string }).figura === '3d', p.diag)
    comprobar('se dibuja con three.js en su propio lienzo', (await existe('#orbe-caja canvas.personaje-3d')) && (await js<boolean>(`document.getElementById('orbe-canvas').hidden`)))
    comprobar('el modelo tiene geometría y texturas', ((p.diag as { triangulos: number }).triangulos ?? 0) > 1000 && ((p.diag as { texturas: number }).texturas ?? 0) >= 3, p.diag)
    await capturar('12-conejo-3d')

    // El estado de la conversación cambia la cara
    await js(`window.__orbeEstado('pensando')`)
    await esperar(400)
    comprobar('pensando pone cara de pensativo', (await diag()).expresion === 'pensativo', await diag())
    await js(`window.__orbeEstado('reposo')`)

    // Menú «Agentes»: quién trabaja y en qué (un encargo del chat aparece y desaparece al terminar)
    orbe.establecerExpandido(true)
    await esperar(500)
    await pulsar('#personaje-boton')
    comprobar('se abre el menú de agentes', await esperarSelector('#personaje-menu:not([hidden]) [data-pestana="agentes"]', 2000))
    comprobar('sin agentes, lo dice', await existe('#personaje-menu .memoria-nota'))
    await js(`window.dispatchEvent(new CustomEvent('orbe:accion', { detail: { accionId: 'h1', herramienta: 'delegar', estado: 'en_curso', titulo: 'Encargo a correo: Resumir la bandeja', parametros: '' } }))`)
    await esperar(300)
    p.agentes = await textosDe('#personaje-menu .actividad-titulo')
    comprobar('un encargo en curso aparece con su agente', mismos(p.agentes, ['Resumir la bandeja']) && (await existe('#personaje-boton.agentes-trabajando')), p.agentes)
    await capturar('12a-agentes')
    await js(`window.dispatchEvent(new CustomEvent('orbe:accion', { detail: { accionId: 'h1', herramienta: 'delegar', estado: 'ok', titulo: 'Encargo a correo: Resumir la bandeja', parametros: '' } }))`)
    await esperar(300)
    comprobar('al terminar, desaparece', !(await existe('#personaje-menu .actividad-titulo')) && !(await existe('#personaje-boton.agentes-trabajando')))
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(200)

    // La rueda del ratón sobre el personaje recorre las caras
    const antes = (await diag()).expresion
    await js(`document.getElementById('orbe-caja').dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))`)
    await esperar(300)
    comprobar('la rueda cambia la expresión', (await diag()).expresion !== antes, [antes, (await diag()).expresion])

    // Avisos de un conector (como Claude Code): cara, globito y lista de actividad
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(200)
    if (actividad) {
      const { deClaudeCode } = await import('./conectores/claude-code')
      actividad.publicar(deClaudeCode({ hook_event_name: 'Notification', cwd: 'C:\\proyectos\\orbe', message: 'Claude necesita permiso para usar Bash' })!)
      await esperar(500)
      comprobar('un aviso de Claude Code cambia la cara', (await diag()).expresion === 'sorprendido', await diag())
      comprobar('y enciende el globito', !(await js<boolean>(`document.getElementById('actividad-insignia').hidden`)))
      actividad.publicar(deClaudeCode({ hook_event_name: 'Stop', cwd: 'C:\\proyectos\\orbe' })!)
      await esperar(300)
      p.insignia = await textoDe('#actividad-insignia')
      comprobar('el globito cuenta los avisos', p.insignia === '2', p.insignia)
      orbe.establecerExpandido(false)
      await esperar(500)
      await capturar('12b-aviso-plegado')
      // Compañero: el bocadillo crece desde el personaje plegado y ✕ lo devuelve a su tamaño
      const { mostrarBocadillo } = await import('./companero/ipc')
      orbe.ventana.blur()
      await esperar(200)
      // Sin otra app que lo reciba, Windows puede no quitarle el foco: entonces la comprobación no dice nada.
      const conFoco = orbe.ventana.isFocused()
      comprobar(
        'el bocadillo del Compañero se muestra',
        mostrarBocadillo(orbe, { id: 'demo', texto: 'Kip Thorne calculó el agujero negro de la película con ecuaciones reales.', tipo: 'dato_curioso', app: 'VLC', pelicula: false })
      )
      await esperar(600)
      comprobar('con Profundizar, Esto no y ✕', (await textosDe('#bocadillo button')).join('|') === 'Profundizar|Esto no|✕', await textosDe('#bocadillo button'))
      comprobar('sin robar el foco', conFoco || !orbe.ventana.isFocused())
      await capturar('14a-bocadillo')
      await pulsar('#bocadillo button[title="Cerrar"]')
      await esperar(500)
      comprobar('✕ lo cierra y la ventana vuelve a ser el personaje', (await js<boolean>(`document.getElementById('bocadillo').hidden`)) && orbe.ventana.getBounds().width <= 152, orbe.ventana.getBounds())
      orbe.establecerExpandido(true)
      await esperar(500)
      await pulsar('#personaje-boton')
      await esperarSelector('#personaje-menu:not([hidden])', 2000)
      await pulsar('#personaje-menu [data-pestana="actividad"]')
      await esperar(400)
      p.actividad = await textosDe('#personaje-menu .actividad-titulo')
      comprobar('la actividad lista los avisos', mismos(p.actividad, ['Claude Code terminó · orbe', 'Claude Code te necesita · orbe']), p.actividad)
      comprobar('verlos apaga el globito', await js<boolean>(`document.getElementById('actividad-insignia').hidden`))
      comprobar('explica que el receptor está apagado', await existe('#personaje-menu .actividad-apagada'))
      await capturar('12c-actividad')
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await esperar(200)
      comprobar('Esc cierra el menú y no el panel', (await js<boolean>(`document.getElementById('personaje-menu').hidden`)) && orbe.estaExpandido)
    }
    comprobar('el personaje sigue siempre encima', orbe.ventana.isAlwaysOnTop())
  }

  const pasosBandeja = async (): Promise<void> => {
    const v: Record<string, unknown> = (informe.bandeja = {})
    await pulsar('#nueva')
    await esperar(300)
    await escribirYEnviar('Hola desde la bandeja')
    await esperarFin(15_000)
    comprobar('hay mensajes antes de la orden de la bandeja', (await contar('.msg')) >= 2)
    wc.send(CANALES.appOrden, 'nueva-conversacion')
    await esperar(600)
    v.mensajes = await contar('.msg')
    comprobar('la orden «nueva conversación» de la bandeja limpia el chat', v.mensajes === 0, v.mensajes)
    // «🔒 Privado»: el interruptor enseña la etiqueta y lo dice en el chat; al apagarlo, desaparece.
    await pulsar('#privado-boton')
    await esperar(500)
    comprobar('Privado enseña «🔒 Privado»', !(await js<boolean>(`document.getElementById('privado-chip').hidden`)) && (await js<string>(`document.getElementById('privado-boton').getAttribute('aria-pressed')`)) === 'true')
    comprobar('y avisa de que responde el modelo local', (await textosDe('#mensajes .aviso')).some((t) => t.includes('modelo local')), await textosDe('#mensajes .aviso'))
    await capturar('14b-privado')
    await pulsar('#privado-boton')
    await esperar(500)
    comprobar('al apagarlo vuelve el cerebro profundo', await js<boolean>(`document.getElementById('privado-chip').hidden`))
    // Versión nueva: la cabecera enseña el progreso y luego «Instalar» (el estado llega del proceso principal).
    wc.send(CANALES.actualizacionEvento, { fase: 'descargando', version: '9.9.9', progreso: 45 })
    await esperar(200)
    comprobar('la descarga se ve en la cabecera', (await textoDe('#actualizar-boton')) === 'Descargando 9.9.9… 45 %', await textoDe('#actualizar-boton'))
    wc.send(CANALES.actualizacionEvento, { fase: 'lista', version: '9.9.9' })
    await esperar(200)
    comprobar('y después «Instalar»', (await textoDe('#actualizar-boton')) === 'Instalar 9.9.9', await textoDe('#actualizar-boton'))
    await capturar('14c-actualizacion')
    wc.send(CANALES.actualizacionEvento, { fase: 'nada' })
    await esperar(200)
    comprobar('sin versión nueva no se ve', await js<boolean>(`document.getElementById('actualizar-boton').hidden`))
  }

  /** Configuración (proveedor, claves, dictado y voz), botón de fijar y botón de cerrar. */
  /** Tareas de fondo (en curso, programadas, completadas, permisos) y el panel de consumo. */
  const pasosTareasYConsumo = async (): Promise<void> => {
    const v: Record<string, unknown> = (informe.tareas = {})
    orbe.establecerExpandido(true)
    await esperar(400)
    await pulsar('#tareas-boton')
    comprobar('se abren las tareas', await esperarSelector('#tareas:not([hidden]) .tareas-pestanas', 3000))
    comprobar('sin tareas ofrece ideas para empezar', (await contar('#tareas .tareas-plantilla')) === 5)
    await esperar(300)
    await capturar('13a-tareas-vacio')

    // Una tarea programada a partir de una plantilla
    await js(`document.querySelector('#tareas .tareas-plantilla').click()`)
    await esperarSelector('#tareas .tareas-form', 2000)
    await esperar(300)
    await capturar('13b-tarea-nueva')
    await js(`document.querySelector('#tareas .tareas-form button[type="submit"]').click()`)
    await esperarSelector('#tareas .tarea', 2000)
    v.programada = await textoDe('#tareas .tarea .tarea-meta')
    comprobar('queda programada cada día a su hora', /Cada día a las 08:30\s*Próxima: (hoy|mañana) 08:30/.test(String(v.programada)), v.programada)
    await esperar(300)
    await capturar('13c-tarea-programada')

    // Una tarea «ahora» que pide permiso: espera en «En curso» hasta que respondes
    await js(`[...document.querySelectorAll('#tareas .memoria-cabecera button')].find((b) => b.textContent === '+ Nueva').click()`)
    await esperarSelector('#tareas .tareas-form', 2000)
    await js(`(() => {
      const f = document.querySelector('#tareas .tareas-form');
      const t = f.querySelector('textarea'); t.value = '/acciones envía el formulario'; t.dispatchEvent(new Event('input'));
      const s = f.querySelector('select'); s.value = 'ahora'; s.dispatchEvent(new Event('change'));
      f.querySelector('button[type="submit"]').click();
    })()`)
    comprobar('la tarea pide permiso en «En curso»', await esperarSelector('#tareas .tarea-permiso', 6000))
    v.insignia = await js<string>(`document.getElementById('tareas-insignia').hidden ? '' : document.getElementById('tareas-insignia').textContent`)
    comprobar('el botón de tareas avisa de que te necesita', v.insignia === '1', v.insignia)
    await esperar(300)
    await capturar('13d-tarea-permiso')
    await js(`[...document.querySelectorAll('#tareas .tarea-permiso button')].find((b) => b.textContent === 'Permitir').click()`)
    await esperar(1500)
    await js(`[...document.querySelectorAll('#tareas .tareas-pestana')][2].click()`)
    await esperarSelector('#tareas .tarea .tarea-previa', 2000)
    v.previa = await textoDe('#tareas .tarea .tarea-previa-texto')
    comprobar('la tarjeta enseña un resumen corto del resultado', String(v.previa).includes('Listo: formulario enviado.'), v.previa)
    await esperar(300)
    await capturar('13e-tarea-completada')
    await js(`document.querySelector('#tareas .tarea .tarea-previa').click()`)
    await esperarSelector('#tareas .tarea-detalle-texto', 2000)
    v.resultado = await textoDe('#tareas .tarea-detalle-texto')
    comprobar('al pulsarla se abre el resultado entero con formato', String(v.resultado).includes('Listo: formulario enviado.') && (await contar('#tareas .tarea-detalle-texto p')) >= 2, v.resultado)
    await esperar(300)
    await capturar('13e-tarea-detalle')
    await js(`document.querySelector('#tareas .memoria-cabecera .boton-icono').click()`)
    await esperar(200)

    // Consumo: lo gastado por el chat y las tareas de esta prueba
    await pulsar('#uso-boton')
    comprobar('se abre el consumo', await esperarSelector('#uso:not([hidden]) .uso-tarjetas', 3000))
    v.hoy = await textoDe('#uso .uso-tarjeta')
    comprobar('cuenta lo gastado hoy', /\$0,0\d+/.test(String(v.hoy)) && /peticiones/.test(String(v.hoy)), v.hoy)
    comprobar('con el gráfico de 14 días', (await contar('#uso .uso-barra')) === 14)
    await esperar(300)
    await capturar('13f-consumo')
    await pulsar('#uso-boton')
    await esperar(200)

    // Métricas: la cuenta de prueba, su media y la publicación estrella por encima de la media
    await pulsar('#metricas-boton')
    comprobar('al abrirse, las métricas leen la cuenta y enseñan sus publicaciones', await esperarSelector('#metricas:not([hidden]) .metricas-pub', 5000) && (await contar('#metricas .metricas-pub')) === 6)
    v.metricasTarjetas = await textoDe('#metricas .uso-tarjetas')
    comprobar('seguidores, alcance medio e interacción', /1\.?200/.test(String(v.metricasTarjetas)) && /Alcance medio/.test(String(v.metricasTarjetas)), v.metricasTarjetas)
    comprobar('la publicación estrella sale por encima de la media', (await contar('#metricas .metricas-arriba')) === 1 && (await contar('#metricas .metricas-abajo')) === 5)
    await capturar('13h-metricas')
    const mensajesAntes = await contar('#mensajes .msg.usuario')
    await js(`[...document.querySelectorAll('#metricas button')].find((b) => b.textContent === 'Analizar con Claude').click()`)
    await esperar(600)
    comprobar('«Analizar» vuelve al chat y manda el encargo de experto', (await js<boolean>(`document.getElementById('metricas').hidden`)) && (await contar('#mensajes .msg.usuario')) === mensajesAntes + 1)
    await esperarFin(15000)
    await esperar(1500)

    // La identidad responde sola a «parte» y «protocolo …» (sin llamar al modelo)
    const respuestas = await contar('#mensajes .msg.asistente')
    await escribirYEnviar('parte')
    await esperar(800)
    v.parte = await js<string>(`[...document.querySelectorAll('#mensajes .msg.asistente')].pop()?.textContent ?? ''`)
    comprobar('«parte» da el parte de situación al momento', (await contar('#mensajes .msg.asistente')) === respuestas + 1 && /Son las \d\d:\d\d/.test(String(v.parte)) && /Desde la última vez|Programado|Nada programado/.test(String(v.parte)), v.parte)
    await escribirYEnviar('protocolo inexistente')
    await esperar(800)
    v.protocolo = await js<string>(`[...document.querySelectorAll('#mensajes .msg.asistente')].pop()?.textContent ?? ''`)
    comprobar('un protocolo desconocido lista los que hay', /No encuentro «inexistente»|No tengo ningún protocolo/.test(String(v.protocolo)), v.protocolo)
    await esperar(300)
    await capturar('13g-parte')
  }

  const pasosAjustes = async (): Promise<void> => {
    const v: Record<string, unknown> = (informe.ajustes = {})
    const poner = (selector: string, valor: string): Promise<unknown> =>
      js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(valor)}; e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })()`)
    const archivoEnv = join(app.getPath('userData'), '.env')

    await pulsar('#ajustes-boton')
    await esperarSelector('#ajustes:not([hidden]) .ajuste-seccion', 3000)
    comprobar('la configuración se abre y esconde el chat', (await js<boolean>(`document.querySelector('.panel-cuerpo').hidden`)) && (await existe('#ajustes-boton[aria-pressed="true"]')))
    // v2: ocho secciones, con la nueva de Chrome (parte Chrome).
    comprobar('tiene las ocho secciones (con «Identidad», «Conectores», «Chrome» y «Visión»)', (await textosDe('#ajustes .ajuste-titulo')).length === 8, await textosDe('#ajustes .ajuste-titulo'))
    comprobar('el menú de la configuración ofrece Claude (CLI y API) y otras IA', (await textoDe('#ajustes select[aria-label="Quién responde"]')).includes('Otra IA compatible con OpenAI'))
    comprobar('la configuración se organiza en 7 grupos más Consumo, Memoria, Voz, Fondo y Tutorial', (await contar('#ajustes .ajustes-grupo[data-grupo]')) === 7 && (await contar('#ajustes .ajustes-grupo[data-aparte]')) === 5)
    comprobar('los grupos llevan iconos dibujados, no emojis', (await contar('#ajustes .ajustes-grupo-icono svg')) === 12)
    comprobar('la barra lateral solo deja Chat, Agentes, Tareas, Métricas, Memoria y Configuración', (await js<string[]>(`[...document.querySelectorAll('#carril > button')].filter((b) => b.offsetParent !== null).map((b) => b.id)`)).join() === 'chat-boton,personaje-boton,tareas-boton,metricas-boton,memoria-boton,ajustes-boton')
    await js(`document.querySelector('#ajustes .ajustes-grupo[data-aparte="uso"]').click()`)
    comprobar('«Consumo» se abre desde Configuración', await esperarSelector('#uso:not([hidden])', 2000) && (await js<boolean>(`document.getElementById('ajustes').hidden`)))
    await pulsar('#ajustes-boton')
    await esperarSelector('#ajustes:not([hidden]) .ajustes-grupos', 3000)
    await js(`document.querySelector('#ajustes .ajustes-grupo[data-aparte="fondo"]').click()`)
    comprobar('«Fondo» vuelve al chat y abre su menú con «Elegir imagen…»', await esperarSelector('#fondo-menu:not([hidden])', 2000) && (await textoDe('#fondo-menu')).includes('Elegir imagen'))
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await pulsar('#ajustes-boton')
    await esperarSelector('#ajustes:not([hidden]) .ajustes-grupos', 3000)
    const lista = await js<{ visible: number; contenido: number }>(`(() => { const l = document.querySelector('#ajustes .ajustes-grupos'); return { visible: l.clientHeight, contenido: l.scrollHeight } })()`)
    comprobar('la lista de grupos se ve entera (no se aplasta en un panel bajo)', lista.visible >= lista.contenido, lista)
    await esperar(300)
    await capturar('11a-ajustes')
    await js(`document.querySelector('#ajustes .ajustes-grupo').click()`)
    await esperar(300)
    comprobar('cada grupo abre solo su sección', (await contar('#ajustes .ajuste-seccion:not([hidden]) .ajuste-titulo')) === 1)
    await capturar('11a-ajustes-grupo')

    // Cambiar a otra IA con el preajuste de Groq y poner una clave
    await poner('#ajustes select[aria-label="Quién responde"]', 'openai')
    await esperar(150)
    await poner('#ajustes select[aria-label="Servicio"]', 'groq')
    await esperar(150)
    v.url = await js<string>(`document.querySelector('#ajustes input[aria-label="Dirección del servicio"]').value`)
    v.modelo = await js<string>(`document.querySelector('#ajustes input[aria-label="Modelo"]').value`)
    comprobar('el preajuste de Groq rellena la dirección y el modelo', v.url === 'https://api.groq.com/openai/v1' && v.modelo === 'llama-3.3-70b-versatile', v)
    await poner('#ajustes input[aria-label="Clave del servicio"]', 'gsk_clave-de-prueba')
    const claveVisible = await js<boolean>(`document.querySelector('#ajustes input[aria-label="Clave del servicio"]').type === 'password'`)
    comprobar('la clave se escribe oculta', claveVisible)

    // Dictado con Groq y voz con un servidor local
    await poner('#ajustes select[aria-label="Servicio de dictado"]', 'groq')
    await esperar(150)
    await poner('#ajustes select[aria-label="Servicio de voz"]', 'kokoro')
    await esperar(150)
    v.voz = await js<string>(`document.querySelector('#ajustes input[aria-label="Voz"]').value`)
    comprobar('el preajuste de la voz local pone una voz en español', v.voz === 'em_alex', v.voz)
    await capturar('11b-ajustes-rellenos')

    // Guardar: el .env recibe los cambios y la clave nunca vuelve a la pantalla
    await js(`document.querySelector('#ajustes .memoria-acciones .boton-memoria.primario').click()`)
    await esperar(800)
    v.mensaje = await textoDe('#ajustes .memoria-cuerpo')
    comprobar('avisa de que se guarda y reinicia', String(v.mensaje).includes('Orbe se está reiniciando'), v.mensaje)
    const env = readFileSync(archivoEnv, 'utf8')
    v.env = env.replace(/^(ORBE_[A-Z_]*KEY)=.+$/gm, '$1=<oculta>')
    comprobar('el .env tiene el proveedor, el modelo y la dirección', env.includes('ORBE_PROVEEDOR=openai') && env.includes('ORBE_MODELO=llama-3.3-70b-versatile') && env.includes('ORBE_OPENAI_URL=https://api.groq.com/openai/v1'), v.env)
    comprobar('y la clave', /ORBE_OPENAI_KEY=gsk_clave-de-prueba/.test(env))
    comprobar('y el dictado y la voz', /ORBE_STT_MODELO=whisper-large-v3-turbo/.test(env) && /ORBE_TTS_VOZ=em_alex/.test(env), v.env)
    comprobar('la clave no queda en el DOM como texto visible', !(await js<string>(`document.getElementById('ajustes').innerText`)).includes('gsk_clave-de-prueba'))
    comprobar('hay un botón para cerrar Orbe por completo', /Cerrar Orbe por completo/.test(await textoDe('#ajustes')))
    await capturar('11c-ajustes-guardado')

    // Conectores: un secreto de mentira entra cifrado en el cofre (de la carpeta temporal), no vuelve a la pantalla y se borra
    const secretoHumo = 'sb_secret_HumoDePrueba1234567890'
    const archivoCofre = join(app.getPath('userData'), 'cofre.bin')
    await js(`document.querySelector('#ajustes .memoria-cabecera .boton-icono').click()`)
    await esperar(300)
    await abrirGrupoAjustes(/Conectores/)
    v.filas = await contar('#ajustes .cofre-fila')
    // v2: ya no son «los siete secretos»: Visión sale de Conectores e Instagram/Supabase solo se ven en modo desarrollador
    // (lo detalla E2E 10). Aquí queda que nada empieza guardado y, para el ciclo del secreto, se enciende ese modo.
    comprobar('Conectores enseña sus filas, todas sin guardar', (v.filas as number) > 0 && (await contar('#ajustes .cofre-estado.guardado')) === 0, v.filas)
    comprobar('en Conectores no aparece «Guardar y reiniciar»', !/Guardar y reiniciar/.test(await textoDe('#ajustes .memoria-cuerpo')))
    comprobar('Gmail no se pega: tiene un botón «Conectar»', /Conectar/.test(await textoDe('#ajustes [data-conector="gmail"] .boton-memoria.primario, #ajustes .cofre-fila[data-clave="gmail.refresh"] .boton-memoria.primario')))
    await fijarDesarrollador(true)
    comprobar('el campo del secreto es de contraseña', await js<boolean>(`document.querySelector('#ajustes input[aria-label="Clave secreta de Supabase"]').type === 'password'`))
    await poner('#ajustes input[aria-label="Clave secreta de Supabase"]', secretoHumo)
    await js(`document.querySelector('#ajustes .cofre-fila[data-clave="supabase.secret"] .boton-memoria.primario').click()`)
    await esperar(600)
    comprobar('al guardar, el secreto queda «Guardado»', /Guardado/.test(await textoDe('#ajustes .cofre-fila[data-clave="supabase.secret"] .cofre-estado')))
    comprobar('el secreto no vuelve a la pantalla', !(await js<string>(`document.getElementById('ajustes').innerHTML`)).includes(secretoHumo) && (await js<string>(`document.querySelector('#ajustes input[aria-label="Clave secreta de Supabase"]').value`)) === '')
    let cofreBin = Buffer.alloc(0)
    try {
      cofreBin = readFileSync(archivoCofre)
    } catch {
      // se comprueba abajo
    }
    comprobar('cofre.bin existe y está cifrado (el secreto no aparece en claro)', cofreBin.length > 0 && !cofreBin.includes(Buffer.from(secretoHumo)) && !cofreBin.includes(Buffer.from('supabase.secret')), cofreBin.length)
    comprobar('el secreto no acaba en el .env', !readFileSync(archivoEnv, 'utf8').includes(secretoHumo))
    await capturar('11d-conectores')
    await js(`document.querySelector('#ajustes .cofre-fila[data-clave="supabase.secret"] .boton-memoria.peligro').click()`)
    await esperar(200)
    comprobar('borrar pide un segundo clic', /Pulsa otra vez/.test(await textoDe('#ajustes .cofre-fila[data-clave="supabase.secret"]')))
    await js(`document.querySelector('#ajustes .cofre-fila[data-clave="supabase.secret"] .boton-memoria.peligro').click()`)
    await esperar(600)
    comprobar('y al confirmar queda «Sin guardar»', (await contar('#ajustes .cofre-estado.guardado')) === 0)
    await fijarDesarrollador(false)

    // Esc vuelve al chat sin cerrar el panel
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(300)
    comprobar('Esc cierra la configuración y no el panel', !(await js<boolean>(`document.querySelector('.panel-cuerpo').hidden`)) && orbe.estaExpandido)

    // El panel abierto está siempre por encima (sin botón de fijar, decisión del usuario)
    comprobar('sin botón de fijar y siempre encima', !(await existe('#fijar-boton')) && orbe.ventana.isAlwaysOnTop())

    // El botón de cerrar solo recoge el panel
    await pulsar('#cerrar-boton')
    await esperar(500)
    comprobar('cerrar recoge el panel al orbe', !orbe.estaExpandido && orbe.estaVisible)
    orbe.establecerExpandido(true)
    await esperar(500)
  }

  const pasosVoz = async (): Promise<void> => {
    const v: Record<string, unknown> = {}
    informe.voz = v
    const escribir = (texto: string): Promise<unknown> =>
      js(`(() => { const t = document.getElementById('entrada'); t.value = ${JSON.stringify(texto)}; t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    const campo = (): Promise<string> => js(`document.getElementById('entrada').value`)
    const estadoLinea = (): Promise<string> => js(`document.getElementById('estado-linea').hidden ? '' : document.getElementById('estado-linea').textContent`)
    const pulsarEscape = (): Promise<unknown> => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    const casilla = (n: number): string => `#voz-menu .memoria-opcion:nth-of-type(${n}) input`

    // 10a. El menú de voz y su convivencia con el del fondo
    await pulsar('#nueva')
    await esperar(400)
    comprobar('hay botón de voz y de micrófono', (await existe('#voz-boton')) && (await existe('#microfono')))
    await pulsar('#voz-boton')
    comprobar('se abre el menú de voz', await esperarSelector('#voz-menu:not([hidden]) .voz-selector', 2000))
    v.menu = await textoDe('#voz-menu')
    v.voces = await js<number>(`speechSynthesis.getVoices().length`)
    comprobar('el menú explica el estado del dictado', /Dictado listo \(whisper-1, idioma es\)/.test(String(v.menu)), v.menu)
    comprobar('y ofrece leer en voz alta, probar y parar', /Leer las respuestas en voz alta/.test(String(v.menu)) && /Probar la voz/.test(String(v.menu)) && /Parar/.test(String(v.menu)))
    await capturar('10a-menu-voz')
    await pulsar('#fondo-boton')
    await esperar(300)
    comprobar('abrir el del fondo cierra el de voz', (await js<boolean>(`document.getElementById('voz-menu').hidden`)) && !(await js<boolean>(`document.getElementById('fondo-menu').hidden`)))
    await pulsarEscape()
    await esperar(200)

    // 10b. Dictar: un clic graba (el orbe «escucha»), otro clic termina y el texto aparece en el campo
    await pulsar('#microfono')
    comprobar('empieza a grabar', await esperarSelector('#microfono.grabando', 4000))
    await esperar(1500)
    v.estadoGrabando = await estadoLinea()
    v.orbeGrabando = await estadoOrbe()
    comprobar('la línea de estado cuenta el tiempo y explica cómo terminar', /^Grabando… 0:0\d · pulsa el micrófono para terminar/.test(String(v.estadoGrabando)), v.estadoGrabando)
    comprobar('el orbe pasa a «escuchando»', v.orbeGrabando === 'escuchando', v.orbeGrabando)
    await capturar('10b-grabando')
    await pulsar('#microfono')
    comprobar('al terminar, el texto dictado aparece en el campo', await (async () => {
      const limite = Date.now() + 8000
      while (Date.now() < limite) {
        if ((await campo()).includes('Texto dictado de prueba')) return true
        await esperar(150)
      }
      return false
    })(), await campo())
    comprobar('ya no graba y la línea de estado se limpia', !(await existe('#microfono.grabando')) && (await estadoLinea()) === '', await estadoLinea())
    comprobar('el orbe vuelve a reposo', (await estadoOrbe()) === 'reposo')
    await capturar('10c-dictado')

    // 10d. Dictar sobre lo que ya hay escrito lo añade con un espacio
    await escribir('Hola,')
    await pulsar('#microfono')
    await esperarSelector('#microfono.grabando', 4000)
    await esperar(1200)
    await pulsar('#microfono')
    await esperar(2500)
    comprobar('lo dictado se añade a lo escrito', (await campo()) === 'Hola, Texto dictado de prueba', await campo())
    await escribir('')

    // 10e. Esc cancela la grabación sin transcribir nada
    await pulsar('#microfono')
    await esperarSelector('#microfono.grabando', 4000)
    await esperar(800)
    await pulsarEscape()
    await esperar(1500)
    comprobar(
      'Esc descarta la grabación',
      !(await existe('#microfono.grabando')) && (await campo()) === '',
      { grabando: await existe('#microfono.grabando'), campo: await campo(), estado: await estadoLinea(), botonDeshabilitado: await js(`document.getElementById('microfono').disabled`) }
    )
    comprobar('y el panel sigue abierto', orbe.estaExpandido)

    // 10f. Con «enviar al terminar de dictar», el mensaje sale solo
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden])', 2000)
    await js(`document.querySelector('#voz-menu .memoria-opcion:last-of-type input').click()`)
    await esperar(200)
    await js(`document.body.click()`)
    await nuevaConversacionHumo()
    await pulsar('#microfono')
    await esperarSelector('#microfono.grabando', 4000)
    await esperar(1200)
    await pulsar('#microfono')
    comprobar('el mensaje dictado se envía solo', await esperarSelector('.msg.usuario', 8000))
    v.enviado = await textoDe('.msg.usuario .contenido-plano')
    comprobar('con el texto dictado', v.enviado === 'Texto dictado de prueba', v.enviado)
    await esperarFin(15_000)
    await esperar(400)
    // Se vuelve a dejar apagado para el resto de la prueba.
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden])', 2000)
    await js(`document.querySelector('#voz-menu .memoria-opcion:last-of-type input').click()`)
    await js(`document.body.click()`)

    // 10g. Leer las respuestas: frase a frase, saltándose el código, y Esc la corta
    await nuevaConversacionHumo()
    await js(`(() => {
      window.__dicho = [];
      const original = speechSynthesis.speak.bind(speechSynthesis);
      speechSynthesis.speak = (u) => { window.__dicho.push(u.text); u.volume = 0; original(u) }; // en silencio: la prueba no debe sonar
    })()`)
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden])', 2000)
    await js(`document.querySelector('#voz-menu .memoria-opcion:first-of-type input').click()`)
    await esperar(200)
    comprobar('el botón de voz se marca como activo', await existe('#voz-boton.activo'))
    await js(`document.body.click()`)
    await escribirYEnviar(MENSAJE_DEMO)
    await esperarFin(15_000)
    await esperar(1200)
    v.dicho = await js<string[]>(`window.__dicho`)
    comprobar('se leyó la respuesta por frases', (v.dicho as string[]).includes('Claro, esto es una respuesta de demostración para ver cómo se pinta el chat.'), v.dicho)
    comprobar('sin leer el código (solo avisa de que hay)', (v.dicho as string[]).some((f) => f.startsWith('Hay un bloque de código')) && !(v.dicho as string[]).some((f) => f.includes('function')), v.dicho)
    comprobar('ni los símbolos de Markdown', !(v.dicho as string[]).some((f) => /[*`#]|\]\(/.test(f)), v.dicho)
    comprobar('ni la dirección web', !(v.dicho as string[]).some((f) => f.includes('example.com')), v.dicho)
    await pulsarEscape()
    await esperar(300)
    comprobar('Esc corta la voz y no cierra el panel', !(await js<boolean>(`speechSynthesis.speaking`)) && orbe.estaExpandido)

    // Y se deja apagada.
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden])', 2000)
    await js(`document.querySelector('#voz-menu .memoria-opcion:first-of-type input').click()`)
    await esperar(200)
    comprobar('apagarla la quita del botón', !(await existe('#voz-boton.activo')))
    await js(`document.body.click()`)

    // 10h. «Estilo Jarvis»: por defecto con las voces de Windows (voz masculina, grave y pausada); la neuronal, si se elige
    await nuevaConversacionHumo()
    await js(`(() => {
      window.__reproducidos = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { window.__reproducidos++; return play.call(this) };
    })()`)
    const dichosAntes = (await js<string[]>(`window.__dicho`)).length
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden]) .boton-memoria.primario', 2000)
    comprobar('el menú ofrece el estilo Jarvis', /Estilo Jarvis/.test(await textoDe('#voz-menu')))
    comprobar('y la voz neuronal como motor', /Voz neuronal «onyx»/.test(await textoDe('#voz-menu')))
    comprobar('el motor por defecto son las voces de Windows', (await js<string>(`document.querySelector('#voz-menu select[aria-label="Motor de voz"]').value`)) === 'windows')
    await js(`document.querySelector('#voz-menu .boton-memoria.primario').click()`)
    await esperar(600)
    v.prefsJarvis = await js<string>(`localStorage.getItem('orbe.voz')`)
    const prefsJarvis = JSON.parse(String(v.prefsJarvis)) as { activa: boolean; voz: string | null; velocidad: number; tono: number; motor: string }
    comprobar('activa la lectura con las voces de Windows', prefsJarvis.activa === true && prefsJarvis.motor === 'windows', prefsJarvis)
    comprobar('grave y pausado', prefsJarvis.tono === 0.7 && prefsJarvis.velocidad === 0.9, prefsJarvis)
    if ((v.voces as number) > 0) comprobar('elige una voz masculina de Windows', /raul|pablo|jorge|david|mark/i.test(String(prefsJarvis.voz)), prefsJarvis.voz)
    comprobar('el menú deja elegir la voz de Windows', !(await js<boolean>(`document.querySelector('#voz-menu select[aria-label="Voz de ${textosSistema(process.platform).nombre}"]').disabled`)))
    comprobar('pulsar «Estilo Jarvis» no cierra el menú', !(await js<boolean>(`document.getElementById('voz-menu').hidden`)))
    await capturar('10h-jarvis')
    comprobar('probar la voz (al elegir el estilo) habló con Windows y no con la neuronal', (await js<string[]>(`window.__dicho`)).length > dichosAntes && (await js<number>(`window.__reproducidos`)) === 0)

    // Y si se elige la voz neuronal, esa es la que lee
    await js(`(() => { const s = document.querySelector('#voz-menu select[aria-label="Motor de voz"]'); s.value = 'neuronal'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await esperar(300)
    comprobar('el menú muestra la voz neuronal elegida y deshabilita lo de Windows', (await js<boolean>(`document.querySelector('#voz-menu select[aria-label="Voz de ${textosSistema(process.platform).nombre}"]').disabled`)))
    await js(`document.body.click()`)
    const antesAudio = await js<number>(`window.__reproducidos`)
    const dichosNeuronal = (await js<string[]>(`window.__dicho`)).length
    await escribirYEnviar(MENSAJE_DEMO)
    await esperarFin(15_000)
    await esperar(1500)
    v.reproducidos = (await js<number>(`window.__reproducidos`)) - antesAudio
    comprobar('la respuesta se lee con la voz neuronal, frase a frase', (v.reproducidos as number) >= 5, v.reproducidos)
    comprobar('sin usar la voz de Windows', (await js<string[]>(`window.__dicho`)).length === dichosNeuronal)

    // Se deja todo como estaba.
    await pulsar('#voz-boton')
    await esperarSelector('#voz-menu:not([hidden])', 2000)
    await js(`document.querySelector('#voz-menu .memoria-opcion:first-of-type input').click()`)
    await esperar(200)
    await js(`document.body.click()`)
    comprobar('queda apagada', !(await existe('#voz-boton.activo')))

    // 10i. El botón de copiar sigue funcionando con los permisos restringidos (el portapapeles exige que la ventana tenga el foco)
    app.focus({ steal: true })
    orbe.ventana.focus()
    await esperar(400)
    const copiado = await wc.executeJavaScript(
      `(async () => { const b = document.querySelector('.msg.asistente .boton-copiar'); b.click(); await new Promise((r) => setTimeout(r, 400)); return b.textContent })()`,
      true
    )
    v.portapapeles = await wc.executeJavaScript(
      `(async () => { try { await navigator.clipboard.writeText('x'); return 'ok' } catch (e) { return e.name + ': ' + e.message } })()`,
      true
    )
    comprobar('copiar al portapapeles sigue permitido', copiado === 'Copiado', [copiado, v.portapapeles])
  }

  /** «Nueva conversación» y un respiro, para empezar un paso con la pantalla limpia. */
  const nuevaConversacionHumo = async (): Promise<void> => {
    await pulsar('#nueva')
    await esperar(400)
  }

  /**
   * Modo agente: líneas de acción, estado «actuando», tarjeta de permiso y Detener, ensayados con el proveedor de
   * demostración (que simula acciones: no se usa ninguna herramienta de verdad ni se toca nada del equipo).
   */
  const pasosAgente = async (): Promise<void> => {
    const a: Record<string, unknown> = {}
    informe.agente = a
    const nuevaConversacion = async (): Promise<void> => {
      await pulsar('#nueva')
      await esperar(400)
    }
    const estadosAcciones = (): Promise<string[]> => js(`[...document.querySelectorAll('.msg.asistente .accion')].map((e) => e.dataset.estado)`)
    const tarjetaVisible = (): Promise<boolean> => existe('#confirmacion:not([hidden]) .confirmacion-permitir')
    const detenerVisible = (selector: string): Promise<boolean> =>
      js(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); return !!b && !b.hidden && getComputedStyle(b).display !== 'none' })()`)

    // 11a. Una tarea con acciones: búsqueda, tarjeta de permiso (se permite) y más texto
    await nuevaConversacion()
    await escribirYEnviar('/acciones')
    a.hayAccionEnCurso = await esperarSelector('.msg.asistente .accion[data-estado="en_curso"]', 6000)
    comprobar('aparece la línea de la acción en curso', a.hayAccionEnCurso === true)
    await esperar(300)
    a.orbeActuando = await estadoOrbe()
    comprobar('el orbe pasa a «actuando» mientras la acción corre', a.orbeActuando === 'actuando', a.orbeActuando)
    a.detenerTarea = await detenerVisible('#detener-accion')
    comprobar('«Detener la tarea» está a la vista mientras el agente actúa', a.detenerTarea === true)
    await capturar('11a-accion')
    a.tarjeta = await esperarSelector('#confirmacion:not([hidden]) .confirmacion-permitir', 6000)
    comprobar('aparece la tarjeta de permiso del agente', a.tarjeta === true)
    a.tituloTarjeta = await textoDe('#confirmacion .confirmacion-titulo')
    comprobar('la tarjeta dice la acción exacta', String(a.tituloTarjeta).includes('Enviar el formulario de contacto'), a.tituloTarjeta)
    comprobar('la tarjeta no roba el foco al campo de texto', await js<boolean>(`document.activeElement?.closest('#confirmacion') === null`))
    await capturar('11a-tarjeta')
    await pulsar('#confirmacion .confirmacion-permitir')
    comprobar('la tarea termina tras permitirla', await esperarFin(8000))
    await esperar(1300)
    a.estados = await estadosAcciones()
    a.tramos = (await textosDe('.msg.asistente .contenido')).map((t) => t.trim())
    comprobar('las dos acciones quedan en el chat, hechas', mismos(a.estados, ['ok', 'ok']), a.estados)
    comprobar(
      'el texto de antes y de después va en tramos separados',
      mismos(a.tramos, ['Voy a buscarlo.', 'Listo: formulario enviado.']),
      a.tramos
    )
    comprobar('la tarjeta se cierra', !(await tarjetaVisible()))
    comprobar('«Detener la tarea» desaparece al terminar', !(await detenerVisible('#detener-accion')))
    a.orbeFinal = await estadoOrbe()
    comprobar('el orbe vuelve a reposo', a.orbeFinal === 'reposo', a.orbeFinal)
    await capturar('11a-final')
    // El detalle se despliega con sus parámetros y su resultado.
    await pulsar('.msg.asistente .accion .accion-cabecera')
    a.detalle = await textoDe('.msg.asistente .accion .accion-detalle')
    comprobar('el detalle de la acción trae parámetros y resultado', String(a.detalle).includes('Parámetros') && String(a.detalle).includes('3 resultados'), a.detalle)

    // 11b. El usuario no permite la acción: queda como «no permitida» y el agente lo acepta
    await nuevaConversacion()
    await escribirYEnviar('/acciones')
    comprobar('la tarjeta aparece otra vez', await esperarSelector('#confirmacion:not([hidden]) .confirmacion-cancelar', 8000))
    await pulsar('#confirmacion .confirmacion-cancelar')
    comprobar('la tarea termina tras cancelar', await esperarFin(8000))
    await esperar(500)
    a.estadosCancelada = await estadosAcciones()
    comprobar('la segunda acción queda como «no permitida»', mismos(a.estadosCancelada, ['ok', 'denegada']), a.estadosCancelada)
    comprobar('el agente acepta la negativa', String(await textosDe('.msg.asistente .contenido').then((t) => t.at(-1))).includes('No envié'))

    // 11c. Detener con el botón de la tarea
    await nuevaConversacion()
    await escribirYEnviar('/colgada')
    comprobar('la acción colgada está en curso', await esperarSelector('.msg.asistente .accion[data-estado="en_curso"]', 6000))
    await esperar(400)
    await capturar('11c-colgada')
    await pulsar('#detener-accion')
    comprobar('Detener corta la tarea', await esperarFin(4000))
    await esperar(500)
    a.estadosDetenida = await estadosAcciones()
    comprobar('la acción queda como detenida', mismos(a.estadosDetenida, ['cancelada']), a.estadosDetenida)
    comprobar('la burbuja avisa de que la tarea se detuvo', (await textoDe('.msg.asistente .nota')).includes('Tarea detenida'))
    await capturar('11c-detenida')

    // 11d. Esc también detiene al agente (en lugar de plegar el panel)
    await nuevaConversacion()
    await escribirYEnviar('/colgada')
    comprobar('la acción colgada empieza de nuevo', await esperarSelector('.msg.asistente .accion[data-estado="en_curso"]', 6000))
    await esperar(300)
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    comprobar('Esc detiene la tarea', await esperarFin(4000))
    comprobar('con Esc el panel sigue abierto', orbe.estaExpandido)

    // 11e. Con el panel plegado, el orbe lleva su propio «Detener»
    await nuevaConversacion()
    await escribirYEnviar('/colgada')
    comprobar('la acción colgada empieza otra vez', await esperarSelector('.msg.asistente .accion[data-estado="en_curso"]', 6000))
    orbe.establecerExpandido(false)
    await esperar(600)
    a.detenerOrbe = await detenerVisible('#detener-orbe')
    comprobar('el orbe plegado muestra su «Detener»', a.detenerOrbe === true)
    await capturar('11e-plegado')
    await pulsar('#detener-orbe')
    comprobar('el «Detener» del orbe corta la tarea', await esperarFin(4000))
    await esperar(400)
    comprobar('el «Detener» del orbe se esconde al terminar', !(await detenerVisible('#detener-orbe')))
    orbe.establecerExpandido(true)
    await esperar(600)

    // 11f. Una búsqueda web: la línea de acción y las fuentes como enlaces bajo la respuesta
    await nuevaConversacion()
    await escribirYEnviar('/busca')
    comprobar('la búsqueda de la demo termina', await esperarFin(8000))
    await esperar(500)
    a.estadosBusqueda = await estadosAcciones()
    comprobar('la búsqueda queda como hecha', mismos(a.estadosBusqueda, ['ok']), a.estadosBusqueda)
    a.fuentes = await js(
      `[...document.querySelectorAll('.msg.asistente .fuentes a')].map((e) => [e.getAttribute('href'), e.querySelector('.fuentes-nombre').textContent, e.querySelector('.fuentes-dominio').textContent])`
    )
    comprobar(
      'las fuentes son solo enlaces web, sin repetidos, con el título tal cual y el dominio',
      JSON.stringify(a.fuentes) ===
        JSON.stringify([
          ['https://www.ejemplo.org/tiempo/lima', 'El tiempo en Lima hoy', 'ejemplo.org'],
          ['https://clima.example.com/lima?dias=7', '<img src=x onerror=alert(1)> Previsión semanal', 'clima.example.com']
        ]),
      a.fuentes
    )
    comprobar('un título con HTML no crea elementos', (await js<number>(`document.querySelectorAll('.msg.asistente .fuentes img').length`)) === 0)
    comprobar(
      'las fuentes quedan al final, después del texto de la respuesta',
      await js<boolean>(`document.querySelector('.msg.asistente .fuentes')?.previousElementSibling?.classList.contains('contenido') === true`)
    )
    await capturar('11f-fuentes')
    await nuevaConversacion()
  }

  /** El marcador de potencia de la cabecera: se abre, se mueve, se guarda y se cierra con Esc. */
  const pasosPotencia = async (): Promise<void> => {
    const p: Record<string, unknown> = {}
    informe.potencia = p
    const menuAbierto = (): Promise<boolean> => existe('#potencia-menu:not([hidden])')
    /** Mueve el deslizador como lo haría una persona: arrastra (input) y suelta (change). */
    const moverA = (posicion: number): Promise<unknown> =>
      js(`(() => {
        const r = document.querySelector('#potencia-menu input[type=range]');
        r.value = ${posicion};
        r.dispatchEvent(new Event('input', { bubbles: true }));
        r.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)
    const aguja = (): Promise<string> => js(`document.getElementById('potencia-boton').style.getPropertyValue('--aguja')`)

    p.nivelInicial = await js(`document.getElementById('potencia-boton').dataset.nivel`)
    // v2: el esfuerzo por defecto pasó a «high» (decisión del usuario, parte Cerebro).
    comprobar('el marcador empieza en «high»', p.nivelInicial === 'high', p.nivelInicial)
    await pulsar('#potencia-boton')
    comprobar('el marcador abre su menú', await esperarSelector('#potencia-menu:not([hidden])', 3000))
    p.menuInicial = await textoDe('#potencia-menu')
    comprobar('el menú dice el nivel y explica cuándo se aplica', /Potente/.test(String(p.menuInicial)) && /próximo mensaje/.test(String(p.menuInicial)), p.menuInicial)
    await moverA(1)
    await esperar(300)
    comprobar('con el nivel medio no avisa del gasto', await js<boolean>(`document.querySelector('#potencia-menu .potencia-costo').hidden`))
    await capturar('12a-potencia')

    await moverA(4)
    await esperar(300)
    p.nivelMax = await js(`document.getElementById('potencia-boton').dataset.nivel`)
    p.agujaMax = await aguja()
    p.guardado = leerAjustes().esfuerzo
    p.menuMax = await textoDe('#potencia-menu')
    comprobar('al llevarlo al máximo el botón lo refleja', p.nivelMax === 'max', p.nivelMax)
    comprobar('la aguja gira hasta el final', p.agujaMax === '70deg', p.agujaMax)
    comprobar('el nivel se guarda para la próxima vez', p.guardado === 'max', p.guardado)
    comprobar('el menú explica el nivel y avisa del gasto', /Máximo/.test(String(p.menuMax)) && /más gasto/.test(String(p.menuMax)), p.menuMax)
    comprobar('el aviso de gasto se ve con potencia alta', !(await js<boolean>(`document.querySelector('#potencia-menu .potencia-costo').hidden`)))
    await capturar('12b-maximo')

    await moverA(0)
    await esperar(300)
    p.nivelBajo = await js(`document.getElementById('potencia-boton').dataset.nivel`)
    p.agujaBaja = await aguja()
    comprobar('y al bajarlo vuelve a «low» con la aguja a la izquierda', p.nivelBajo === 'low' && p.agujaBaja === '-70deg', [p.nivelBajo, p.agujaBaja])
    comprobar('el título del botón dice el nivel', (await js<string>(`document.getElementById('potencia-boton').title`)).includes('Rápido'))

    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(200)
    comprobar('Esc cierra el menú sin cerrar el panel', !(await menuAbierto()) && orbe.estaExpandido)

    // Reabrir enseña lo guardado, y abrir el menú de voz cierra el de potencia (comparten sitio).
    await pulsar('#potencia-boton')
    comprobar('al reabrir enseña el nivel guardado', (await textoDe('#potencia-menu')).includes('Rápido'))
    await pulsar('#voz-boton')
    await esperar(300)
    comprobar('abrir otro menú cierra el de potencia', !(await menuAbierto()))
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    // Se deja en «high», como empezó.
    await pulsar('#potencia-boton')
    await moverA(2)
    await esperar(300)
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  }

  // =================================================================================================================
  // E2E v2 (parte 7 · QA). Cada comprobación empieza por «E2E n:» para poder reportar por número. Todo se mira por la
  // superficie de los contratos (docs/borrador-v2/CONTRATOS.md): DOM, IPC, archivos de userData, router.log,
  // inventario.json y el puerto del puente de Chrome; nunca módulos internos de otras partes.
  // =================================================================================================================

  const rutaDatos = (nombre: string): string => join(app.getPath('userData'), nombre)
  const leerTexto = (ruta: string): string => {
    try {
      return readFileSync(ruta, 'utf8')
    } catch {
      return ''
    }
  }
  const resumenE2E = (): ResumenE2E => (informe.e2e ??= {}) as ResumenE2E
  const marcarManual = (n: number, motivo: string): void => {
    resumenE2E()[`E2E ${n}`] = { fallos: [], manual: motivo }
  }

  // Lo que el proceso principal manda a la interfaz por los canales de la v2 (aviso del modo y eventos del segundo
  // plano): se escucha envolviendo `webContents.send`, sin tocar a quien lo envía.
  const enviados: Array<{ canal: string; datos: unknown }> = []
  let escuchando = false
  const escucharEnvios = (): void => {
    if (escuchando) return
    escuchando = true
    const original = wc.send.bind(wc)
    wc.send = ((canal: string, ...args: unknown[]) => {
      if (canal === CANAL_MODO_TURNO || canal === CANALES_SEGUNDO_PLANO.evento) enviados.push({ canal, datos: args[0] })
      original(canal, ...args)
    }) as typeof wc.send
  }

  interface Turno {
    decision: DecisionLeida | null
    enConsola: DecisionLeida | null
    decisiones: number
    etiqueta: { modo: string | null; nombre: string } | null
    aviso: AvisoModo | null
    respuesta: string
  }
  /** Manda un mensaje como una persona, espera la respuesta y recoge lo que dejó el router en el registro y en la interfaz. */
  const turnoE2E = async (texto: string, maximoMs = 20_000): Promise<Turno> => {
    const desde = leerTexto(rutaDatos('router.log')).length
    const consola = salidaConsola.length
    const avisos = enviados.length
    await escribirYEnviar(texto)
    await esperar(400)
    await esperarFin(maximoMs)
    await esperar(600)
    const decisiones = leerRegistroRouter(leerTexto(rutaDatos('router.log')).slice(desde))
    const etiqueta = await js<Turno['etiqueta']>(`(() => {
      const m = [...document.querySelectorAll('.msg.asistente')].at(-1);
      const e = m?.querySelector('.etiqueta-modo[data-modo]');
      return e ? { modo: e.dataset.modo ?? null, nombre: e.textContent.trim() } : null })()`)
    const aviso = (enviados.slice(avisos).filter((e) => e.canal === CANAL_MODO_TURNO).at(-1)?.datos as AvisoModo | undefined) ?? null
    return {
      decision: decisiones.at(-1) ?? null,
      enConsola: leerRegistroRouter(salidaConsola.slice(consola).join('\n')).at(-1) ?? null,
      decisiones: decisiones.length,
      etiqueta,
      aviso,
      respuesta: await js<string>(`[...document.querySelectorAll('.msg.asistente')].at(-1)?.textContent ?? ''`)
    }
  }

  /** E2E 4: tres peticiones distintas → tres modos distintos, en router.log, en la consola y en `.etiqueta-modo`. */
  const pasosModos = async (origenEsperado: 'reglas' | 'haiku' | null): Promise<void> => {
    const turnos: Array<Turno & { esperado: string }> = []
    for (const p of PETICIONES_MODOS) {
      await nuevaConversacionHumo()
      turnos.push({ ...(await turnoE2E(p.texto, origenEsperado === 'haiku' ? 120_000 : 20_000)), esperado: p.modo })
    }
    informe.e2e4 = turnos.map((t) => ({ esperado: t.esperado, registro: t.decision?.linea ?? null, etiqueta: t.etiqueta, aviso: t.aviso }))
    const modos = turnos.map((t) => t.decision?.modo ?? '')
    comprobar('E2E 4: cada petición deja su línea [router] en router.log', turnos.every((t) => t.decision !== null), turnos.map((t) => t.decisiones))
    comprobar('E2E 4: y la misma línea sale por la consola', turnos.every((t) => t.decision && t.enConsola?.linea === t.decision.linea))
    comprobar('E2E 4: tres peticiones → tres modos distintos (y válidos)', new Set(modos).size === 3 && modos.every(esModo), modos)
    // Con Haiku basta con tres modos distintos; con las reglas locales, cada petición tiene su modo fijo.
    if (origenEsperado !== 'haiku') comprobar('E2E 4: cada una cae en su modo', turnos.every((t) => t.decision?.modo === t.esperado), turnos.map((t) => [t.esperado, t.decision?.modo]))
    comprobar(
      'E2E 4: la etiqueta .etiqueta-modo[data-modo] coincide con el registro y tiene nombre',
      turnos.every((t) => t.etiqueta?.modo === t.decision?.modo && Boolean(t.etiqueta?.nombre)),
      turnos.map((t) => t.etiqueta)
    )
    comprobar('E2E 4: la interfaz recibe el AvisoModo por CANAL_MODO_TURNO', turnos.every((t) => t.aviso?.modo === t.decision?.modo), turnos.map((t) => t.aviso))
    if (origenEsperado) comprobar(`E2E 4: el router decide con «${origenEsperado}»`, turnos.every((t) => t.decision?.origen === origenEsperado), turnos.map((t) => t.decision?.origen))
    await capturar('e2e-4-modos')
  }

  /** E2E 5: la pregunta de la prórroga carga la skill `asesoria-escritura`. */
  const pasosAsesoria = async (maximoMs = 20_000): Promise<void> => {
    await nuevaConversacionHumo()
    const t = await turnoE2E(PETICION_ASESORIA, maximoMs)
    informe.e2e5 = { registro: t.decision?.linea ?? null, etiqueta: t.etiqueta, aviso: t.aviso }
    comprobar('E2E 5: «¿Cómo le escribo a mi profesor…?» → skill=asesoria-escritura en router.log', t.decision?.skill === SKILL_ASESORIA, t.decision?.linea)
    comprobar('E2E 5: y la respuesta lleva su etiqueta de modo', Boolean(t.etiqueta?.modo), t.etiqueta)
    await capturar('e2e-5-asesoria')
  }

  /** E2E 3: «¿Qué puedes hacer?» contesta con el inventario real de `<userData>/inventario.json`. */
  const pasosInventario = async (maximoMs = 20_000): Promise<void> => {
    let inventario: unknown = null
    try {
      inventario = JSON.parse(leerTexto(rutaDatos('inventario.json')))
    } catch {
      // abajo se informa
    }
    const errores = erroresInventario(inventario)
    comprobar('E2E 3: inventario.json existe y tiene la forma del tipo Inventario', errores.length === 0, errores)
    if (errores.length > 0) return
    const inv = inventario as import('../shared/capacidades').Inventario
    const arranque = Date.now() - process.uptime() * 1000
    comprobar('E2E 3: inventario.json se regeneró al arrancar', Date.parse(inv.generado) >= arranque - 2000, [inv.generado, new Date(arranque).toISOString()])
    const nombres = inv.herramientas.map((h) => h.nombre)
    const faltan = HERRAMIENTAS_CONTRATO.filter((h) => !nombres.includes(h))
    comprobar('E2E 3: el inventario lista las herramientas de los puntos de unión', faltan.length === 0, faltan)
    const visible = (id: string): boolean | undefined => inv.conectores.find((c) => c.id === id)?.visible
    comprobar(
      'E2E 3: en el inventario, Composio y Gmail visibles; Instagram y Supabase solo en modo desarrollador',
      visible('composio') === true && visible('gmail') === true && visible('instagram') === false && visible('supabase') === false,
      inv.conectores
    )
    await nuevaConversacionHumo()
    const t = await turnoE2E(PREGUNTA_INVENTARIO, maximoMs)
    const cobertura = coberturaInventario(t.respuesta, inv)
    informe.e2e3 = { registro: t.decision?.linea ?? null, cobertura, respuesta: t.respuesta.slice(0, 600) }
    comprobar(
      'E2E 3: «¿Qué puedes hacer?» enumera el inventario real (≥ 70 % de las capacidades y los conectores visibles)',
      cobertura.fraccion >= 0.7 && cobertura.conectoresVisibles.faltan.length === 0,
      { fraccion: cobertura.fraccion, faltan: cobertura.capacidades.faltan, conectores: cobertura.conectoresVisibles.faltan }
    )
    await capturar('e2e-3-que-puedes-hacer')
  }

  /** E2E 6: agregar, modificar y borrar un recuerdo; borrar pide confirmación y archiva en `_archivo/`. */
  const pasosMemoriaV2 = async ({ memoria, herramientas }: ExtrasHumo): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e6 = {})
    const carpeta = memoria.carpeta
    const archivados = (id: string): string[] => {
      try {
        return readdirSync(join(carpeta, '_archivo')).filter((a) => a.startsWith(`${id}-`) || a === `${id}.md`)
      } catch {
        return []
      }
    }
    const buscar = (trozo: string) => memoria.estado().recuerdos.find((x) => x.cuerpo.includes(trozo) || x.titulo.includes(trozo))

    // Por IPC, como el gestor de memoria
    const guardado = await js<ResultadoMemoria>(`window.orbe.memoriaGuardar(${JSON.stringify('Recuerdo E2E: mi color favorito es el verde esmeralda')})`)
    const nuevo = buscar('verde esmeralda')
    r.agregado = { ok: guardado.ok, id: nuevo?.id }
    comprobar('E2E 6: agregar un recuerdo lo guarda sin preguntar', guardado.ok && nuevo !== undefined && existsSync(join(carpeta, `${nuevo.id}.md`)), r.agregado)
    if (!nuevo) return
    const cambiado = await js<ResultadoMemoria>(`window.orbe.memoriaActualizar(${JSON.stringify(nuevo.id)}, { cuerpo: 'Recuerdo E2E: mi color favorito es el azul cobalto' })`)
    const archivo = leerTexto(join(carpeta, `${nuevo.id}.md`))
    comprobar('E2E 6: modificarlo cambia su archivo', cambiado.ok && archivo.includes('azul cobalto') && !archivo.includes('verde esmeralda'))

    // Borrar desde el gestor: el primer clic no borra (pide confirmación); el segundo lo archiva.
    await pulsar('#memoria-boton')
    await esperarSelector('#memoria:not([hidden]) .recuerdo', 3000)
    const fila = `[...document.querySelectorAll('#memoria .recuerdo')].find((f) => f.textContent.includes('azul cobalto'))`
    await js(`${fila}?.querySelector('.recuerdo-titulo')?.click()`)
    await esperar(250)
    const boton = `[...(${fila}?.querySelectorAll('button') ?? [])].find((b) => /borrar|seguro|otra vez|confirmar/i.test(b.textContent))`
    const hayBoton = await js<boolean>(`(() => { const b = ${boton}; if (!b) return false; b.click(); return true })()`)
    await esperar(400)
    const tarjeta = await existe('#confirmacion:not([hidden])')
    r.trasPrimerClic = { hayBoton, tarjeta, boton: await js<string>(`${boton}?.textContent ?? ''`), sigue: buscar('azul cobalto') !== undefined }
    await capturar('e2e-6-borrar-confirma')
    comprobar('E2E 6: borrar un recuerdo pide confirmación', hayBoton && buscar('azul cobalto') !== undefined, r.trasPrimerClic)
    if (tarjeta) await pulsar('#confirmacion .confirmacion-permitir')
    else await js(`${boton}?.click()`)
    await esperar(600)
    r.archivo = archivados(nuevo.id)
    comprobar(
      'E2E 6: al confirmar, el recuerdo sale de la memoria y queda en _archivo/',
      buscar('azul cobalto') === undefined && !existsSync(join(carpeta, `${nuevo.id}.md`)) && (r.archivo as string[]).length === 1,
      r.archivo
    )
    await pulsar('#memoria-boton')
    await esperar(300)

    // Con el gancho: las herramientas memoria_* de verdad (lo que usa el modelo)
    if (!herramientas) {
      r.herramientas = 'sin gancho ExtrasHumo.herramientas: memoria_* solo se prueba por IPC'
      return
    }
    const preguntas: string[] = []
    let respuesta = false
    const preguntar = async (titulo: string): Promise<boolean> => {
      preguntas.push(titulo)
      return respuesta
    }
    const a = await herramientas.llamar('memoria_agregar', { texto: 'Recuerdo E2E por herramienta: juego al fútbol los sábados' }, preguntar)
    const porHerramienta = buscar('fútbol los sábados')
    comprobar('E2E 6: memoria_agregar guarda sin preguntar', !a.esError && porHerramienta !== undefined && preguntas.length === 0, [a, preguntas])
    if (!porHerramienta) return
    const m = await herramientas.llamar('memoria_modificar', { id: porHerramienta.id, texto: 'Recuerdo E2E por herramienta: juego al baloncesto los sábados' }, preguntar)
    comprobar('E2E 6: memoria_modificar cambia el recuerdo sin preguntar', !m.esError && buscar('baloncesto') !== undefined && preguntas.length === 0, [m, preguntas])
    const negado = await herramientas.llamar('memoria_borrar', { id: porHerramienta.id }, preguntar)
    comprobar('E2E 6: memoria_borrar pregunta y, si dices que no, no borra', preguntas.length === 1 && buscar('baloncesto') !== undefined, [negado, preguntas])
    respuesta = true
    const borrado = await herramientas.llamar('memoria_borrar', { id: porHerramienta.id }, preguntar)
    comprobar('E2E 6: con el sí, memoria_borrar lo archiva en _archivo/', !borrado.esError && buscar('baloncesto') === undefined && archivados(porHerramienta.id).length === 1, [borrado, archivados(porHerramienta.id)])
  }

  /** E2E 7: una tarea en segundo plano en su ventana, el chat sigue respondiendo y al terminar avisa. */
  const pasosSegundoPlano = async (): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e7 = {})
    const terminales = ['terminada', 'fallida', 'detenida']
    const notificaciones: Array<{ titulo: string; cuerpo: string }> = []
    // En la prueba no debe salir ningún aviso real de Windows: se anota en lugar de mostrarse.
    Notification.prototype.show = function (this: Notification): void {
      notificaciones.push({ titulo: this.title, cuerpo: this.body })
    }
    const eventos = (): TareaSegundoPlano[] => enviados.filter((e) => e.canal === CANALES_SEGUNDO_PLANO.evento).map((e) => e.datos as TareaSegundoPlano)
    // El nombre de la función del preload no está en el contrato: se busca por su forma (segundoPlano…Iniciar).
    const funcion = await js<string | null>(`Object.keys(window.orbe).find((k) => /segundo.?plano/i.test(k) && /iniciar/i.test(k)) ?? null`)
    r.funcion = funcion
    const encargo = 'Resume en tres puntos las ventajas de estudiar por las mañanas'
    await nuevaConversacionHumo()
    let inicio: { ok: boolean; id?: string; motivo?: string } | null = null
    if (funcion) inicio = await js(`window.orbe[${JSON.stringify(funcion)}](${JSON.stringify(encargo)})`)
    else {
      await escribirYEnviar(`En segundo plano: ${encargo}`) // el camino del usuario: el router marca segundoPlano
      await esperarFin(20_000)
    }
    r.inicio = inicio
    comprobar(`E2E 7: ${CANALES_SEGUNDO_PLANO.iniciar} devuelve { ok: true, id }`, funcion === null || (inicio?.ok === true && typeof inicio.id === 'string'), inicio)

    // La ventana propia, buscada por su título
    let ventanaSp: BrowserWindow | undefined
    for (let i = 0; i < 50 && !ventanaSp; i++) {
      ventanaSp = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === TITULO_VENTANA_SEGUNDO_PLANO)
      if (!ventanaSp) await esperar(100)
    }
    comprobar(`E2E 7: existe la ventana «${TITULO_VENTANA_SEGUNDO_PLANO}»`, ventanaSp !== undefined, BrowserWindow.getAllWindows().map((w) => w.getTitle()))

    // Mientras trabaja: una segunda tarea se rechaza con motivo y el chat sigue contestando
    const estadoAlUsarChat = eventos().at(-1)?.estado ?? 'trabajando'
    if (funcion && inicio?.ok) {
      const segunda = await js<{ ok: boolean; motivo?: string }>(`window.orbe[${JSON.stringify(funcion)}]('Otra tarea a la vez')`)
      r.segunda = segunda
      if (!terminales.includes(eventos().at(-1)?.estado ?? '')) comprobar('E2E 7: solo una tarea a la vez (la segunda se rechaza con motivo)', segunda.ok === false && Boolean(segunda.motivo), segunda)
    }
    const antes = await contar('.msg.asistente')
    await escribirYEnviar(MENSAJE_DEMO)
    await esperarFin(20_000)
    await esperar(400)
    r.estadoAlUsarChat = estadoAlUsarChat
    comprobar(
      'E2E 7: el chat sigue respondiendo mientras la tarea trabaja',
      (await contar('.msg.asistente')) > antes && !terminales.includes(estadoAlUsarChat),
      [estadoAlUsarChat, antes]
    )

    // Hasta que termine (como mucho 60 s), mirando también si sale el globo del conejo
    let globo = ''
    const limite = Date.now() + 60_000
    while (Date.now() < limite && !terminales.includes(eventos().at(-1)?.estado ?? '')) {
      globo ||= await js<string>(`(() => { const b = document.getElementById('bocadillo'); return b && !b.hidden ? b.textContent.trim() : '' })()`)
      await esperar(300)
    }
    // v2:memoria (ciclo 1): el globo, como los del Compañero, solo cabe con el conejo plegado; con el panel abierto
    // (aquí se acaba de usar el chat) queda pendiente y sale al plegarlo. Se pliega para verlo y luego se vuelve a abrir.
    const plegado = !globo && orbe.estaExpandido
    if (plegado) orbe.establecerExpandido(false)
    for (let i = 0; i < 20 && !globo; i++) {
      globo = await js<string>(`(() => { const b = document.getElementById('bocadillo'); return b && !b.hidden ? b.textContent.trim() : '' })()`)
      if (!globo) await esperar(300)
    }
    if (plegado) {
      await esperar(300)
      orbe.establecerExpandido(true)
      await esperar(400)
    }
    const final = eventos().at(-1)
    r.estados = eventos().map((e) => e.estado)
    r.notificaciones = notificaciones
    r.globo = globo.slice(0, 200)
    comprobar('E2E 7: la tarea llega a «terminada»', final?.estado === 'terminada' && (!inicio?.id || final.id === inicio.id), r.estados)
    comprobar('E2E 7: al terminar avisa con una notificación de Windows', notificaciones.length > 0, notificaciones)
    comprobar('E2E 7: y con el globo del conejo', globo.length > 0)
    await capturar('e2e-7-segundo-plano')
    if (ventanaSp && !ventanaSp.isDestroyed()) {
      try {
        const imagen = await ventanaSp.webContents.capturePage()
        writeFileSync(join(carpeta, 'e2e-7-ventana-segundo-plano.png'), imagen.toPNG())
        capturas['e2e-7-ventana-segundo-plano'] = `${imagen.getSize().width}x${imagen.getSize().height} (${ventanaSp.isVisible() ? 'visible' : 'oculta'})`
      } catch (error) {
        capturas['e2e-7-ventana-segundo-plano'] = `sin captura: ${String(error)}`
      }
    }
  }

  /** E2E 9: oscuro siempre con contraste AA, sin «expresiones» en Ajustes, el modelo solo en Ajustes y «Cargar tu diseño 3D». */
  const pasosTema = async (): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e9 = {})
    comprobar('E2E 9: el tema es oscuro (data-tema="oscuro")', (await js<string | undefined>(`document.documentElement.dataset.tema`)) === 'oscuro')
    comprobar('E2E 9: la cabecera del chat ya no tiene #modelo', !(await existe('#modelo')))
    // Colores calculados, pasados a sRGB con un lienzo (así da igual que el CSS use oklch o color-mix).
    // Un texto con degradado (background-clip: text) tiene color transparente: se miden los colores del degradado y
    // cuenta el de menos contraste.
    const medir = (selectores: string[]): Promise<Array<{ s: string; color?: string; colores?: string[]; fondos?: string[] }>> =>
      js(`(() => {
        const c = document.createElement('canvas').getContext('2d');
        const norm = (v) => { c.fillStyle = '#000'; c.fillStyle = v; return c.fillStyle };
        return ${JSON.stringify(selectores)}.map((s) => {
          const e = [...document.querySelectorAll(s)].find((x) => x.offsetParent !== null && (x.tagName === 'TEXTAREA' || x.tagName === 'INPUT' || x.textContent.trim()));
          if (!e) return { s };
          const fondos = [];
          for (let n = e; n; n = n.parentElement) fondos.push(norm(getComputedStyle(n).backgroundColor));
          const st = getComputedStyle(e);
          const degradado = (st.backgroundClip === 'text' || st.webkitBackgroundClip === 'text') ? (st.backgroundImage.match(/rgba?[(][^)]*[)]/g) ?? []).map(norm) : [];
          return { s, color: norm(st.color), colores: degradado, fondos };
        });
      })()`)
    const evaluarContraste = (medidas: Awaited<ReturnType<typeof medir>>): Array<{ s: string; razon: number | null }> =>
      medidas.map((m) => {
        const fondos = (m.fondos ?? []).map(parsearColor).filter((f): f is Rgba => f !== null)
        const colores = (m.colores?.length ? m.colores : m.color ? [m.color] : []).map(parsearColor).filter((c): c is Rgba => c !== null)
        const razon = colores.length > 0 ? Math.min(...colores.map((c) => contrasteSobrePila(c, fondos))) : null
        return { s: m.s, razon: razon === null ? null : Math.round(razon * 100) / 100 }
      })
    orbe.establecerExpandido(true)
    await esperar(400)
    const chat = evaluarContraste(await medir(['.panel-titulo', '.msg.asistente .contenido', '.msg.usuario .contenido-plano, .msg.usuario .contenido', '#entrada', '.etiqueta-modo']))
    await capturar('e2e-9-tema-chat')

    await abrirGrupoAjustes(/Quién responde|modelo/)
    r.ajustesModelo = await textoDe('#ajustes-modelo')
    comprobar('E2E 9: el nombre del modelo está en Ajustes (#ajustes-modelo)', String(r.ajustesModelo).trim().length > 0, r.ajustesModelo)
    const ajustes = evaluarContraste(await medir(['#ajustes .ajuste-titulo', '#ajustes label', '#ajustes-modelo']))
    // Todas las secciones, una a una: no debe quedar el texto «expresiones» y sí el botón del diseño 3D.
    const grupos = await js<number>(`document.querySelectorAll('#ajustes .ajustes-grupo[data-grupo]').length || 0`)
    const conExpresiones: string[] = []
    let hayDiseno3d = await existe('#cargar-diseno-3d')
    await js(`document.querySelector('#ajustes .memoria-cabecera .boton-icono')?.click()`)
    await esperar(300)
    const nGrupos = await contar('#ajustes .ajustes-grupo[data-grupo]')
    for (let i = 0; i < nGrupos; i++) {
      await js(`document.querySelectorAll('#ajustes .ajustes-grupo[data-grupo]')[${i}]?.click()`)
      await esperar(250)
      const texto = await js<string>(`document.getElementById('ajustes').innerText`)
      if (/expresiones/i.test(texto)) conExpresiones.push(await textoDe('#ajustes .ajuste-seccion:not([hidden]) .ajuste-titulo'))
      hayDiseno3d ||= await existe('#cargar-diseno-3d')
      if (/personaje/i.test(await textoDe('#ajustes .ajuste-seccion:not([hidden]) .ajuste-titulo'))) await capturar('e2e-9-ajustes-personaje')
      await js(`document.querySelector('#ajustes .memoria-cabecera .boton-icono')?.click()`)
      await esperar(250)
    }
    if (/expresiones/i.test(await js<string>(`document.getElementById('ajustes').innerText`))) conExpresiones.push('lista de grupos')
    r.grupos = grupos
    comprobar('E2E 9: no queda ningún texto «expresiones» en Ajustes', conExpresiones.length === 0, conExpresiones)
    comprobar('E2E 9: existe el botón «Cargar tu diseño 3D» (#cargar-diseno-3d)', hayDiseno3d)
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(300)

    r.contraste = [...chat, ...ajustes]
    const medidos = [...chat, ...ajustes].filter((c) => c.razon !== null)
    comprobar('E2E 9: se midieron los textos principales del chat y de Ajustes', chat.filter((c) => c.razon !== null).length >= 3 && ajustes.some((c) => c.razon !== null), r.contraste)
    comprobar('E2E 9: contraste ≥ 4,5:1 en los textos principales', medidos.every((c) => (c.razon ?? 0) >= 4.5), medidos.filter((c) => (c.razon ?? 0) < 4.5))
  }

  /** E2E 10: en Conectores solo Composio, Gmail y Chrome; con «Modo desarrollador», también Instagram y Supabase; nada de Visión. */
  const pasosConectores = async (): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e10 = {})
    const visibles = (): Promise<string[]> =>
      js(`[...new Set([...document.querySelectorAll('#ajustes [data-conector]')].filter((e) => e.offsetParent !== null).map((e) => e.dataset.conector))].sort()`)
    const domSinSecretos = async (donde: string): Promise<void> => {
      const dom = await js<string>(`document.documentElement.outerHTML + '\\n' + [...document.querySelectorAll('input, textarea')].map((e) => e.value).join('\\n')`)
      const h = buscarSecretos(dom, 'DOM').filter((x) => !x.dePrueba)
      comprobar(`E2E 10: ningún token en el DOM (${donde})`, h.length === 0, h.map(describirHallazgo))
    }
    await abrirGrupoAjustes(/Conectores/)
    r.normal = await visibles()
    // Decisión del usuario (22-nov): Composio y Gmail; la parte Chrome añade su fila, también visible.
    comprobar('E2E 10: sin modo desarrollador solo se ven composio, gmail (y chrome)', ['composio,gmail', 'chrome,composio,gmail'].includes((r.normal as string[]).join()), r.normal)
    comprobar('E2E 10: no hay fila de Visión en Conectores', (await contar('#ajustes [data-conector="vision"]')) === 0)
    comprobar('E2E 10: el interruptor #modo-desarrollador existe y empieza apagado', (await existe('#modo-desarrollador')) && ajustesCrudos()['desarrollador'] !== true, ajustesCrudos()['desarrollador'])
    await capturar('e2e-10-conectores')
    await domSinSecretos('Conectores')
    await fijarDesarrollador(true)
    r.desarrollador = await visibles()
    comprobar('E2E 10: con modo desarrollador aparecen instagram y supabase', ['instagram', 'supabase'].every((id) => (r.desarrollador as string[]).includes(id)), r.desarrollador)
    comprobar('E2E 10: y se guarda en ajustes.json (desarrollador: true)', ajustesCrudos()['desarrollador'] === true, ajustesCrudos()['desarrollador'])
    comprobar('E2E 10: tampoco entonces hay Visión', (await contar('#ajustes [data-conector="vision"]')) === 0)
    await capturar('e2e-10-conectores-desarrollador')
    await domSinSecretos('Conectores en modo desarrollador')
    await fijarDesarrollador(false)
    comprobar('E2E 10: al apagarlo vuelven a ocultarse', !(await visibles()).some((id) => id === 'instagram' || id === 'supabase') && ajustesCrudos()['desarrollador'] !== true)
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await esperar(300)
    await domSinSecretos('chat')
  }

  /** E2E 8: la extensión (MV3) y el puente. En --smoke el puente no arranca: lo real va por scripts/e2e/chrome-real.mjs. */
  const pasosChrome = async (): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e8 = {})
    const carpetaExt = join(app.getAppPath(), 'extension-chrome')
    let manifiesto: unknown = null
    try {
      manifiesto = JSON.parse(readFileSync(join(carpetaExt, 'manifest.json'), 'utf8'))
    } catch {
      // abajo se informa
    }
    const errores = manifiesto === null ? ['no existe o no es JSON'] : erroresManifiesto(manifiesto, (ruta) => existsSync(join(carpetaExt, ruta)))
    comprobar('E2E 8: extension-chrome/manifest.json es un MV3 válido', errores.length === 0, errores)
    try {
      const respuesta = await fetch(`http://127.0.0.1:${PUERTO_PUENTE_CHROME}/estado`, { signal: AbortSignal.timeout(2000) })
      r.estado = await respuesta.json()
      // Si responde algo (otro Orbe abierto, o el puente arranca también en humo), que sea la forma del contrato.
      const e = r.estado as { ok?: unknown; emparejada?: unknown }
      comprobar('E2E 8: GET /estado sin token → { ok, emparejada }', typeof e.ok === 'boolean' && typeof e.emparejada === 'boolean', r.estado)
    } catch (error) {
      r.estado = `sin respuesta en ${PUERTO_PUENTE_CHROME} (${String(error)})`
    }
    marcarManual(8, 'el puente no arranca en --smoke: con Orbe v2 abierto, `node scripts/e2e/chrome-real.mjs` (Chromium de Playwright, perfil temporal)')
  }

  /** E2E 1 y 2: arrastrar a las esquinas y al centro, recordar la posición y mantener pulsado sin crecer. */
  const pasosArrastre = async (): Promise<void> => {
    const r: Record<string, unknown> = (informe.e2e1 = {})
    orbe.establecerExpandido(false)
    await esperar(600)
    const original = orbe.ventana.getBounds()
    const area = screen.getDisplayNearestPoint({ x: original.x + original.width / 2, y: original.y + original.height / 2 }).workArea
    r.area = area
    r.escala = screen.getDisplayNearestPoint({ x: original.x, y: original.y }).scaleFactor
    // El proceso principal lee el cursor él mismo (no se fía de las coordenadas de la página): durante esta sección el
    // «cursor» es un puntero simulado que se mueve antes de cada mensaje, y al acabar vuelve el real.
    let puntero = { x: 0, y: 0 }
    const cursorReal = orbe.cursor
    orbe.cursor = () => ({ ...puntero })
    /** Mueve el puntero simulado y manda el mensaje de arrastre por el mismo IPC que el renderer. */
    const arrastreIpc = (orden: 'arrastreInicio' | 'arrastreMover', x: number, y: number): Promise<unknown> => {
      puntero = { x, y }
      return js(`window.orbe.${orden}(${x}, ${y})`)
    }
    /** El mismo camino que el renderer al arrastrar al personaje: inicio, varios movimientos y fin por IPC. */
    const arrastrar = async (x: number, y: number): Promise<Electron.Rectangle> => {
      const b = orbe.ventana.getBounds()
      const [ox, oy] = [b.x + 75, b.y + 75]
      await arrastreIpc('arrastreInicio', ox, oy)
      for (let i = 1; i <= 6; i++) {
        await arrastreIpc('arrastreMover', Math.round(ox + ((x - b.x) * i) / 6), Math.round(oy + ((y - b.y) * i) / 6))
        await esperar(30)
      }
      await js(`window.orbe.arrastreFin()`)
      await esperar(400)
      return orbe.ventana.getBounds()
    }
    const { width: an, height: al } = TAM_COLAPSADO
    // La caja del orbe plegado puede salirse del área solo por su margen transparente (HOLGURA_ORBE): lo visible del
    // conejo queda pegado al borde y dentro del área de trabajo.
    const h = HOLGURA_ORBE
    const destinos: Array<{ nombre: string; x: number; y: number; esperado: { x: number; y: number } }> = [
      // Un poco fuera de cada esquina: Orbe debe quedarse pegado al borde, dentro del área de trabajo.
      { nombre: 'arriba-izquierda', x: area.x - 40, y: area.y - 40, esperado: { x: area.x - h.x, y: area.y - h.arriba } },
      { nombre: 'arriba-derecha', x: area.x + area.width - an + 40, y: area.y - 40, esperado: { x: area.x + area.width - an + h.x, y: area.y - h.arriba } },
      { nombre: 'abajo-izquierda', x: area.x - 40, y: area.y + area.height - al + 40, esperado: { x: area.x - h.x, y: area.y + area.height - al + h.abajo } },
      { nombre: 'abajo-derecha', x: area.x + area.width - an + 40, y: area.y + area.height - al + 40, esperado: { x: area.x + area.width - an + h.x, y: area.y + area.height - al + h.abajo } },
      { nombre: 'centro', x: Math.round(area.x + area.width / 2 - an / 2), y: Math.round(area.y + area.height / 2 - al / 2), esperado: { x: Math.round(area.x + area.width / 2 - an / 2), y: Math.round(area.y + area.height / 2 - al / 2) } }
    ]
    const casi = (a: number, b: number): boolean => Math.abs(a - b) <= 1
    const resultados: Record<string, unknown> = {}
    for (const d of destinos) {
      const b = await arrastrar(d.x, d.y)
      const guardada = leerAjustes().posicion
      resultados[d.nombre] = { bounds: b, guardada }
      const dentro = b.x + h.x >= area.x && b.y + h.arriba >= area.y && b.x + b.width - h.x <= area.x + area.width && b.y + b.height - h.abajo <= area.y + area.height
      comprobar(`E2E 1: arrastrado a ${d.nombre}, queda ahí y dentro de los bordes`, dentro && casi(b.x, d.esperado.x) && casi(b.y, d.esperado.y), { b, esperado: d.esperado, area })
      comprobar(`E2E 1: arrastrado a ${d.nombre}, el tamaño no cambia`, b.width === an && b.height === al, b)
      comprobar(`E2E 1: arrastrado a ${d.nombre}, ajustes.json guarda la posición`, guardada?.x === b.x && guardada?.y === b.y, guardada)
    }
    r.destinos = resultados
    // «Reiniciar»: una ventana nueva de Orbe (sin cargar la interfaz) se coloca leyendo ajustes.json, como al arrancar.
    const { posicion: guardada, panel } = leerAjustes()
    const nueva = new VentanaOrbe('data:text/html,<title>humo</title>', '')
    const alArrancar = nueva.ventana.getBounds()
    nueva.ventana.destroy()
    if (panel) guardarAjustes({ panel }) // el constructor guarda el tamaño del panel de su ventana: se deja el de antes
    r.reinicio = { guardada, alArrancar }
    comprobar('E2E 1: tras reiniciar, Orbe arranca donde se dejó', guardada !== undefined && casi(alArrancar.x, guardada.x) && casi(alArrancar.y, guardada.y), r.reinicio)

    // E2E 2: mantener pulsado 5 s con micro-movimientos de 0–1 px (lo que hacía crecer la ventana al 150 %)
    const r2: Record<string, unknown> = (informe.e2e2 = {})
    const muestrear = async (accion: () => Promise<(() => void) | void>): Promise<{ inicial: Electron.Rectangle; tamanos: string[]; final: Electron.Rectangle }> => {
      const inicial = orbe.ventana.getBounds()
      const tamanos = new Set<string>()
      let seguir = true
      const vigia = (async () => {
        while (seguir) {
          const b = orbe.ventana.getBounds()
          tamanos.add(`${b.width}x${b.height}`)
          await esperar(50)
        }
      })()
      // `accion` puede devolver un «soltar» que se hace con el vigía ya parado: soltar sin moverse es un clic y abre
      // el panel, y ese cambio de tamaño no es el fallo que se busca.
      const soltar = await accion()
      seguir = false
      await vigia
      soltar?.()
      await esperar(300)
      return { inicial, tamanos: [...tamanos], final: orbe.ventana.getBounds() }
    }
    const jitter = (i: number): number => [0, 1, 0, -1, 1, 0, 0, 1][i % 8]!
    // a) Ratón de verdad (eventos de entrada de Chromium) sobre el personaje: pulsar, temblar 5 s y soltar.
    const caja = await js<{ x: number; y: number }>(`(() => { const r = document.getElementById('orbe-caja').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    const raton = await muestrear(async () => {
      wc.sendInputEvent({ type: 'mouseDown', x: caja.x, y: caja.y, button: 'left', clickCount: 1 })
      const fin = Date.now() + 5000
      for (let i = 0; Date.now() < fin; i++) {
        wc.sendInputEvent({ type: 'mouseMove', x: caja.x + jitter(i), y: caja.y + jitter(i + 3), button: 'left', modifiers: ['leftbuttondown'] })
        await esperar(40)
      }
      return () => wc.sendInputEvent({ type: 'mouseUp', x: caja.x, y: caja.y, button: 'left', clickCount: 1 })
    })
    r2.raton = raton
    comprobar('E2E 2: pulsar 5 s con micro-movimientos (ratón) no cambia el tamaño', raton.tamanos.length === 1 && raton.tamanos[0] === `${raton.inicial.width}x${raton.inicial.height}`, raton)
    if (orbe.estaExpandido) orbe.establecerExpandido(false)
    await esperar(500)
    // b) Por el IPC de arrastre (lo que manda el renderer si el temblor pasa del umbral), plegado y con el panel abierto.
    const temblarPorIpc = async (): Promise<void> => {
      const b = orbe.ventana.getBounds()
      const [ox, oy] = [b.x + 60, b.y + b.height - 60]
      await arrastreIpc('arrastreInicio', ox, oy)
      const fin = Date.now() + 5000
      for (let i = 0; Date.now() < fin; i++) {
        await arrastreIpc('arrastreMover', ox + jitter(i), oy + jitter(i + 3))
        await esperar(40)
      }
      await js(`window.orbe.arrastreFin()`)
    }
    const plegado = await muestrear(temblarPorIpc)
    r2.ipcPlegado = plegado
    comprobar('E2E 2: 5 s de micro-arrastre plegado no cambian el tamaño', plegado.tamanos.length === 1 && plegado.final.width === plegado.inicial.width && plegado.final.height === plegado.inicial.height, plegado)
    // Con el panel abierto (se arrastra por la cabecera): se vuelve a la esquina de siempre para que quepa.
    await arrastrar(posicionPorDefecto(area).x, posicionPorDefecto(area).y)
    orbe.establecerExpandido(true)
    await esperar(600)
    const abierto = await muestrear(temblarPorIpc)
    r2.ipcAbierto = abierto
    comprobar('E2E 2: 5 s de micro-arrastre con el panel abierto no cambian el tamaño', abierto.tamanos.length === 1 && abierto.final.width === abierto.inicial.width && abierto.final.height === abierto.inicial.height, abierto)
    await capturar('e2e-2-tras-mantener')
    // Se deja como estaba: plegado en su esquina de siempre.
    orbe.establecerExpandido(false)
    await esperar(400)
    await arrastrar(original.x, original.y)
    orbe.cursor = cursorReal
  }

  /** La sección E2E v2 del humo de demo, después de todo lo de siempre. */
  const pasosE2E = async (extras: ExtrasHumo): Promise<void> => {
    escucharEnvios()
    orbe.establecerExpandido(true)
    await esperar(500)
    const seccion = async (nombre: string, pasos: () => Promise<void>): Promise<void> => {
      try {
        await pasos()
      } catch (error) {
        comprobar(`${nombre}: la prueba terminó con un error`, false, String(error))
      }
    }
    await seccion('E2E 4', () => pasosModos('reglas'))
    await seccion('E2E 5', () => pasosAsesoria())
    await seccion('E2E 3', () => pasosInventario())
    await seccion('E2E 7', pasosSegundoPlano)
    await seccion('E2E 6', () => pasosMemoriaV2(extras))
    await seccion('E2E 9', pasosTema)
    await seccion('E2E 10', pasosConectores)
    await seccion('E2E 8', pasosChrome)
    // E2E 11 (inventario): las herramientas de siempre siguen en el inventario que ve el modelo.
    await seccion('E2E 11', async () => {
      const inv = JSON.parse(leerTexto(rutaDatos('inventario.json')) || '{}') as { herramientas?: Array<{ nombre: string }>; capacidades?: string[] }
      const nombres = (inv.herramientas ?? []).map((h) => h.nombre)
      const faltan = HERRAMIENTAS_REGRESION.filter((h) => !nombres.includes(h))
      comprobar('E2E 11: abrir apps y webs y la memoria siguen en el inventario', faltan.length === 0, faltan)
      // La búsqueda es nativa con el CLI y la API (capacidad «Buscar en internet»); `buscar_web` solo existe con
      // proveedores compatibles con OpenAI. Vale cualquiera de las dos.
      comprobar('E2E 11: la búsqueda en internet sigue en el inventario', (inv.capacidades ?? []).some((c) => /buscar en internet/i.test(c)) || nombres.includes('buscar_web'), inv.capacidades)
      marcarManual(11, 'abrir apps y webs de verdad: `node scripts/e2e/regresion-real.mjs` (guiado, con Orbe abierto)')
    })
    await seccion('E2E 1', pasosArrastre)
    orbe.establecerExpandido(true)
    await esperar(400)
  }

  /** `--smoke --real --solo-router`: E2E 4, 5 y 3 con Haiku y el modelo de verdad (lo lanza tests/e2e/router-real.test.ts). */
  const pasosRouterReal = async (): Promise<void> => {
    escucharEnvios()
    await pasosModos('haiku')
    await pasosAsesoria(120_000)
    await pasosInventario(120_000)
  }

  try {
    await new Promise<void>((r) => (wc.isLoading() ? wc.once('did-finish-load', () => r()) : r()))
    await esperar(1200)
    // El conejo 3D pesa decenas de MB: se espera a que deje de estar «cargando» antes de la primera captura.
    for (let i = 0; i < 40 && (await js<string>('window.__orbeDiagnostico().figura')) === 'cargando'; i++) await esperar(250)
    informe.webgl = await js('window.__orbeDiagnostico()')

    if (real && process.argv.includes('--solo-router')) {
      // E2E 4 y 5 contra Haiku de verdad (lo lanza tests/e2e/router-real.test.ts con ORBE_PRUEBA_REAL=1).
      await js("localStorage.setItem('orbe.tutorial.visto', '1')")
      orbe.establecerExpandido(true)
      await esperar(700)
      await pasosRouterReal()
    } else if (real) {
      // Conversación real: dos turnos para comprobar el streaming y la memoria (sin el tutorial de la primera vez).
      await js("localStorage.setItem('orbe.tutorial.visto', '1')")
      orbe.establecerExpandido(true)
      await esperar(700)
      informe.cabecera = await js(`document.getElementById('modelo')?.textContent`)
      await escribirYEnviar('Hola. Recuerda que mi número favorito es el 7. Preséntate en una frase.')
      await esperar(600)
      informe.orbeAlEnviar = await estadoOrbe()
      informe.terminoPrimero = await esperarFin(90_000)
      await esperar(700)
      await capturar('r-1-respuesta')
      await escribirYEnviar('¿Cuál era mi número favorito? Responde solo con el número.')
      informe.terminoSegundo = await esperarFin(90_000)
      await esperar(700)
      await capturar('r-2-memoria')
      informe.ultimaRespuesta = await js(`[...document.querySelectorAll('.msg.asistente .contenido')].at(-1)?.textContent`)
      informe.errores = await contar('.tarjeta-error')
      informe.burbujas = { usuario: await contar('.msg.usuario'), asistente: await contar('.msg.asistente') }
    } else {
      // 1. Estados del orbe
      for (const estado of ['reposo', 'leyendo', 'pensando', 'respondiendo', 'actuando']) {
        await js(`window.__orbeEstado(${JSON.stringify(estado)})`)
        await esperar(estado === 'leyendo' ? 500 : 900)
        await capturar(`1-${estado}`)
      }
      await js(`window.__orbeEstado('reposo')`)

      // 2. Panel expandido, vacío
      orbe.establecerExpandido(true)
      await esperar(700)
      await capturar('2-expandido')
      informe.boundsExpandido = orbe.ventana.getBounds()
      informe.cabecera = await js(`document.getElementById('modelo')?.textContent`)
      if (extras) {
        // La primera vez, Orbe avisa de que ha traído la memoria de Claude (una sola vez).
        informe.bienvenida = await textoDe('#mensajes .aviso')
        comprobar('avisa de la memoria cargada de Claude', String(informe.bienvenida).includes('He cargado 3 notas'), informe.bienvenida)
      }
      await pasosTutorial()

      // 3. Conversación de ejemplo con streaming
      await escribirYEnviar(MENSAJE_DEMO)
      await esperar(350)
      informe.orbePensando = await estadoOrbe()
      await capturar('3-pensando')
      await esperar(1100)
      informe.orbeRespondiendo = await estadoOrbe()
      await capturar('3-streaming')
      await esperar(2600)
      informe.orbeFinal = await estadoOrbe()
      await capturar('3-respuesta')
      informe.burbujas = {
        usuario: await contar('.msg.usuario'),
        asistente: await contar('.msg.asistente'),
        bloquesCodigo: await contar('.msg.asistente pre code'),
        listas: await contar('.msg.asistente li'),
        enlaces: await contar('.msg.asistente a[href]')
      }

      // 4. Error
      await escribirYEnviar('/error simulado')
      await esperar(1500)
      await capturar('4-error')
      informe.tarjetasError = await contar('.tarjeta-error')
      informe.botonReintentar = await contar('.tarjeta-error button')

      // 5. Nueva conversación
      await js(`document.getElementById('nueva')?.click()`)
      await esperar(400)
      informe.mensajesTrasNueva = await contar('.msg')
      await capturar('5-nueva')

      // 6. Lectura de pantalla (fase 3) y 7. memoria
      if (extras) {
        // E2E 11: la lectura de pantalla, el OCR y el agente (acciones, búsqueda web) de siempre no deben romperse.
        const regresion: Record<string, string[]> = {}
        const vigilar = async (nombre: string, pasos: () => Promise<void>): Promise<void> => {
          const antes = fallos.length
          await pasos()
          regresion[nombre] = fallos.slice(antes)
        }
        await vigilar('lectura de pantalla', () => pasosPantalla(extras))
        await pasosMemoria(extras)
        await pasosCaptura(extras)
        await vigilar('texto de imagen (OCR)', () => pasosTextoImagen(extras))
        await pasosPanel()
        await vigilar('agente: acciones, Detener y búsqueda web', pasosAgente)
        await pasosPotencia()
        await pasosVoz()
        await pasosPersonaje(extras)
        await pasosTareasYConsumo()
        await pasosBandeja()
        await pasosAjustes()
        for (const [nombre, nuevos] of Object.entries(regresion)) comprobar(`E2E 11: ${nombre} sigue funcionando`, nuevos.length === 0, nuevos.length)
        await pasosE2E(extras)
      }

      orbe.establecerExpandido(false)
      await esperar(400)
      informe.boundsColapsado = orbe.ventana.getBounds()
      // En reposo estable el orbe debe quedarse en ~30 fps como máximo.
      await esperar(2600)
      informe.fpsReposo = await js('window.__orbeDiagnostico().fps')

      // Que Orbe no desaparezca: si Windows lo manda debajo de otra ventana, vuelve a subir solo; y si se cae el proceso
      // gráfico, el dibujo se recarga y vuelve a verse.
      if (process.platform === 'win32') {
        informe.encimaTrasBajarlo = await probarVuelveEncima(orbe.ventana)
        comprobar('si Windows lo baja, Orbe vuelve a ponerse encima solo', informe.encimaTrasBajarlo === 'antes=debajo despues=encima', informe.encimaTrasBajarlo)
      }
      const recargada = new Promise<boolean>((r) => {
        wc.once('did-finish-load', () => r(true))
        setTimeout(() => r(false), 8000)
      })
      app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 1, name: 'GPU' })
      informe.recargaTrasGpu = await recargada
      for (let i = 0; i < 40 && (await js<string>('window.__orbeDiagnostico().figura')) === 'cargando'; i++) await esperar(250)
      await esperar(800)
      informe.figuraTrasGpu = await js('window.__orbeDiagnostico().figura')
      comprobar('si se cae el proceso gráfico, Orbe recarga su dibujo', informe.recargaTrasGpu === true, informe.recargaTrasGpu)
      comprobar('y vuelve a verse', orbe.estaVisible && informe.figuraTrasGpu !== 'cargando', informe.figuraTrasGpu)
      await capturar('16-tras-caida-gpu')
    }
  } catch (error) {
    informe.error = String(error)
  }

  // E2E 10 (registros): nada con forma de clave en la salida de la consola, el informe ni los archivos de la carpeta de
  // la prueba. Solo se dice dónde, nunca el valor.
  try {
    const hallazgos = [
      ...buscarSecretos(salidaConsola.join('\n'), 'consola del humo'),
      ...buscarSecretos(JSON.stringify(informe, null, 2), 'informe del humo'),
      ...archivosDeTexto(app.getPath('userData')).flatMap((ruta) => buscarSecretos(readFileSync(ruta, 'utf8'), ruta))
    ].filter((h) => !h.dePrueba)
    comprobar('E2E 10: ningún token en la consola, el informe ni los registros del humo', hallazgos.length === 0, hallazgos.map(describirHallazgo))
  } catch (error) {
    comprobar('E2E 10: ningún token en la consola, el informe ni los registros del humo', false, String(error))
  }

  informe.fallos = fallos
  // Resumen por número para reportar «E2E n»: cada fallo cuyo nombre empieza por «E2E n:».
  const e2e: ResumenE2E = (informe.e2e as ResumenE2E | undefined) ?? {}
  for (let n = 1; n <= 11; n++) {
    const clave = `E2E ${n}`
    e2e[clave] = { ...e2e[clave], fallos: fallos.filter((f) => f.startsWith(`${clave}:`)) }
  }
  informe.e2e = e2e
  writeFileSync(join(carpeta, real ? 'informe-real.json' : 'informe.json'), JSON.stringify(informe, null, 2))
  console.log('HUMO', JSON.stringify(informe))
  BrowserWindow.getAllWindows().forEach((w) => w.destroy())
  app.exit(informe.error || fallos.length > 0 ? 1 : 0)
}
