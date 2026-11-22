import { BrowserWindow, app, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { CANALES_SEGUNDO_PLANO, TITULO_VENTANA_SEGUNDO_PLANO } from '../../shared/segundo-plano'
import { CANALES, type VistaSegundoPlano } from '../../shared/tipos'
import type { ServicioSegundoPlano } from './servicio'

/**
 * La ventana propia del segundo plano: una ventana normal (con marco y en la barra de tareas) que enseña el encargo,
 * el estado, las acciones, el resultado y el botón Detener. Se abre sin robar el foco y cerrarla solo la esconde: la
 * tarea sigue, y se vuelve a abrir desde el chat o con `segundo-plano:ventana`.
 */
export class VentanaSegundoPlano {
  private ventana: BrowserWindow | null = null
  private saliendo = false

  constructor(
    private readonly urlRenderer: string | null,
    private readonly rutaHtml: string
  ) {
    app.once('before-quit', () => {
      this.saliendo = true
    })
  }

  get contenido(): WebContents | null {
    return this.ventana && !this.ventana.isDestroyed() ? this.ventana.webContents : null
  }

  /** La enseña; con `foco` (la pidió el usuario) se pone delante, si no aparece sin quitarle el foco a lo que usa. */
  abrir(foco = false): void {
    const v = this.ventana && !this.ventana.isDestroyed() ? this.ventana : this.crear()
    if (v.webContents.isLoading()) {
      v.once('ready-to-show', () => (foco ? v.show() : v.showInactive()))
      return
    }
    if (foco) {
      v.show()
      v.focus()
    } else if (!v.isVisible()) v.showInactive()
  }

  ocultar(): void {
    if (this.ventana && !this.ventana.isDestroyed()) this.ventana.hide()
  }

  private crear(): BrowserWindow {
    const v = new BrowserWindow({
      width: 460,
      height: 580,
      minWidth: 360,
      minHeight: 360,
      title: TITULO_VENTANA_SEGUNDO_PLANO,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#14161b',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    // El título lo busca QA: la página no lo cambia.
    v.on('page-title-updated', (e) => e.preventDefault())
    v.on('close', (e) => {
      if (this.saliendo) return
      e.preventDefault()
      v.hide()
    })
    v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    if (this.urlRenderer) void v.loadURL(`${this.urlRenderer}/segundo-plano/index.html`)
    else void v.loadFile(this.rutaHtml)
    this.ventana = v
    return v
  }
}

/**
 * Conecta el segundo plano con la ventana principal y con la suya (las dos pueden pedir el estado, lanzar, detener y
 * responder permisos; nadie más). Devuelve `emitir`, que manda cada cambio a las dos.
 */
export function registrarSegundoPlano(
  principal: () => WebContents | null,
  ventana: VentanaSegundoPlano,
  servicio: () => ServicioSegundoPlano
): { emitir: (t: VistaSegundoPlano) => void } {
  const exigir = (e: IpcMainInvokeEvent): void => {
    if (e.sender !== principal() && e.sender !== ventana.contenido) throw new Error('Remitente no autorizado')
  }
  ipcMain.handle(CANALES_SEGUNDO_PLANO.estado, (e) => (exigir(e), servicio().estado()))
  ipcMain.handle(CANALES_SEGUNDO_PLANO.iniciar, (e, encargo: unknown, titulo: unknown) => {
    exigir(e)
    if (typeof encargo !== 'string' || encargo.length > 20_000) return { ok: false, motivo: 'Petición no válida.' }
    return servicio().iniciar(encargo, typeof titulo === 'string' ? titulo.slice(0, 200) : undefined)
  })
  ipcMain.handle(CANALES_SEGUNDO_PLANO.detener, (e) => {
    exigir(e)
    servicio().detener()
  })
  ipcMain.handle(CANALES_SEGUNDO_PLANO.ventana, (e, mostrar: unknown) => {
    exigir(e)
    if (mostrar === false) ventana.ocultar()
    else ventana.abrir(true)
  })
  ipcMain.handle(CANALES.segundoPlanoResponder, (e, confirmacionId: unknown, permitir: unknown) => {
    exigir(e)
    if (typeof confirmacionId !== 'string' || confirmacionId.length > 64) return
    servicio().responder(confirmacionId, permitir === 'tarea' ? 'tarea' : permitir === true)
  })
  return {
    emitir: (t) => {
      for (const wc of [principal(), ventana.contenido]) if (wc && !wc.isDestroyed()) wc.send(CANALES_SEGUNDO_PLANO.evento, t)
    }
  }
}
