import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { CANALES, type EstadoTareas, type RespuestaPermiso, type TareaVista } from '../../shared/tipos'
import type { ServicioTareas } from './servicio'

/**
 * v2:memoria — la tarea en segundo plano se cuela en el estado de Tareas solo mientras espera un permiso: así sale en
 * la misma tarjeta del chat (`panel.permisoDeTarea`) y en Tareas, y su respuesta vuelve a ella.
 */
export interface TareaAparte {
  tareaConPermiso(): TareaVista | null
  esSuya(tareaId: string): boolean
  responder(confirmacionId: string, permitir: RespuestaPermiso): void
  detener(): void
}

/** Conecta las tareas de fondo con la interfaz. Solo la ventana de Orbe puede tocarlas. */
export function registrarTareas(ventana: BrowserWindow, servicio: ServicioTareas, aparte?: TareaAparte): void {
  const propia = (e: IpcMainInvokeEvent): void => {
    if (e.sender !== ventana.webContents) throw new Error('Remitente no autorizado')
  }
  const id = (v: unknown): string => (typeof v === 'string' && v.length <= 64 ? v : '')
  const estado = (): EstadoTareas => {
    const e = servicio.estado()
    const extra = aparte?.tareaConPermiso()
    return extra ? { ...e, tareas: [...e.tareas, extra] } : e
  }
  ipcMain.handle(CANALES.tareasEstado, (e): EstadoTareas => (propia(e), estado()))
  ipcMain.handle(CANALES.tareasGuardar, (e, tarea: unknown) => {
    propia(e)
    const r = servicio.guardar(tarea as never)
    if ('error' in r) throw new Error(r.error)
    return r
  })
  ipcMain.handle(CANALES.tareasBorrar, (e, v: unknown) => {
    propia(e)
    if (aparte?.esSuya(id(v))) return (aparte.detener(), estado())
    return servicio.borrar(id(v))
  })
  ipcMain.handle(CANALES.tareasEjecutar, (e, v: unknown) => (propia(e), servicio.ejecutarYa(id(v))))
  ipcMain.handle(CANALES.tareasCancelar, (e, v: unknown) => {
    propia(e)
    if (aparte?.esSuya(id(v))) return (aparte.detener(), estado())
    return servicio.cancelar(id(v))
  })
  ipcMain.handle(CANALES.tareasResponder, (e, v: unknown, c: unknown, permitir: unknown) => {
    propia(e)
    const respuesta: RespuestaPermiso = permitir === 'tarea' ? 'tarea' : permitir === true
    if (aparte?.esSuya(id(v))) return (aparte.responder(id(c), respuesta), estado())
    return servicio.responder(id(v), id(c), respuesta)
  })
}
