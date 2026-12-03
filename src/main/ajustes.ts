import { app } from 'electron'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { NivelEsfuerzo } from '../shared/tipos'

export interface Ajustes {
  /** Esquina superior izquierda de la ventana colapsada, en píxeles de pantalla. */
  posicion?: { x: number; y: number }
  /** Tamaño del panel de chat que eligió el usuario. */
  panel?: { ancho: number; alto: number }
  /** El nivel del marcador de potencia que dejó el usuario (si no, vale ORBE_ESFUERZO). */
  esfuerzo?: NivelEsfuerzo
  /** El interruptor «Modo auto» del chat: el agente solo pide permiso para lo de seguridad. */
  auto?: boolean
  // v2:conectores
  /** El interruptor «Modo desarrollador» de Ajustes → Conectores: muestra Instagram/Meta y Supabase. Apagado por defecto. */
  desarrollador?: boolean
}

const ruta = (): string => join(app.getPath('userData'), 'ajustes.json')

export function leerAjustes(): Ajustes {
  try {
    return JSON.parse(readFileSync(ruta(), 'utf8')) as Ajustes
  } catch {
    return {}
  }
}

/** Guarda solo lo que se pasa y conserva el resto (la posición y el tamaño se guardan por separado). */
export function guardarAjustes(cambios: Ajustes): void {
  try {
    mkdirSync(dirname(ruta()), { recursive: true })
    writeFileSync(ruta(), JSON.stringify({ ...leerAjustes(), ...cambios }, null, 2))
  } catch (error) {
    console.error('No se pudieron guardar los ajustes:', error)
  }
}
