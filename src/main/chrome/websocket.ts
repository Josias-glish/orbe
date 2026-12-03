import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * Un servidor WebSocket mínimo (RFC 6455) sobre `node:http` `upgrade`, para no añadir dependencias: Node trae cliente
 * WebSocket pero no servidor. Solo lo que necesita el puente con la extensión: tramas de texto (también fragmentadas),
 * ping/pong y cierre. Nada de extensiones (sin `permessage-deflate`) ni subprotocolos.
 */

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
/** Tope de un mensaje: la página leída llega recortada por la extensión, esto es solo la red de seguridad. */
export const MAX_MENSAJE_WS = 4 * 1024 * 1024

export const OP = { continuacion: 0x0, texto: 0x1, binario: 0x2, cierre: 0x8, ping: 0x9, pong: 0xa } as const

export class ErrorWs extends Error {
  constructor(
    readonly codigo: number,
    mensaje: string
  ) {
    super(mensaje)
  }
}

/** `Sec-WebSocket-Accept`: SHA-1 de la clave del cliente más el GUID fijo, en base64 (RFC 6455 §4.2.2). */
export function claveAceptacion(clave: string): string {
  return createHash('sha1').update(clave + GUID).digest('base64')
}

/** Una trama completa. El servidor manda sin máscara; el cliente (y las pruebas) con máscara de 4 bytes. */
export function codificarTrama(opcode: number, datos: Buffer, mascara?: Buffer, fin = true): Buffer {
  const largo = datos.length
  const cabecera: number[] = [(fin ? 0x80 : 0) | opcode]
  const bitMascara = mascara ? 0x80 : 0
  if (largo < 126) cabecera.push(bitMascara | largo)
  else if (largo < 65536) cabecera.push(bitMascara | 126, largo >> 8, largo & 0xff)
  else {
    cabecera.push(bitMascara | 127)
    const b = Buffer.alloc(8)
    b.writeBigUInt64BE(BigInt(largo))
    cabecera.push(...b)
  }
  if (!mascara) return Buffer.concat([Buffer.from(cabecera), datos])
  const cuerpo = Buffer.alloc(largo)
  for (let i = 0; i < largo; i++) cuerpo[i] = datos[i]! ^ mascara[i % 4]!
  return Buffer.concat([Buffer.from(cabecera), mascara, cuerpo])
}

export interface Trama {
  fin: boolean
  opcode: number
  datos: Buffer
}

/**
 * Saca del búfer las tramas completas y devuelve lo que sobra (una trama a medias). Lanza `ErrorWs` con el código de
 * cierre si la trama no es válida: bits reservados, opcode desconocido, control fragmentado o largo, sin máscara.
 */
export function leerTramas(buf: Buffer, opciones: { exigirMascara: boolean; max: number }): { tramas: Trama[]; resto: Buffer } {
  const tramas: Trama[] = []
  let pos = 0
  while (buf.length - pos >= 2) {
    const b0 = buf[pos]!
    const b1 = buf[pos + 1]!
    if (b0 & 0x70) throw new ErrorWs(1002, 'Bits reservados activos.')
    const opcode = b0 & 0x0f
    const fin = (b0 & 0x80) !== 0
    if (![0x0, 0x1, 0x2, 0x8, 0x9, 0xa].includes(opcode)) throw new ErrorWs(1002, 'Opcode desconocido.')
    const control = opcode >= 0x8
    const enmascarada = (b1 & 0x80) !== 0
    if (opciones.exigirMascara && !enmascarada) throw new ErrorWs(1002, 'El cliente debe enmascarar sus tramas.')
    let largo = b1 & 0x7f
    let p = pos + 2
    if (control && (!fin || largo > 125)) throw new ErrorWs(1002, 'Trama de control no válida.')
    if (largo === 126) {
      if (buf.length < p + 2) break
      largo = buf.readUInt16BE(p)
      p += 2
    } else if (largo === 127) {
      if (buf.length < p + 8) break
      const grande = buf.readBigUInt64BE(p)
      if (grande > BigInt(opciones.max)) throw new ErrorWs(1009, 'Mensaje demasiado grande.')
      largo = Number(grande)
      p += 8
    }
    if (largo > opciones.max) throw new ErrorWs(1009, 'Mensaje demasiado grande.')
    const tamMascara = enmascarada ? 4 : 0
    if (buf.length < p + tamMascara + largo) break
    const mascara = enmascarada ? buf.subarray(p, p + 4) : null
    p += tamMascara
    const datos = Buffer.from(buf.subarray(p, p + largo))
    if (mascara) for (let i = 0; i < datos.length; i++) datos[i] = datos[i]! ^ mascara[i % 4]!
    tramas.push({ fin, opcode, datos })
    pos = p + largo
  }
  return { tramas, resto: buf.subarray(pos) }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * Una conexión aceptada. Eventos: `mensaje` (texto completo, ya unido si venía fragmentado) y `cierre` (una sola vez).
 * Los mensajes binarios no se usan en el puente: cierran la conexión con 1003.
 */
export class ConexionWs extends EventEmitter {
  private bufer: Buffer = Buffer.alloc(0)
  private fragmentos: Buffer[] = []
  private tamFragmentos = 0
  private cerrada = false

  constructor(
    private readonly socket: Duplex,
    private readonly opciones: { exigirMascara: boolean; max: number } = { exigirMascara: true, max: MAX_MENSAJE_WS }
  ) {
    super()
    socket.on('data', (trozo: Buffer) => this.recibir(trozo))
    socket.on('close', () => this.terminar())
    socket.on('error', () => this.terminar())
  }

  get abierta(): boolean {
    return !this.cerrada
  }

  enviar(texto: string): void {
    if (this.cerrada) return
    this.socket.write(codificarTrama(OP.texto, Buffer.from(texto, 'utf8')))
  }

  cerrar(codigo = 1000, motivo = ''): void {
    if (this.cerrada) return
    const datos = Buffer.alloc(2 + Buffer.byteLength(motivo))
    datos.writeUInt16BE(codigo, 0)
    datos.write(motivo, 2, 'utf8')
    try {
      this.socket.write(codificarTrama(OP.cierre, datos.subarray(0, Math.min(datos.length, 125))))
      this.socket.end()
    } catch {
      // el socket ya no está
    }
    this.terminar()
  }

  private terminar(): void {
    if (this.cerrada) return
    this.cerrada = true
    this.socket.destroy()
    this.emit('cierre')
  }

  private recibir(trozo: Buffer): void {
    if (this.cerrada) return
    this.bufer = this.bufer.length ? Buffer.concat([this.bufer, trozo]) : trozo
    // Una cabecera a medias no puede crecer sin fin: el tope cuenta lo pendiente, no solo cada trama.
    if (this.bufer.length > this.opciones.max + 16) return this.cerrar(1009, 'Mensaje demasiado grande.')
    let tramas: Trama[]
    try {
      const r = leerTramas(this.bufer, this.opciones)
      tramas = r.tramas
      this.bufer = Buffer.from(r.resto)
    } catch (e) {
      return this.cerrar(e instanceof ErrorWs ? e.codigo : 1002, 'Trama no válida.')
    }
    for (const t of tramas) {
      if (this.cerrada) return
      this.tratar(t)
    }
  }

  private tratar(t: Trama): void {
    switch (t.opcode) {
      case OP.ping:
        this.socket.write(codificarTrama(OP.pong, t.datos))
        return
      case OP.pong:
        return
      case OP.cierre:
        return this.cerrar(t.datos.length >= 2 ? t.datos.readUInt16BE(0) : 1000)
      case OP.binario:
        return this.cerrar(1003, 'Solo texto.')
      case OP.texto:
        if (this.fragmentos.length) return this.cerrar(1002, 'Mensaje nuevo sin acabar el anterior.')
        if (t.fin) return this.entregar(t.datos)
        this.fragmentos = [t.datos]
        this.tamFragmentos = t.datos.length
        return
      case OP.continuacion:
        if (!this.fragmentos.length) return this.cerrar(1002, 'Continuación sin mensaje.')
        this.tamFragmentos += t.datos.length
        if (this.tamFragmentos > this.opciones.max) return this.cerrar(1009, 'Mensaje demasiado grande.')
        this.fragmentos.push(t.datos)
        if (t.fin) {
          const todo = Buffer.concat(this.fragmentos)
          this.fragmentos = []
          this.tamFragmentos = 0
          this.entregar(todo)
        }
        return
    }
  }

  private entregar(datos: Buffer): void {
    let texto: string
    try {
      texto = utf8.decode(datos)
    } catch {
      return this.cerrar(1007, 'Texto no válido.')
    }
    this.emit('mensaje', texto)
  }
}

/**
 * Completa el apretón de manos de una petición `upgrade`. Si no es un WebSocket válido (versión 13, clave de 16 bytes),
 * responde 400 y devuelve null. Quien llama ya comprobó el origen, el host y la ruta.
 */
export function aceptarWebSocket(req: IncomingMessage, socket: Duplex, cabeza: Buffer): ConexionWs | null {
  const clave = String(req.headers['sec-websocket-key'] ?? '')
  const valida =
    req.method === 'GET' &&
    String(req.headers['upgrade'] ?? '').toLowerCase() === 'websocket' &&
    String(req.headers['sec-websocket-version'] ?? '') === '13' &&
    /^[A-Za-z0-9+/]{22}==$/.test(clave)
  if (!valida) {
    rechazarUpgrade(socket, 400, 'Bad Request')
    return null
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${claveAceptacion(clave)}\r\n\r\n`
  )
  const conexion = new ConexionWs(socket)
  if (cabeza.length) socket.unshift(cabeza)
  return conexion
}

export function rechazarUpgrade(socket: Duplex, codigo: number, texto: string): void {
  try {
    socket.end(`HTTP/1.1 ${codigo} ${texto}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    // nada que cerrar
  }
  socket.destroy()
}
