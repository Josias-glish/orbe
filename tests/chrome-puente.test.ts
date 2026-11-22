import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreguntaDesdeChrome } from '../src/shared/puente-chrome'
import { ChromeDesconectada, ORIGEN_EXTENSION_ORBE, PuenteChrome, SitioBloqueado, validarPregunta } from '../src/main/chrome/puente'
import { claveAceptacion, codificarTrama, ConexionWs, leerTramas, OP } from '../src/main/chrome/websocket'
import { sitioBloqueado } from '../src/main/chrome/bloqueo'

const ORIGEN = ORIGEN_EXTENSION_ORBE

interface Respuesta {
  estado: number
  cuerpo: Record<string, unknown>
}

function http(puerto: number, metodo: string, ruta: string, opciones: { cuerpo?: unknown; cabeceras?: Record<string, string> } = {}): Promise<Respuesta> {
  return new Promise((resolver, rechazar) => {
    const datos = opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo)
    const req = request(
      { host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers: { ...(datos ? { 'Content-Type': 'application/json' } : {}), ...opciones.cabeceras } },
      (res) => {
        let texto = ''
        res.setEncoding('utf8')
        res.on('data', (t: string) => (texto += t))
        res.on('end', () => resolver({ estado: res.statusCode ?? 0, cuerpo: texto ? (JSON.parse(texto) as Record<string, unknown>) : {} }))
      }
    )
    req.on('error', rechazar)
    req.end(datos)
  })
}

/** Una extensión de mentira: cliente WebSocket propio (tramas con máscara, como un navegador). */
interface ClienteFalso {
  enviar(m: unknown): void
  siguiente(): Promise<Record<string, unknown>>
  cierre: Promise<number>
  /** Contesta las órdenes con esta función. */
  alOrden?: (orden: Record<string, unknown>) => unknown
  recibidas: Array<Record<string, unknown>>
}

function conectarFalso(puerto: number, origen = ORIGEN): Promise<ClienteFalso> {
  return new Promise((resolver, rechazar) => {
    const req = request({
      host: '127.0.0.1',
      port: puerto,
      path: '/conexion',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'), Origin: origen }
    })
    req.on('response', (res: IncomingMessage) => rechazar(new Error(`HTTP ${res.statusCode}`)))
    req.on('error', rechazar)
    req.on('upgrade', (_res, socket: Socket) => {
      let bufer = Buffer.alloc(0)
      const cola: Array<Record<string, unknown>> = []
      const esperando: Array<(m: Record<string, unknown>) => void> = []
      let cerrar!: (c: number) => void
      const cliente: ClienteFalso = {
        recibidas: [],
        enviar: (m) => socket.write(codificarTrama(OP.texto, Buffer.from(JSON.stringify(m)), randomBytes(4))),
        siguiente: () => new Promise((r) => (cola.length ? r(cola.shift()!) : esperando.push(r))),
        cierre: new Promise<number>((r) => (cerrar = r))
      }
      socket.on('close', () => cerrar(1006))
      socket.on('data', (t: Buffer) => {
        bufer = Buffer.concat([bufer, t])
        const { tramas, resto } = leerTramas(bufer, { exigirMascara: false, max: 1 << 22 })
        bufer = Buffer.from(resto)
        for (const tr of tramas) {
          if (tr.opcode === OP.cierre) return cerrar(tr.datos.readUInt16BE(0))
          if (tr.opcode !== OP.texto) continue
          const m = JSON.parse(tr.datos.toString('utf8')) as Record<string, unknown>
          if (m['tipo'] === 'orden' && cliente.alOrden) {
            const orden = m['orden'] as Record<string, unknown>
            cliente.recibidas.push(orden)
            const r = cliente.alOrden(orden)
            if (r !== undefined) cliente.enviar({ tipo: 'respuesta', respuesta: { id: orden['id'], ...(r as object) } })
            continue
          }
          const e = esperando.shift()
          if (e) e(m)
          else cola.push(m)
        }
      })
      resolver(cliente)
    })
    req.end()
  })
}

const PESTANAS = [
  { id: 7, ventana: 1, activa: true, enfocada: true, titulo: 'Wikipedia', url: 'https://es.wikipedia.org/wiki/Lima' },
  { id: 8, ventana: 1, activa: false, enfocada: false, bloqueada: true, sitio: 'www.facebook.com' },
  // Una extensión vieja o rota que no marcase la bloqueada: Orbe la tapa igual.
  { id: 9, ventana: 1, activa: false, enfocada: false, titulo: 'Mi banco', url: 'https://www.bancolombia.com/personas' }
]

describe('puente con la extensión de Chrome', () => {
  let carpeta: string
  let archivo: string
  let ahora: number
  let preguntas: PreguntaDesdeChrome[]
  let puente: PuenteChrome
  let puerto: number

  beforeEach(async () => {
    carpeta = mkdtempSync(join(tmpdir(), 'orbe-chrome-'))
    archivo = join(carpeta, 'chrome.json')
    ahora = 1_000_000
    preguntas = []
    puente = new PuenteChrome({ archivo, ahora: () => ahora, alPreguntar: (p) => preguntas.push(p), tiempoOrden: 2000 })
    puerto = await puente.iniciar(0)
  })

  afterEach(() => {
    puente.detener()
    rmSync(carpeta, { recursive: true, force: true })
  })

  async function emparejar(): Promise<string> {
    const { codigo } = puente.generarCodigo()
    const r = await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin: ORIGEN } })
    expect(r.estado).toBe(200)
    return r.cuerpo['token'] as string
  }

  async function conectar(): Promise<ClienteFalso> {
    const token = await emparejar()
    const c = await conectarFalso(puerto)
    c.enviar({ tipo: 'hola', token })
    expect((await c.siguiente())['tipo']).toBe('bienvenida')
    return c
  }

  it('GET /estado no pide token, pero sí un Host local y nada de páginas web', async () => {
    expect(await http(puerto, 'GET', '/estado')).toEqual({ estado: 200, cuerpo: { ok: true, emparejada: false } })
    expect((await http(puerto, 'GET', '/estado', { cabeceras: { Origin: ORIGEN } })).estado).toBe(200)
    expect((await http(puerto, 'GET', '/estado', { cabeceras: { Origin: 'https://malo.example' } })).estado).toBe(403)
    expect((await http(puerto, 'GET', '/estado', { cabeceras: { Host: 'malo.example' } })).estado).toBe(403)
    expect((await http(puerto, 'GET', '/otra')).estado).toBe(404)
  })

  it('escucha solo en 127.0.0.1', () => {
    const s = (puente as unknown as { servidor: { address(): { address: string } } }).servidor
    expect(s.address().address).toBe('127.0.0.1')
  })

  it('empareja con el código de un solo uso y guarda el token en la carpeta de datos', async () => {
    const { codigo } = puente.generarCodigo()
    expect(codigo).toMatch(/^\d{6}$/)
    const mal = codigo === '000000' ? '000001' : '000000'
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo: mal }, cabeceras: { Origin: ORIGEN } })).estado).toBe(401)
    const r = await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin: ORIGEN } })
    expect(r.estado).toBe(200)
    const token = r.cuerpo['token'] as string
    expect(token.length).toBeGreaterThanOrEqual(43)
    expect(JSON.parse(readFileSync(archivo, 'utf8'))).toMatchObject({ version: 1, token, origen: ORIGEN })
    expect(puente.emparejada).toBe(true)
    // El código ya se usó.
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin: ORIGEN } })).estado).toBe(410)
    // Otro Orbe que arranca con el mismo archivo sigue emparejado.
    expect(new PuenteChrome({ archivo }).emparejada).toBe(true)
  })

  it('rechaza emparejar desde otro origen, sin código, con el código caducado o tras 5 fallos', async () => {
    const { codigo } = puente.generarCodigo()
    for (const Origin of ['https://malo.example', 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
      expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin } })).estado).toBe(403)
    }
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: {} })).estado).toBe(403)
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo: '12' }, cabeceras: { Origin: ORIGEN } })).estado).toBe(400)

    ahora += 5 * 60_000 + 1
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin: ORIGEN } })).estado).toBe(410)

    const nuevo = puente.generarCodigo().codigo
    const mal = nuevo === '999999' ? '999998' : '999999'
    for (let i = 0; i < 5; i++) await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo: mal }, cabeceras: { Origin: ORIGEN } })
    expect((await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo: nuevo }, cabeceras: { Origin: ORIGEN } })).estado).toBe(410)
    expect(puente.emparejada).toBe(false)
    expect(existsSync(archivo)).toBe(false)
  })

  it('el WebSocket exige el origen emparejado y saludar con el token', async () => {
    await expect(conectarFalso(puerto)).rejects.toThrow('403') // sin emparejar
    const token = await emparejar()
    await expect(conectarFalso(puerto, 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')).rejects.toThrow('403')
    const malo = await conectarFalso(puerto)
    malo.enviar({ tipo: 'hola', token: 'x'.repeat(token.length) })
    expect(await malo.cierre).toBe(4001)
    expect(puente.conectada).toBe(false)

    const bueno = await conectarFalso(puerto)
    bueno.enviar({ tipo: 'hola', token })
    expect(await bueno.siguiente()).toEqual({ tipo: 'bienvenida' })
    expect(puente.estado).toMatchObject({ activo: true, emparejada: true, conectada: true })
    bueno.enviar({ tipo: 'latido' })
    expect(await bueno.siguiente()).toEqual({ tipo: 'latido' })
  })

  it('manda órdenes y recibe respuestas; las pestañas bloqueadas salen sin título ni dirección', async () => {
    const c = await conectar()
    c.alOrden = (o) => (o['tipo'] === 'listar_pestanas' ? { ok: true, datos: PESTANAS } : { ok: false, error: 'no' })
    const r = await puente.enviar({ tipo: 'listar_pestanas' })
    expect(r.ok).toBe(true)
    expect(r.datos).toEqual([
      { id: 7, ventana: 1, activa: true, enfocada: true, titulo: 'Wikipedia', url: 'https://es.wikipedia.org/wiki/Lima' },
      { id: 8, ventana: 1, activa: false, enfocada: false, titulo: '', url: '', bloqueada: true, sitio: 'www.facebook.com' },
      { id: 9, ventana: 1, activa: false, enfocada: false, titulo: '', url: '', bloqueada: true, sitio: 'www.bancolombia.com' }
    ])
  })

  it('leer la pestaña activa fija su id y devuelve lo leído', async () => {
    const c = await conectar()
    c.alOrden = (o) =>
      o['tipo'] === 'listar_pestanas'
        ? { ok: true, datos: PESTANAS }
        : { ok: true, datos: { id: o['pestana'], url: 'https://es.wikipedia.org/wiki/Lima', titulo: 'Lima', texto: 'Lima es la capital', enlaces: [], seleccion: '' } }
    const r = await puente.enviar({ tipo: 'leer_pestana' })
    expect(r.datos).toMatchObject({ id: 7, texto: 'Lima es la capital' })
    expect(c.recibidas.map((o) => o['tipo'])).toEqual(['listar_pestanas', 'leer_pestana'])
    expect(c.recibidas[1]).toMatchObject({ tipo: 'leer_pestana', pestana: 7 })
  })

  it('no manda nada a la extensión para un sitio bloqueado (ni con punto final)', async () => {
    const c = await conectar()
    c.alOrden = (o) => (o['tipo'] === 'listar_pestanas' ? { ok: true, datos: PESTANAS } : { ok: true, datos: {} })
    for (const pestana of [8, 9]) {
      await expect(puente.enviar({ tipo: 'clic', pestana, selector: 'button' })).rejects.toBeInstanceOf(SitioBloqueado)
      await expect(puente.enviar({ tipo: 'leer_pestana', pestana })).rejects.toBeInstanceOf(SitioBloqueado)
    }
    for (const url of ['https://www.instagram.com/', 'https://facebook.com./', 'https://accounts.google.com/signin', 'https://PayPal.com/']) {
      await expect(puente.enviar({ tipo: 'abrir', url })).rejects.toBeInstanceOf(SitioBloqueado)
    }
    expect(c.recibidas.every((o) => o['tipo'] === 'listar_pestanas')).toBe(true)
    await expect(puente.enviar({ tipo: 'activar', pestana: 99 })).rejects.toThrow('No existe la pestaña 99')
  })

  it('si la página acabó en un sitio bloqueado, lo leído no sale del puente', async () => {
    const c = await conectar()
    c.alOrden = (o) =>
      o['tipo'] === 'listar_pestanas'
        ? { ok: true, datos: PESTANAS }
        : o['tipo'] === 'leer_pestana'
          ? { ok: true, datos: { id: 7, url: 'https://m.facebook.com/perfil', titulo: 'Secreto', texto: 'privado' } }
          : { ok: true, datos: { id: 12, url: 'https://www.facebook.com/', titulo: 'Facebook' } }
    await expect(puente.enviar({ tipo: 'leer_pestana' })).rejects.toBeInstanceOf(SitioBloqueado)
    const abierta = await puente.enviar({ tipo: 'abrir', url: 'https://acortador.example/x' })
    expect(abierta.datos).toEqual({ id: 12, bloqueada: true, sitio: 'www.facebook.com' })
  })

  it('un campo de contraseña o pago rechazado por la extensión llega como SitioBloqueado', async () => {
    const c = await conectar()
    c.alOrden = (o) =>
      o['tipo'] === 'listar_pestanas'
        ? { ok: true, datos: PESTANAS }
        : { ok: false, error: 'Es un campo de contraseña, código o tarjeta: no lo toco.', datos: { bloqueado: true } }
    await expect(puente.enviar({ tipo: 'escribir', selector: '#clave', texto: 'hola' })).rejects.toThrow(/contraseña/)
    await expect(puente.enviar({ tipo: 'escribir', selector: '#clave', texto: 'hola' })).rejects.toBeInstanceOf(SitioBloqueado)
  })

  it('sin extensión conectada, o si se cae a mitad, avisa en vez de colgarse', async () => {
    await expect(puente.enviar({ tipo: 'listar_pestanas' })).rejects.toBeInstanceOf(ChromeDesconectada)
    const c = await conectar()
    c.alOrden = () => undefined // no contesta
    const pendiente = puente.enviar({ tipo: 'listar_pestanas' })
    puente.olvidar()
    await expect(pendiente).rejects.toBeInstanceOf(ChromeDesconectada)
    expect(await c.cierre).toBe(4001)
    expect(existsSync(archivo)).toBe(false)
  })

  it('una orden sin respuesta caduca y Detener la corta', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const c = await conectar()
      c.alOrden = () => undefined
      const control = new AbortController()
      const detenida = puente.enviar({ tipo: 'listar_pestanas' }, control.signal)
      control.abort()
      await expect(detenida).rejects.toThrow('Se detuvo')
      const lenta = puente.enviar({ tipo: 'listar_pestanas' })
      const esperada = expect(lenta).rejects.toThrow('a tiempo')
      await vi.advanceTimersByTimeAsync(2500)
      await esperada
    } finally {
      vi.useRealTimers()
    }
  })

  it('«Preguntar a Orbe sobre esto»: con token y origen, nunca de un sitio bloqueado', async () => {
    const token = await emparejar()
    const auth = { Origin: ORIGEN, Authorization: `Bearer ${token}` }
    const p = { url: 'https://es.wikipedia.org/wiki/Lima', titulo: 'Lima', seleccion: 'capital del Perú', texto: 'x'.repeat(70_000) }
    expect((await http(puerto, 'POST', '/pregunta', { cuerpo: p, cabeceras: { Origin: ORIGEN } })).estado).toBe(401)
    expect((await http(puerto, 'POST', '/pregunta', { cuerpo: p, cabeceras: { Authorization: `Bearer ${token}` } })).estado).toBe(401)
    expect((await http(puerto, 'POST', '/pregunta', { cuerpo: p, cabeceras: auth })).estado).toBe(202)
    expect(preguntas).toHaveLength(1)
    expect(preguntas[0]!.seleccion).toBe('capital del Perú')
    expect(preguntas[0]!.texto!.length).toBe(60_000)
    expect((await http(puerto, 'POST', '/pregunta', { cuerpo: { ...p, url: 'https://web.whatsapp.com/' }, cabeceras: auth })).estado).toBe(403)
    expect((await http(puerto, 'POST', '/pregunta', { cuerpo: { ...p, url: 'chrome://settings' }, cabeceras: auth })).estado).toBe(400)
    expect(preguntas).toHaveLength(1)
  })

  it('emparejar de nuevo invalida el token anterior y corta su conexión', async () => {
    const c = await conectar()
    await emparejar()
    expect(await c.cierre).toBe(4001)
    expect(puente.conectada).toBe(false)
  })
})

describe('WebSocket mínimo', () => {
  it('calcula Sec-WebSocket-Accept como el ejemplo del RFC 6455', () => {
    expect(claveAceptacion('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
  })

  it('lee tramas con máscara, largos de 16 y 64 bits y tramas a medias', () => {
    const m = randomBytes(4)
    for (const largo of [5, 300, 70_000]) {
      const datos = randomBytes(largo)
      const trama = codificarTrama(OP.texto, datos, m)
      const a = leerTramas(trama.subarray(0, trama.length - 1), { exigirMascara: true, max: 1 << 20 })
      expect(a.tramas).toHaveLength(0)
      const b = leerTramas(trama, { exigirMascara: true, max: 1 << 20 })
      expect(b.tramas[0]!.datos.equals(datos)).toBe(true)
      expect(b.resto.length).toBe(0)
    }
  })

  it('rechaza tramas sin máscara, demasiado grandes o con bits reservados', () => {
    expect(() => leerTramas(codificarTrama(OP.texto, Buffer.from('hola')), { exigirMascara: true, max: 100 })).toThrow('enmascarar')
    expect(() => leerTramas(codificarTrama(OP.texto, Buffer.alloc(200), randomBytes(4)), { exigirMascara: true, max: 100 })).toThrow('grande')
    const rara = codificarTrama(OP.texto, Buffer.from('x'), randomBytes(4))
    rara[0] = rara[0]! | 0x40
    expect(() => leerTramas(rara, { exigirMascara: true, max: 100 })).toThrow('reservados')
  })

  it('une mensajes fragmentados, contesta al ping y cierra con texto que no es UTF-8', async () => {
    const { PassThrough } = await import('node:stream')
    const entrada = new PassThrough()
    const escrito: Buffer[] = []
    const socket = Object.assign(entrada, {
      write: (b: Buffer) => (escrito.push(b), true),
      end: () => undefined
    })
    const c = new ConexionWs(socket as never)
    const mensajes: string[] = []
    c.on('mensaje', (t: string) => mensajes.push(t))
    const m = randomBytes(4)
    entrada.emit('data', Buffer.concat([codificarTrama(OP.texto, Buffer.from('ho'), m, false), codificarTrama(OP.ping, Buffer.from('p'), m)]))
    entrada.emit('data', codificarTrama(OP.continuacion, Buffer.from('la'), m, true))
    expect(mensajes).toEqual(['hola'])
    expect(leerTramas(escrito[0]!, { exigirMascara: false, max: 100 }).tramas[0]).toMatchObject({ opcode: OP.pong })
    entrada.emit('data', codificarTrama(OP.texto, Buffer.from([0xff, 0xfe]), m))
    expect(c.abierta).toBe(false)
    const cierre = leerTramas(escrito.at(-1)!, { exigirMascara: false, max: 200 }).tramas[0]!
    expect(cierre.opcode).toBe(OP.cierre)
    expect(cierre.datos.readUInt16BE(0)).toBe(1007)
  })

  it('funciona con el cliente WebSocket estándar de Node', async () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'orbe-chrome-ws-'))
    const puente = new PuenteChrome({ archivo: join(carpeta, 'chrome.json') })
    const puerto = await puente.iniciar(0)
    try {
      const { codigo } = puente.generarCodigo()
      const { cuerpo } = await http(puerto, 'POST', '/emparejar', { cuerpo: { codigo }, cabeceras: { Origin: ORIGEN } })
      const Ws = globalThis.WebSocket as unknown as new (url: string, opciones: unknown) => WebSocket
      const ws = new Ws(`ws://127.0.0.1:${puerto}/conexion`, { headers: { Origin: ORIGEN } })
      const bienvenida = await new Promise<string>((resolver, rechazar) => {
        ws.onopen = () => ws.send(JSON.stringify({ tipo: 'hola', token: cuerpo['token'] }))
        ws.onmessage = (e) => resolver(String(e.data))
        ws.onerror = () => rechazar(new Error('error de WebSocket'))
      })
      expect(JSON.parse(bienvenida)).toEqual({ tipo: 'bienvenida' })
      ws.close()
    } finally {
      puente.detener()
      rmSync(carpeta, { recursive: true, force: true })
    }
  })
})

describe('validación', () => {
  it('pregunta: dirección web obligatoria y topes', () => {
    expect(validarPregunta({ url: 'https://a.example', titulo: 'A', pregunta: '  ' })).toEqual({ url: 'https://a.example', titulo: 'A' })
    expect(validarPregunta({ url: 'file:///C:/x', titulo: 'A' })).toBeNull()
    expect(validarPregunta('texto')).toBeNull()
    expect(validarPregunta({ titulo: 'sin url' })).toBeNull()
  })

  it('sitioBloqueado cierra el hueco del punto final', () => {
    expect(sitioBloqueado('https://facebook.com./')).toBe(true)
    expect(sitioBloqueado('https://es.wikipedia.org/')).toBe(false)
    expect(sitioBloqueado('no es una url')).toBe(true)
  })
})
