import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { FichaConectorInventario, Inventario, RegistroCapacidades } from '../shared/capacidades'
import { MODOS } from '../shared/modos'
import type { RegistroHerramientas } from './agente/registro'
import { DESCRIPCIONES_MODOS } from './router/modos'

/** Lo que Orbe sabe hacer por tener la herramienta: así el inventario sale del código, no de una lista a mano. */
const POR_HERRAMIENTA: Array<[RegExp, string]> = [
  [/^abrir_aplicacion$/, 'Abrir aplicaciones de tu PC'],
  [/^abrir_url$/, 'Abrir webs'],
  [/^buscar_web$/, 'Buscar en internet'],
  [/^investigar_a_fondo$/, 'Investigar a fondo con informe y citas (en PDF)'],
  [/^ver_pagina$/, 'Leer la página o ventana que tienes abierta'],
  [/^pc_/, 'Ver y manejar ventanas de tu PC (con permiso)'],
  [/^chrome_/, 'Leer y actuar en Chrome'],
  [/^(buscar_memoria|memoria_)/, 'Buscar en tu memoria y en conversaciones anteriores'],
  [/^usar_skill$/, 'Usar skills (tu forma de hacer tareas, como escribir con tu voz)'],
  [/^ecc_tarea$/, 'Encargos largos a ECC (planes, artículos, código)'],
  [/^segundo_plano_iniciar$/, 'Hacer tareas en segundo plano, en su propia ventana'],
  [/^dejar_encargo$/, 'Dejar encargos a tus agentes'],
  [/^gmail_/, 'Gmail: buscar, leer y preparar borradores'],
  [/^ig_/, 'Instagram: perfil, publicaciones y métricas'],
  [/^composio_/, 'Composio: tus apps conectadas'],
  [/^convertir_a_pdf$/, 'Convertir textos a PDF']
]

/** Lo que no es una herramienta del agente pero está activo en esta instalación. */
export interface ActivasInventario {
  pantalla?: boolean
  busquedaWeb?: boolean
  memoria?: boolean
  tareas?: boolean
  dictado?: boolean
  voz?: boolean
  vision?: boolean
}

const TEXTOS_ACTIVAS: Record<keyof ActivasInventario, string> = {
  pantalla: 'Leer tu pantalla cuando me lo pides (texto, selección y OCR)',
  busquedaWeb: 'Buscar en internet',
  memoria: 'Recordar lo que me pides que recuerde',
  tareas: 'Tareas programadas y recordatorios',
  dictado: 'Dictado por micrófono',
  voz: 'Leer las respuestas en voz alta',
  vision: 'Visión: describir lo que se ve en una ventana'
}

export interface DepsInventario {
  version: string
  registro: RegistroHerramientas
  /** Parte Skills (`crearRegistroCapacidades`); sin él, sin skills ni agentes. */
  capacidades?: RegistroCapacidades
  /** Parte Conectores (`conectoresInventario`). */
  conectores?: () => FichaConectorInventario[]
  activas?: ActivasInventario
  ahora?: () => Date
}

export function generarInventario(d: DepsInventario): Inventario {
  const herramientas = d.registro.paraAnthropic().map((h) => ({ nombre: h.name, descripcion: h.description }))
  const capacidades = [
    ...Object.entries(d.activas ?? {}).flatMap(([k, v]) => (v ? [TEXTOS_ACTIVAS[k as keyof ActivasInventario]] : [])),
    ...POR_HERRAMIENTA.flatMap(([re, texto]) => (herramientas.some((h) => re.test(h.nombre)) ? [texto] : []))
  ]
  return {
    generado: (d.ahora ?? (() => new Date()))().toISOString(),
    version: d.version,
    capacidades: [...new Set(capacidades)],
    modos: MODOS.map((id) => DESCRIPCIONES_MODOS[id]),
    herramientas,
    skills: d.capacidades?.skills() ?? [],
    agentes: d.capacidades?.agentes() ?? [],
    conectores: d.conectores?.() ?? []
  }
}

export function escribirInventario(ruta: string, inv: Inventario): void {
  mkdirSync(dirname(ruta), { recursive: true })
  writeFileSync(ruta, JSON.stringify(inv, null, 2), 'utf8')
}

/** La respuesta a «¿qué puedes hacer?»: sale del inventario real, sin modelo (también en demo). */
export function textoCapacidades(inv: Inventario): string {
  const visibles = inv.conectores.filter((c) => c.visible)
  const lineas = [
    `Esto es lo que puedo hacer ahora mismo (Orbe ${inv.version}):`,
    '',
    ...inv.capacidades.map((c) => `- ${c}`),
    '',
    `Trabajo en ${inv.modos.length} modos que elijo solo según lo que pidas: ${inv.modos.map((m) => m.nombre).join(', ')}.`,
    `Tengo ${inv.herramientas.length} herramientas, ${inv.skills.length} skills y ${inv.agentes.length} agentes.`
  ]
  if (visibles.length) {
    lineas.push(`Conectores: ${visibles.map((c) => `${c.nombre} (${c.configurado ? 'conectado' : 'sin configurar'})`).join(', ')}.`)
  }
  return lineas.join('\n')
}

/** Lo que devuelve `inventario_orbe`: el texto de capacidades más los nombres (no las descripciones largas). */
export function resumenInventario(inv: Inventario): string {
  const ids = (xs: Array<{ id: string }>, max: number): string =>
    xs.length ? `${xs.slice(0, max).map((x) => x.id).join(', ')}${xs.length > max ? ` y ${xs.length - max} más` : ''}` : 'ninguno'
  return [
    textoCapacidades(inv),
    '',
    `Modos: ${inv.modos.map((m) => `${m.nombre} (${m.descripcion})`).join(' · ')}`,
    `Herramientas: ${inv.herramientas.map((h) => h.nombre).join(', ') || 'ninguna'}`,
    `Skills: ${ids(inv.skills, 40)}`,
    `Agentes: ${ids(inv.agentes, 40)}`
  ].join('\n')
}
