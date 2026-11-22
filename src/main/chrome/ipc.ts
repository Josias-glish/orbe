import { ipcMain, shell, type BrowserWindow } from 'electron'
import { CANALES_CHROME, type CodigoChromeVista, type EstadoChromeVista } from '../../shared/tipos'
import { ID_EXTENSION_ORBE, type PuenteChrome } from './puente'

/**
 * Ajustes → Conectores → Chrome: estado, código de emparejamiento, olvidar y abrir la carpeta de la extensión.
 * Solo la ventana de Orbe puede pedirlo, y el token nunca sale del proceso principal.
 */
export function registrarChrome(ventana: BrowserWindow, puente: PuenteChrome, carpeta: string): void {
  const vista = (): EstadoChromeVista => ({ ...puente.estado, carpeta, idExtension: ID_EXTENSION_ORBE })
  const propia = (remitente: Electron.WebContents): void => {
    if (remitente !== ventana.webContents) throw new Error('Remitente no autorizado')
  }
  ipcMain.handle(CANALES_CHROME.estado, (e): EstadoChromeVista => {
    propia(e.sender)
    return vista()
  })
  ipcMain.handle(CANALES_CHROME.emparejar, (e): CodigoChromeVista => {
    propia(e.sender)
    return puente.generarCodigo()
  })
  ipcMain.handle(CANALES_CHROME.olvidar, (e): EstadoChromeVista => {
    propia(e.sender)
    puente.olvidar()
    return vista()
  })
  ipcMain.on(CANALES_CHROME.carpeta, (e) => {
    if (e.sender !== ventana.webContents) return
    void shell.openPath(carpeta)
  })
}
