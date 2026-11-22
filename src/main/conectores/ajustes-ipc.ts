import { ipcMain, shell, type BrowserWindow } from 'electron'
import { CANALES } from '../../shared/tipos'
import type { ResultadoGuia, VistaConectores } from '../../shared/cofre'
import { guardarAjustes, leerAjustes } from '../ajustes'
import type { Cofre } from '../cofre/cofre'
import { fijarFuenteCatalogo } from './catalogo'
import { ControladorConectores } from './vista'

/** El interruptor «Modo desarrollador» (`ajustes.json` `desarrollador`, apagado por defecto). */
export function modoDesarrollador(): boolean {
  return leerAjustes().desarrollador === true
}

/**
 * Abre los canales de Ajustes → Conectores (vista sin valores, interruptor y guía) solo para la ventana de Orbe, y
 * da al catálogo lo que necesita para el inventario.
 */
export function registrarAjustesConectores(ventana: BrowserWindow, cofre: Cofre): ControladorConectores {
  const control = new ControladorConectores({
    cofre,
    desarrollador: modoDesarrollador,
    fijarDesarrollador: (activo) => guardarAjustes({ desarrollador: activo }),
    abrir: (url) => shell.openExternal(url)
  })
  fijarFuenteCatalogo({
    guardado: (clave) => cofre.estado()[clave] === true,
    desarrollador: modoDesarrollador
  })
  const propia = (e: { sender: Electron.WebContents }): boolean => e.sender === ventana.webContents
  ipcMain.handle(CANALES.conectoresVista, (e): VistaConectores => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    return control.vista()
  })
  ipcMain.handle(CANALES.conectoresDesarrollador, (e, activo: unknown): VistaConectores => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    return control.fijarDesarrollador(activo)
  })
  ipcMain.handle(CANALES.conectoresGuia, (e, id: unknown): Promise<ResultadoGuia> => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    return control.guia(id)
  })
  return control
}
