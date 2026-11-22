import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname } from 'node:path'
import type { Duplex } from 'node:stream'
import { PUERTO_PUENTE_CHROME, type OrdenChrome, type PreguntaDesdeChrome, type RespuestaChrome } from '../../shared/puente-chrome'
import { esPaginaWeb, sitioBloqueado, sitioDe } from './bloqueo'
import { aceptarWebSocket, rechazarUpgrade, type ConexionWs } from './websocket'

/**
 * El id fijo de la extensión de Orbe: sale de la clave pública `key` de `extension-chrome/manifest.json` (SHA-256 de
 * la clave, 32 primeras cifras hexadecimales pasadas a a–p). Así la extensión sin empaquetar tiene el mismo id esté
 * donde esté la carpeta (repositorio o instalación), y el puente puede exigir ese `Origin` exacto. La prueba
 * `chrome-manifest.test.ts` comprueba que el id coincide con la clave.
 */
export const ID_EXTENSION_ORBE = 'mjdaflnoknncgkldpjciflmkhinngakh'
export const ORIGEN_EXTENSION_ORBE = `chrome-extension://${ID_EXTENSION_ORBE}`

const CADUCIDAD_CODIGO_MS = 5 * 60_000
/** Tras tantos códigos equivocados el código deja de valer (un millón de combinaciones, cinco intentos). */
const INTENTOS_CODIGO = 5
/** La extensión debe saludar con su token nada más abrir el WebSocket. */
const ESPERA_SALUDO_MS = 5000
const TIEMPO_ORDEN_MS = 20_000
/** Abrir espera a que la página cargue (la extensión corta a los 15 s). */
const TIEMPO_ABRIR_MS = 30_000
const CUERPO_MAX = 512 * 1024

const MAX_TITULO = 500
const MAX_SELECCION = 20_000
const MAX_TEXTO = 60_000
const MAX_PREGUNTA = 2000

type SinId<T> = T extends unknown ? Omit<T, 'id'> : never
/** Una orden sin id: el puente le pone uno único al mandarla. */
export type OrdenSinId = SinId<OrdenChrome>

/** Una pestaña tal como la cuenta el puente: si su sitio está bloqueado, sin título ni dirección. */
export interface PestanaChrome {
  id: number
  ventana: number
  activa: boolean
  /** Es la activa de la última ventana de Chrome con el foco. */
  enfocada: boolean
  titulo: string
  url: string
  bloqueada?: true
  sitio?: string
}

/** El sitio está en la lista de bloqueados (Meta, cuentas de Google, bancos) o es un campo de contraseña o pago. */
export class SitioBloqueado extends Error {}
/** No hay ninguna extensión conectada ahora mismo. */
export class ChromeDesconectada extends Error {}

export interface EstadoPuente {
  /** El servidor escucha en 127.0.0.1. */
  activo: boolean
  emparejada: boolean
  conectada: boolean
  puerto: number
}

interface Emparejamiento {
  version: 1
  token: string
  origen: string
  desde: string
}

export interface OpcionesPuente {
  /** `<datos>/chrome.json`: el token y el origen de la extensión emparejada (modo 600, nunca en registros). */
  archivo: string
  /** «Preguntar a Orbe sobre esto»: la cablea quien abre el panel y manda el mensaje. */
  alPreguntar?: (p: PreguntaDesdeChrome) => void
  /** Cada vez que cambia el estado (emparejar, conectar, desconectar). */
  alCambiar?: (estado: EstadoPuente) => void
  /** Orígenes que pueden emparejarse. Por defecto, solo la extensión de Orbe. */
  origenesPermitidos?: readonly string[]
  ahora?: () => number
  tiempoOrden?: number
}

/**
 * El puente con la extensión de Chrome (B11). Escucha solo en 127.0.0.1 (nunca 0.0.0.0) y habla así:
 *
 *   GET  /estado      sin token → { ok: true, emparejada }
 *   POST /emparejar   { codigo } → { token }   (código de 6 cifras que enseña Ajustes, un uso, 5 min)
 *   POST /pregunta    Bearer token, PreguntaDesdeChrome → 202 («Preguntar a Orbe sobre esto»)
 *   GET  /conexion    WebSocket; el primer mensaje es { tipo: 'hola', token }. Luego Orbe manda
 *                     { tipo: 'orden', orden } y la extensión contesta { tipo: 'respuesta', respuesta }.
 *
 * Por qué WebSocket: desde Chrome 116 un WebSocket activo alarga la vida del service worker de la extensión mientras
 * haya mensajes dentro de la ventana de 30 s (la extensión manda un latido cada 20 s); fuente:
 * https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets. Si Orbe está cerrado, la extensión
 * se duerme y `chrome.alarms` (30 s como mínimo desde Chrome 120) la despierta para reintentar.
 *
 * Todo lo que no sea `/estado` exige el `Origin` de la extensión emparejada, y las órdenes a sitios bloqueados se
 * rechazan aquí además de en la extensión (y se vuelve a mirar la dirección que devuelve, por si hubo redirección).
 */
export class PuenteChrome {
  private servidor: Server | null = null
  private puerto = PUERTO_PUENTE_CHROME
  private emparejamiento: Emparejamiento | null
  private codigo: { valor: string; caduca: number; intentos: number } | null = null
  private conexion: ConexionWs | null = null
  private readonly pendientes = new Map<string, { resolver: (r: RespuestaChrome) => void; rechazar: (e: Error) => void }>()
  private readonly ahora: () => number
  private readonly origenes: readonly string[]

  constructor(private readonly opciones: OpcionesPuente) {
    this.ahora = opciones.ahora ?? Date.now
    this.origenes = opciones.origenesPermitidos ?? [ORIGEN_EXTENSION_ORBE]
    this.emparejamiento = leerEmparejamiento(opciones.archivo)
  }

  get estado(): EstadoPuente {
    return { activo: this.servidor !== null, emparejada: this.emparejamiento !== null, conectada: this.conexion !== null, puerto: this.puerto }
  }

  get conectada(): boolean {
    return this.conexion !== null
  }

  get emparejada(): boolean {
    return this.emparejamiento !== null
  }

  async iniciar(puerto = PUERTO_PUENTE_CHROME): Promise<number> {
    const servidor = createServer((req, res) => void this.atender(req, res))
    servidor.requestTimeout = 10_000
    servidor.headersTimeout = 5000
    servidor.on('upgrade', (req: IncomingMessage, socket: Duplex, cabeza: Buffer) => this.mejorar(req, socket, cabeza))
    await new Promise<void>((resolver, rechazar) => {
      servidor.once('error', rechazar)
      servidor.listen(puerto, '127.0.0.1', () => {
        servidor.off('error', rechazar)
        resolver()
      })
    })
    this.servidor = servidor
    this.puerto = (servidor.address() as AddressInfo).port
    this.avisar()
    return this.puerto
  }

  detener(): void {
    this.conexion?.cerrar(1001, 'Orbe se cierra.')
    this.conexion = null
    this.rechazarPendientes(new ChromeDesconectada('Orbe se está cerrando.'))
    this.servidor?.close()
    this.servidor = null
  }

  /** Un código nuevo de 6 cifras (anula el anterior). Lo enseña Ajustes; la extensión lo escribe en su ventanita. */
  generarCodigo(): { codigo: string; caduca: number } {
    const valor = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const caduca = this.ahora() + CADUCIDAD_CODIGO_MS
    this.codigo = { valor, caduca, intentos: 0 }
    return { codigo: valor, caduca }
  }

  /** Desempareja: borra el token y corta la conexión (la extensión olvida el suyo al recibir el cierre 4001). */
  olvidar(): void {
    this.emparejamiento = null
    this.codigo = null
    try {
      rmSync(this.opciones.archivo, { force: true })
    } catch {
      // sin archivo, el token ya no vale en memoria
    }
    this.conexion?.cerrar(4001, 'Desemparejada.')
    this.avisar()
  }

  /**
   * Manda una orden a la extensión y espera su respuesta. Antes de actuar sobre una pestaña pide la lista para saber
   * qué sitio es (y fija el id, por si la activa cambia entre medias); los sitios bloqueados lanzan `SitioBloqueado`.
   */
  async enviar(orden: OrdenSinId, senal?: AbortSignal): Promise<RespuestaChrome> {
    if (orden.tipo === 'abrir' && sitioBloqueado(orden.url)) throw new SitioBloqueado(motivoBloqueo(sitioDe(orden.url)))
    let final: OrdenSinId = orden
    if (orden.tipo !== 'listar_pestanas' && orden.tipo !== 'abrir') {
      const pestanas = await this.pestanas(senal)
      const p = orden.pestana === undefined ? (pestanas.find((x) => x.enfocada) ?? pestanas.find((x) => x.activa)) : pestanas.find((x) => x.id === orden.pestana)
      if (!p) throw new Error(orden.pestana === undefined ? 'No hay ninguna pestaña activa en Chrome.' : `No existe la pestaña ${orden.pestana}. Mira la lista con chrome_pestanas.`)
      if (p.bloqueada) throw new SitioBloqueado(motivoBloqueo(p.sitio ?? 'ese sitio'))
      final = { ...orden, pestana: p.id } as OrdenSinId
    }
    const r = await this.pedir(final, senal)
    if (!r.ok) {
      if (esBloqueo(r.datos)) throw new SitioBloqueado(r.error || 'La extensión lo rechazó: es un sitio o un campo bloqueado.')
      return r
    }
    if (final.tipo === 'listar_pestanas') return { ...r, datos: limpiarPestanas(r.datos) }
    const url = urlDe(r.datos)
    if (final.tipo === 'leer_pestana') {
      // La pestaña pudo navegar entre la lista y la lectura: lo leído de un sitio bloqueado no sale de aquí.
      if (url === null || sitioBloqueado(url)) throw new SitioBloqueado(motivoBloqueo(url ? sitioDe(url) : 'esa página'))
    } else if (url !== null && sitioBloqueado(url)) {
      return { id: r.id, ok: true, datos: { id: idDe(r.datos), bloqueada: true, sitio: sitioDe(url) } }
    }
    return r
  }

  /** Las pestañas abiertas, ya limpias. */
  async pestanas(senal?: AbortSignal): Promise<PestanaChrome[]> {
    const r = await this.pedir({ tipo: 'listar_pestanas' }, senal)
    if (!r.ok) throw new Error(r.error || 'La extensión no pudo listar las pestañas.')
    return limpiarPestanas(r.datos)
  }

  // -------------------------------------------------------------------------------------------
  // Órdenes por el WebSocket
  // -------------------------------------------------------------------------------------------

  private pedir(orden: OrdenSinId, senal?: AbortSignal): Promise<RespuestaChrome> {
    const conexion = this.conexion
    if (!conexion) return Promise.reject(new ChromeDesconectada('La extensión de Chrome no está conectada.'))
    if (senal?.aborted) return Promise.reject(new Error('Se detuvo.'))
    const id = randomUUID()
    const tope = this.opciones.tiempoOrden ?? (orden.tipo === 'abrir' ? TIEMPO_ABRIR_MS : TIEMPO_ORDEN_MS)
    return new Promise<RespuestaChrome>((resolver, rechazar) => {
      const limpiar = (): void => {
        clearTimeout(reloj)
        senal?.removeEventListener('abort', alAbortar)
        this.pendientes.delete(id)
      }
      const alAbortar = (): void => {
        limpiar()
        rechazar(new Error('Se detuvo.'))
      }
      const reloj = setTimeout(() => {
        limpiar()
        rechazar(new Error('Chrome no respondió a tiempo.'))
      }, tope)
      senal?.addEventListener('abort', alAbortar, { once: true })
      this.pendientes.set(id, {
        resolver: (r) => {
          limpiar()
          resolver(r)
        },
        rechazar: (e) => {
          limpiar()
          rechazar(e)
        }
      })
      conexion.enviar(JSON.stringify({ tipo: 'orden', orden: { ...orden, id } }))
    })
  }

  private rechazarPendientes(error: Error): void {
    for (const p of [...this.pendientes.values()]) p.rechazar(error)
  }

  private mejorar(req: IncomingMessage, socket: Duplex, cabeza: Buffer): void {
    const ruta = (req.url ?? '').split('?')[0]
    const e = this.emparejamiento
    if (!hostLocal(req) || ruta !== '/conexion' || !e || req.headers['origin'] !== e.origen) return rechazarUpgrade(socket, 403, 'Forbidden')
    const c = aceptarWebSocket(req, socket, cabeza)
    if (!c) return
    let saludada = false
    const espera = setTimeout(() => c.cerrar(4003, 'Sin saludo.'), ESPERA_SALUDO_MS)
    c.on('mensaje', (texto: string) => {
      let m: unknown
      try {
        m = JSON.parse(texto)
      } catch {
        return c.cerrar(1007, 'JSON no válido.')
      }
      const msg = (typeof m === 'object' && m !== null ? m : {}) as Record<string, unknown>
      if (!saludada) {
        clearTimeout(espera)
        if (msg['tipo'] !== 'hola' || typeof msg['token'] !== 'string' || !this.tokenValido(msg['token'])) return c.cerrar(4001, 'Token no válido.')
        saludada = true
        // Una sola extensión conectada: la nueva sustituye a la anterior (p. ej. tras recargarla).
        const anterior = this.conexion
        this.conexion = c
        anterior?.cerrar(4002, 'Sustituida.')
        c.enviar(JSON.stringify({ tipo: 'bienvenida' }))
        this.avisar()
        return
      }
      if (c !== this.conexion) return
      if (msg['tipo'] === 'latido') c.enviar('{"tipo":"latido"}')
      else if (msg['tipo'] === 'respuesta') this.recibirRespuesta(msg['respuesta'])
    })
    c.on('cierre', () => {
      clearTimeout(espera)
      if (this.conexion !== c) return
      this.conexion = null
      this.rechazarPendientes(new ChromeDesconectada('La extensión de Chrome se desconectó.'))
      this.avisar()
    })
  }

  private recibirRespuesta(valor: unknown): void {
    if (typeof valor !== 'object' || valor === null) return
    const r = valor as Record<string, unknown>
    if (typeof r['id'] !== 'string' || typeof r['ok'] !== 'boolean') return
    const respuesta: RespuestaChrome = { id: r['id'], ok: r['ok'] }
    if ('datos' in r) respuesta.datos = r['datos']
    if (typeof r['error'] === 'string') respuesta.error = r['error'].slice(0, 500)
    this.pendientes.get(respuesta.id)?.resolver(respuesta)
  }

  // -------------------------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------------------------

  private tokenValido(dado: string): boolean {
    const e = this.emparejamiento
    if (!e) return false
    const a = Buffer.from(dado)
    const b = Buffer.from(e.token)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  private autorizado(req: IncomingMessage): boolean {
    const e = this.emparejamiento
    if (!e || req.headers['origin'] !== e.origen) return false
    const cabecera = req.headers['authorization']
    return typeof cabecera === 'string' && cabecera.startsWith('Bearer ') && this.tokenValido(cabecera.slice(7))
  }

  private responder(res: ServerResponse, codigo: number, cuerpo?: Record<string, unknown>): void {
    res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(cuerpo ? JSON.stringify(cuerpo) : undefined)
  }

  private async atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!hostLocal(req)) return this.responder(res, 403, { error: 'Solo desde este equipo.' })
      const ruta = (req.url ?? '').split('?')[0]
      const origen = req.headers['origin']
      if (req.method === 'GET' && ruta === '/estado') {
        // Sin token, pero tampoco para páginas web: o un programa local (sin Origin) o una extensión.
        if (origen !== undefined && !/^chrome-extension:\/\/[a-p]{32}$/.test(origen)) return this.responder(res, 403, { error: 'Origen no permitido.' })
        return this.responder(res, 200, { ok: true, emparejada: this.emparejada })
      }
      if (req.method === 'POST' && ruta === '/emparejar') {
        if (typeof origen !== 'string' || !this.origenes.includes(origen)) return this.responder(res, 403, { error: 'Solo la extensión de Orbe puede emparejarse.' })
        const datos = await leerJson(req)
        const codigo = typeof datos === 'object' && datos !== null ? (datos as Record<string, unknown>)['codigo'] : undefined
        if (typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) return this.responder(res, 400, { error: 'El código son 6 cifras.' })
        const r = this.comprobarCodigo(codigo)
        if (r !== 'ok') {
          return this.responder(res, r === 'caducado' ? 410 : 401, {
            error: r === 'caducado' ? 'El código caducó o ya se usó. Pide otro en Ajustes de Orbe.' : 'El código no es correcto.'
          })
        }
        const token = randomBytes(32).toString('base64url')
        this.guardar({ version: 1, token, origen, desde: new Date(this.ahora()).toISOString() })
        // El token anterior deja de valer: si había otra conexión, se corta.
        this.conexion?.cerrar(4001, 'Emparejada de nuevo.')
        this.avisar()
        return this.responder(res, 200, { token })
      }
      if (req.method === 'POST' && ruta === '/pregunta') {
        if (!this.autorizado(req)) return this.responder(res, 401, { error: 'Falta el token de Orbe o no es válido.' })
        const p = validarPregunta(await leerJson(req))
        if (!p) return this.responder(res, 400, { error: 'Pregunta no válida.' })
        if (sitioBloqueado(p.url)) return this.responder(res, 403, { error: motivoBloqueo(sitioDe(p.url)) })
        try {
          this.opciones.alPreguntar?.(p)
        } catch {
          return this.responder(res, 500, { error: 'Orbe no pudo abrir la pregunta.' })
        }
        return this.responder(res, 202)
      }
      return this.responder(res, 404, { error: 'No existe.' })
    } catch {
      if (!res.headersSent) this.responder(res, 500, { error: 'Error interno.' })
    }
  }

  private comprobarCodigo(dado: string): 'ok' | 'mal' | 'caducado' {
    const c = this.codigo
    if (!c || this.ahora() > c.caduca) {
      this.codigo = null
      return 'caducado'
    }
    if (timingSafeEqual(Buffer.from(dado), Buffer.from(c.valor))) {
      this.codigo = null
      return 'ok'
    }
    if (++c.intentos >= INTENTOS_CODIGO) this.codigo = null
    return 'mal'
  }

  private guardar(e: Emparejamiento): void {
    mkdirSync(dirname(this.opciones.archivo), { recursive: true })
    writeFileSync(this.opciones.archivo, JSON.stringify(e, null, 2), { encoding: 'utf8', mode: 0o600 })
    this.emparejamiento = e
  }

  private avisar(): void {
    try {
      this.opciones.alCambiar?.(this.estado)
    } catch {
      // la interfaz puede no estar lista
    }
  }
}

/** Contra el DNS rebinding: el Host tiene que ser este equipo. */
function hostLocal(req: IncomingMessage): boolean {
  const host = String(req.headers['host'] ?? '').replace(/:\d+$/, '')
  return host === '127.0.0.1' || host === 'localhost'
}

const motivoBloqueo = (sitio: string): string =>
  `${sitio} está bloqueado para Orbe (Meta, cuentas de Google y bancos): ni se lee ni se toca. Si hace falta, que lo haga el usuario.`

function esBloqueo(datos: unknown): boolean {
  return typeof datos === 'object' && datos !== null && (datos as Record<string, unknown>)['bloqueado'] === true
}

function urlDe(datos: unknown): string | null {
  const u = typeof datos === 'object' && datos !== null ? (datos as Record<string, unknown>)['url'] : undefined
  return typeof u === 'string' ? u : null
}

function idDe(datos: unknown): number | undefined {
  const i = typeof datos === 'object' && datos !== null ? (datos as Record<string, unknown>)['id'] : undefined
  return typeof i === 'number' ? i : undefined
}

/** Lo que manda la extensión, comprobado; las pestañas de sitios bloqueados se quedan sin título ni dirección. */
export function limpiarPestanas(datos: unknown): PestanaChrome[] {
  if (!Array.isArray(datos)) return []
  const lista: PestanaChrome[] = []
  for (const x of datos.slice(0, 500)) {
    if (typeof x !== 'object' || x === null) continue
    const t = x as Record<string, unknown>
    if (typeof t['id'] !== 'number' || !Number.isInteger(t['id'])) continue
    const base = {
      id: t['id'],
      ventana: typeof t['ventana'] === 'number' ? t['ventana'] : 0,
      activa: t['activa'] === true,
      enfocada: t['enfocada'] === true
    }
    const url = typeof t['url'] === 'string' ? t['url'] : ''
    if (t['bloqueada'] === true || (url !== '' && sitioBloqueado(url))) {
      const sitio = typeof t['sitio'] === 'string' ? t['sitio'].slice(0, 200) : sitioDe(url)
      lista.push({ ...base, titulo: '', url: '', bloqueada: true, sitio })
    } else {
      lista.push({ ...base, titulo: typeof t['titulo'] === 'string' ? t['titulo'].slice(0, MAX_TITULO) : '', url: url.slice(0, 2048) })
    }
  }
  return lista
}

/** «Preguntar a Orbe sobre esto»: dirección web obligatoria; lo demás se recorta a su tope. */
export function validarPregunta(x: unknown): PreguntaDesdeChrome | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return null
  const o = x as Record<string, unknown>
  const url = o['url']
  if (typeof url !== 'string' || url.length > 2048 || !esPaginaWeb(url)) return null
  const texto = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.replace(/\u0000/g, '').slice(0, max) : undefined)
  const p: PreguntaDesdeChrome = { url, titulo: texto(o['titulo'], MAX_TITULO) ?? '' }
  const seleccion = texto(o['seleccion'], MAX_SELECCION)
  const cuerpo = texto(o['texto'], MAX_TEXTO)
  const pregunta = texto(o['pregunta'], MAX_PREGUNTA)
  if (seleccion) p.seleccion = seleccion
  if (cuerpo) p.texto = cuerpo
  if (pregunta) p.pregunta = pregunta
  return p
}

function leerEmparejamiento(archivo: string): Emparejamiento | null {
  try {
    if (!existsSync(archivo)) return null
    const d = JSON.parse(readFileSync(archivo, 'utf8')) as Record<string, unknown>
    if (d['version'] !== 1 || typeof d['token'] !== 'string' || d['token'].length < 32) return null
    if (typeof d['origen'] !== 'string' || !/^chrome-extension:\/\/[a-p]{32}$/.test(d['origen'])) return null
    return { version: 1, token: d['token'], origen: d['origen'], desde: typeof d['desde'] === 'string' ? d['desde'] : '' }
  } catch {
    return null
  }
}

function leerJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolver) => {
    const trozos: Buffer[] = []
    let total = 0
    req.on('data', (t: Buffer) => {
      total += t.length
      if (total > CUERPO_MAX) {
        resolver(undefined)
        req.destroy()
      } else trozos.push(t)
    })
    req.on('end', () => {
      try {
        resolver(JSON.parse(Buffer.concat(trozos).toString('utf8') || 'null'))
      } catch {
        resolver(undefined)
      }
    })
    req.on('error', () => resolver(undefined))
  })
}
