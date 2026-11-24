import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { lineaRegistroRouter, type AvisoModo } from '../../shared/modos'
import type { ErrorOrbe, EstadoAccion, EventoChat, PeticionChat, RespuestaPermiso, UsoTokens } from '../../shared/tipos'
import type { PeticionConfirmacion } from '../agente/tipos'
import { bloqueModo, DESCRIPCIONES_MODOS } from '../router/modos'
import type { Router } from '../router/router'
import type { TurnoEntrada } from './contenido'
import { aErrorOrbe, crearError } from './errores'
import type { ProveedorChat } from './proveedor'

export const MAX_TEXTO = 20_000

/** Quien lleva la cuenta del consumo (tokens y dólares de cada llamada, y el límite del plan del CLI). */
export interface ContadorUso {
  uso(uso: UsoTokens): void
  limite?(limite: { estado: string; tipo: string | null; reinicio: number | null }): void
}

export type ResultadoInicio = { ok: true } | { ok: false; error: ErrorOrbe }

/** Lo que la aplicación añade al mensaje del usuario además de su texto y del contexto de pantalla. */
export type ExtraTurno = Pick<TurnoEntrada, 'historialPrevio' | 'notaApp'>

/** El router de modos (B4) y lo que hace falta para aplicar su decisión. Sin él, el chat sigue como antes. */
export interface OpcionesCerebro {
  router: Router
  /** La interfaz pinta la etiqueta del modo (`CANAL_MODO_TURNO`). */
  alModo?: (aviso: AvisoModo) => void
  /** `<userData>/router.log`: una `lineaRegistroRouter` por decisión. */
  archivoRegistro?: string
  /** «🔒 Privado» no pasa por el router: nada sale a Haiku. */
  privado?: () => boolean
  /** Parte Memoria y segundo plano (`ServicioSegundoPlano.iniciar`). */
  iniciarSegundoPlano?: (encargo: string, titulo?: string) => Promise<unknown>
}

/** Orquesta los turnos del chat: valida la petición, lanza el turno y traduce todo a eventos. */
export class ServicioChat {
  private turnoActivo: string | null = null
  /** El usuario pulsó Detener mientras el router aún decidía (el proveedor todavía no tenía turno que cortar). */
  private cancelado: string | null = null
  /** Confirmaciones que el agente espera del usuario en el turno activo. */
  private readonly confirmaciones = new Map<string, (permitir: RespuestaPermiso) => void>()

  constructor(
    private readonly proveedor: ProveedorChat,
    private readonly emitirBase: (evento: EventoChat) => void,
    private readonly contador?: ContadorUso,
    private readonly cerebro?: OpcionesCerebro
  ) {}

  /** Emite a la interfaz y deja en la consola cómo avanza y termina cada turno (sin contenido: solo herramienta, estado y motivo). */
  private readonly emitir = (evento: EventoChat): void => {
    const linea = lineaDiagnostico(evento)
    if (linea) console.info(`[turno] ${new Date().toISOString()} ${linea}`)
    this.emitirBase(evento)
  }

  /** ¿Se puede empezar un turno con esta petición? No lo empieza: sirve para decidir antes de gastar contexto o memoria. */
  comprobar(peticion: unknown): { ok: true; peticion: PeticionChat } | { ok: false; error: ErrorOrbe } {
    const valida = validarPeticion(peticion)
    if (!valida) {
      return { ok: false, error: crearError('solicitud_invalida', { mensaje: 'El mensaje no es válido.' }) }
    }
    if (this.turnoActivo) {
      return {
        ok: false,
        error: crearError('solicitud_invalida', { mensaje: 'Todavía estoy respondiendo al mensaje anterior.' })
      }
    }
    return { ok: true, peticion: valida }
  }

  /** Valida y arranca el turno; el contenido de la respuesta llega después por eventos. */
  iniciar(peticion: unknown, contexto?: TurnoEntrada['contexto'], extra: ExtraTurno = {}): ResultadoInicio {
    const comprobada = this.comprobar(peticion)
    if (!comprobada.ok) return comprobada

    const { id, texto } = comprobada.peticion
    this.turnoActivo = id
    this.emitir({ tipo: 'inicio', id })
    void this.ejecutar(id, { texto, contexto, ...extra })
    return { ok: true }
  }

  /**
   * Decide el modo del turno y lo aplica: registro, etiqueta, respuesta directa de Haiku, segundo plano o el bloque del
   * modo delante del turno. Devuelve el turno para el proveedor, o null si ya está respondido.
   */
  private async enrutar(id: string, turno: TurnoEntrada): Promise<TurnoEntrada | null> {
    const c = this.cerebro
    if (!c) return turno
    const d = await c.router(turno.texto)
    const linea = lineaRegistroRouter(d)
    console.info(linea)
    if (c.archivoRegistro) {
      try {
        appendFileSync(c.archivoRegistro, `${new Date().toISOString()} ${linea}\n`, 'utf8')
      } catch {
        // El registro no debe tumbar el turno.
      }
    }
    c.alModo?.({ modo: d.modo, nombre: DESCRIPCIONES_MODOS[d.modo].nombre, ...(d.skill ? { skill: d.skill } : {}) })
    if (this.cancelado === id) return null
    if (!d.delegar && d.respuesta) {
      this.emitir({ tipo: 'texto', id, delta: d.respuesta })
      return null
    }
    if (d.segundoPlano && c.iniciarSegundoPlano) {
      try {
        await c.iniciarSegundoPlano(turno.texto, turno.texto.slice(0, 60))
        this.emitir({ tipo: 'texto', id, delta: 'Hecho: lo llevo en segundo plano, en su propia ventana. Te aviso cuando termine.' })
        return null
      } catch (e) {
        // Una sola tarea a la vez: si no se puede, se hace aquí mismo.
        this.emitir({ tipo: 'aviso', id, texto: `No pude pasarlo a segundo plano (${e instanceof Error ? e.message : 'error'}); lo hago aquí.` })
      }
    }
    return { ...turno, modo: bloqueModo(d) }
  }

  private async ejecutar(id: string, entrada: TurnoEntrada): Promise<void> {
    const estados = new Map<string, EstadoAccion>()
    try {
      // Sin router (o en privado) no hay `await`: el turno sale en el mismo tick, como antes.
      const turno = this.cerebro && !this.cerebro.privado?.() ? await this.enrutar(id, entrada) : entrada
      if (!turno) {
        this.emitir({ tipo: 'fin', id, motivo: this.cancelado === id ? 'cancelado' : 'completo' })
        return
      }
      const resultado = await this.proveedor.enviar(turno, {
        alTexto: (delta) => this.emitir({ tipo: 'texto', id, delta }),
        alReintento: (intento, maximo) => this.emitir({ tipo: 'reintento', id, intento, maximo }),
        alAviso: (texto) => this.emitir({ tipo: 'aviso', id, texto }),
        alAccion: (accion) => {
          estados.set(accion.accionId, accion.estado)
          this.emitir({ tipo: 'accion', id, accion })
        },
        alFuentes: (fuentes) => this.emitir({ tipo: 'fuentes', id, fuentes }),
        confirmar: (peticion) => this.pedirConfirmacion(id, peticion),
        alUso: (uso) => this.contador?.uso(uso),
        alLimite: (limite) => this.contador?.limite?.(limite)
      })
      const resumen = resumenAcciones(estados.values())
      if (resumen) this.emitir({ tipo: 'aviso', id, texto: resumen })
      this.emitir({ tipo: 'fin', id, motivo: resultado.motivo })
    } catch (e) {
      this.emitir({ tipo: 'error', id, error: aErrorOrbe(e) })
    } finally {
      this.cerrarConfirmaciones()
      if (this.turnoActivo === id) this.turnoActivo = null
      if (this.cancelado === id) this.cancelado = null
    }
  }

  /** Le enseña la tarjeta al usuario y espera su respuesta; si el turno termina o se detiene, cuenta como «no». */
  private pedirConfirmacion(id: string, peticion: PeticionConfirmacion): Promise<RespuestaPermiso> {
    if (this.turnoActivo !== id) return Promise.resolve(false)
    const confirmacionId = randomUUID()
    return new Promise<RespuestaPermiso>((resolver) => {
      this.confirmaciones.set(confirmacionId, resolver)
      this.emitir({ tipo: 'confirmar', id, confirmacion: { ...peticion, confirmacionId } })
    })
  }

  /** La respuesta del usuario a una tarjeta; se ignora si no corresponde al turno activo o ya se contestó. */
  responderConfirmacion(id: string, confirmacionId: string, permitir: RespuestaPermiso): void {
    if (this.turnoActivo !== id) return
    const resolver = this.confirmaciones.get(confirmacionId)
    if (!resolver) return
    this.confirmaciones.delete(confirmacionId)
    resolver(permitir)
  }

  private cerrarConfirmaciones(): void {
    const pendientes = [...this.confirmaciones.values()]
    this.confirmaciones.clear()
    for (const resolver of pendientes) resolver(false)
  }

  cancelar(id: string): void {
    if (this.turnoActivo !== id) return
    this.cancelado = id
    this.cerrarConfirmaciones()
    this.proveedor.cancelar()
  }

  /** Detiene el turno en curso sea cual sea (lo usa el menú de la bandeja). */
  cancelarActivo(): void {
    if (this.turnoActivo) this.cancelar(this.turnoActivo)
  }

  get hayTurno(): boolean {
    return this.turnoActivo !== null
  }

  /** Nueva conversación: corta lo que haya en curso y olvida el contexto. */
  nueva(): void {
    this.cerrarConfirmaciones()
    this.proveedor.reiniciar()
  }

  precalentar(): void {
    this.proveedor.precalentar?.()
  }

  cerrar(): void {
    this.cerrarConfirmaciones()
    this.proveedor.cerrar()
  }
}

const NOMBRES: Partial<Record<EstadoAccion, [string, string]>> = {
  ok: ['hecha', 'hechas'],
  denegada: ['no permitida', 'no permitidas'],
  error: ['con error', 'con error'],
  cancelada: ['detenida', 'detenidas']
}

/** El resumen final de una tarea con varias acciones (N9): «Resumen: 4 acciones · 3 hechas · 1 no permitida». */
export function resumenAcciones(estados: Iterable<EstadoAccion>): string | null {
  const cuenta = new Map<EstadoAccion, number>()
  let total = 0
  for (const e of estados) {
    cuenta.set(e, (cuenta.get(e) ?? 0) + 1)
    total++
  }
  if (total < 2) return null
  const partes = [...cuenta].flatMap(([e, n]) => (NOMBRES[e] ? [`${n} ${NOMBRES[e]![n === 1 ? 0 : 1]}`] : []))
  return `Resumen: ${total} acciones · ${partes.join(' · ')}`
}

function validarPeticion(peticion: unknown): PeticionChat | null {
  if (typeof peticion !== 'object' || peticion === null) return null
  const { id, texto } = peticion as Record<string, unknown>
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null
  if (typeof texto !== 'string') return null
  const limpio = texto.trim()
  if (limpio.length === 0 || limpio.length > MAX_TEXTO) return null
  return { id, texto: limpio }
}

/** Una línea por evento relevante para diagnosticar turnos que se paran; null para el texto y lo demás. */
export function lineaDiagnostico(e: EventoChat): string | null {
  switch (e.tipo) {
    case 'accion':
      return `accion ${e.accion.herramienta} ${e.accion.estado}`
    case 'confirmar':
      return `espera tu respuesta: «${e.confirmacion.titulo}»`
    case 'reintento':
      return `reintento ${e.intento}/${e.maximo}`
    case 'fin':
      return `fin ${e.motivo}`
    case 'error':
      return `error ${e.error.codigo}: ${e.error.mensaje}`
    default:
      return null
  }
}
