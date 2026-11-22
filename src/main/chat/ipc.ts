import { BrowserWindow, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import {
  CANALES,
  type ConversacionArchivada,
  type MensajeGuardado,
  type EventoChat,
  type EventoPantalla,
  type InfoChat,
  type LecturaPantalla,
  type ResultadoEnvio
} from '../../shared/tipos'
import type { CapturaMemoria } from '../memoria/servicio'
import type { Consumido } from '../pantalla/pendiente'
import { esEnlaceSeguro } from './enlaces'
import type { ProveedorChat } from './proveedor'
import { CANAL_MODO_TURNO, type AvisoModo } from '../../shared/modos'
import { ServicioChat, type ContadorUso, type OpcionesCerebro } from './servicio'

/** Acceso al contexto de pantalla que el usuario ha pedido leer y que espera al próximo mensaje. */
export interface ReservaContexto {
  consumir(): Consumido | null
  restaurar(consumido: Consumido): LecturaPantalla
  emitir(evento: EventoPantalla): void
}

/** Lo que el chat necesita de la memoria: órdenes de «recuerda que…», la conversación anterior y el registro de turnos. */
export interface MemoriaChat {
  capturar(texto: string): CapturaMemoria | null
  tomarHistorialPrevio(): string | null
  confirmarHistorialUsado(): void
  turnoCompletado(usuario: string, asistente: string): void
  nuevaConversacion(): void
  historial?(): ConversacionArchivada[]
  abrirHistorial?(id: string): MensajeGuardado[] | null
}

interface TurnoRegistrado {
  id: string
  usuario: string
  respuesta: string
  /** El mensaje llevó la conversación anterior: se da por usada cuando el turno termina. */
  conHistorial: boolean
  /** Hubo una acción del agente desde el último texto: el próximo tramo empieza en párrafo nuevo. */
  separar?: boolean
}

/** Conecta el chat con la interfaz. Devuelve el servicio para poder cerrarlo al salir. */
export function registrarChat(
  ventana: BrowserWindow,
  proveedor: ProveedorChat,
  info: InfoChat,
  reserva?: ReservaContexto,
  memoriaChat?: MemoriaChat,
  contador?: ContadorUso,
  /** «🔒 Privado»: esa conversación no pasa por la memoria (ni se guarda ni viaja luego como «conversación anterior»). */
  privado: () => boolean = () => false,
  /** El router de modos (B4); la etiqueta del modo se manda a esta ventana y el modo privado no pasa por él. */
  cerebro?: Omit<OpcionesCerebro, 'alModo' | 'privado'>
): ServicioChat {
  const memoria = {
    get actual(): MemoriaChat | undefined {
      return privado() ? undefined : memoriaChat
    }
  }
  const propia = (e: IpcMainEvent | IpcMainInvokeEvent): boolean => e.sender === ventana.webContents
  /** Turno en curso que lleva contexto de pantalla: si falla, ese contexto vuelve a la reserva. */
  let turnoConContexto: { id: string; consumido: Consumido } | null = null
  /** Turno en curso cuya respuesta se va guardando para poder seguir la conversación tras reiniciar Orbe. */
  let turnoRegistrado: TurnoRegistrado | null = null

  const servicio = new ServicioChat(proveedor, (evento: EventoChat) => {
    if (turnoConContexto && evento.id === turnoConContexto.id) {
      if (evento.tipo === 'error') {
        // El envío falló: el contexto vuelve para poder reintentar sin tener que leer la pantalla otra vez.
        const lectura = reserva?.restaurar(turnoConContexto.consumido)
        turnoConContexto = null
        if (lectura) reserva?.emitir({ tipo: 'pendiente', lectura, origen: 'restaurado' })
      } else if (evento.tipo === 'fin') {
        turnoConContexto = null
      }
    }
    if (turnoRegistrado && evento.id === turnoRegistrado.id) {
      if (evento.tipo === 'texto') {
        // Si hubo acciones entre dos tramos de texto, en la memoria se separan como párrafos.
        if (turnoRegistrado.separar && turnoRegistrado.respuesta) turnoRegistrado.respuesta += '\n\n'
        turnoRegistrado.separar = false
        turnoRegistrado.respuesta += evento.delta
      } else if (evento.tipo === 'accion') {
        turnoRegistrado.separar = true
      } else if (evento.tipo === 'fin') {
        memoria.actual?.turnoCompletado(turnoRegistrado.usuario, turnoRegistrado.respuesta)
        if (turnoRegistrado.conHistorial) memoria.actual?.confirmarHistorialUsado()
        turnoRegistrado = null
      } else if (evento.tipo === 'error') {
        turnoRegistrado = null
      }
    }
    if (!ventana.isDestroyed()) ventana.webContents.send(CANALES.chatEvento, evento)
  }, contador, cerebro && {
    ...cerebro,
    privado,
    alModo: (aviso: AvisoModo) => {
      if (!ventana.isDestroyed()) ventana.webContents.send(CANAL_MODO_TURNO, aviso)
    }
  })

  ipcMain.handle(CANALES.chatInfo, (e) => (propia(e) ? info : null))

  ipcMain.handle(CANALES.chatEnviar, (e, peticion: unknown): ResultadoEnvio => {
    if (!propia(e)) throw new Error('Remitente no autorizado')

    // Primero se comprueba que el envío es posible: así no se gasta contexto, memoria ni conversación anterior en vano.
    const comprobada = servicio.comprobar(peticion)
    if (!comprobada.ok) return comprobada
    const { id, texto } = comprobada.peticion

    // El contexto solo se adjunta si el usuario lo pidió (leyó la pantalla) y lo deja en la reserva.
    const quiereContexto =
      typeof peticion === 'object' && peticion !== null && (peticion as { conContexto?: unknown }).conContexto === true
    const consumido = quiereContexto ? (reserva?.consumir() ?? null) : null

    // «Recuerda que…»: lo guarda la aplicación (no el modelo) y se lo cuenta al modelo con una nota.
    const captura = memoria.actual?.capturar(texto) ?? null
    const historialPrevio = memoria.actual?.tomarHistorialPrevio() ?? undefined

    const resultado = servicio.iniciar(peticion, consumido?.contexto, { historialPrevio, notaApp: captura?.nota })
    if (!resultado.ok) {
      if (consumido) reserva?.restaurar(consumido)
      return resultado
    }
    turnoRegistrado = { id, usuario: texto, respuesta: '', conHistorial: historialPrevio !== undefined }
    if (consumido) {
      turnoConContexto = { id, consumido }
      reserva?.emitir({ tipo: 'vacio', motivo: 'enviado' })
    }
    return { ok: true, adjuntos: consumido?.lectura.partes ?? [], ...(captura ? { memoria: captura.aviso } : {}) }
  })

  ipcMain.on(CANALES.chatCancelar, (e, id: unknown) => {
    if (propia(e) && typeof id === 'string') servicio.cancelar(id)
  })
  ipcMain.on(CANALES.chatConfirmar, (e, id: unknown, confirmacionId: unknown, permitir: unknown) => {
    if (!propia(e)) return
    if (typeof id !== 'string' || typeof confirmacionId !== 'string' || (typeof permitir !== 'boolean' && permitir !== 'tarea')) return
    servicio.responderConfirmacion(id, confirmacionId, permitir)
  })
  ipcMain.handle(CANALES.chatNueva, (e) => {
    if (!propia(e)) return
    servicio.nueva()
    memoria.actual?.nuevaConversacion()
    turnoRegistrado = null
  })
  ipcMain.handle(CANALES.historialListar, (e) => (propia(e) ? (memoria.actual?.historial?.() ?? []) : []))
  ipcMain.handle(CANALES.historialAbrir, (e, id: unknown) => {
    if (!propia(e) || typeof id !== 'string' || !memoria.actual) return null
    const mensajes = memoria.actual.abrirHistorial?.(id) ?? null
    if (mensajes) {
      servicio.nueva()
      turnoRegistrado = null
    }
    return mensajes
  })
  ipcMain.on(CANALES.chatPrecalentar, (e) => {
    if (propia(e)) servicio.precalentar()
  })
  ipcMain.on(CANALES.abrirEnlace, (e, url: unknown) => {
    if (propia(e) && esEnlaceSeguro(url)) void shell.openExternal(url)
  })

  return servicio
}
