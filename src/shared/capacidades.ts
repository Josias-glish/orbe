import type { DescripcionModo } from './modos'

/**
 * Contrato del registro de skills y agentes y del inventario (borrador v2, B3 y B6–B8). Skills y agentes lo
 * implementa en `src/main/skills/registro.ts`; el Cerebro lo consume para el router y el autoconocimiento.
 */

export type OrigenCapacidad = 'orbe' | 'usuario' | 'ecc' | 'claude'

export interface EntradaSkill {
  /** Id único: `mi-voz`, `asesoria-escritura`, `<nombre>` (del usuario) o `ecc:<nombre>`. Es lo que recibe `usar_skill`. */
  id: string
  descripcion: string
  origen: OrigenCapacidad
}

export interface EntradaAgente {
  /** `<nombre>` (agentes de Orbe) o `ecc:<nombre>`. */
  id: string
  descripcion: string
  origen: OrigenCapacidad
}

/** Lo que el proceso principal sabe de skills y agentes. Solo lee texto: nunca ejecuta nada de esas carpetas. */
export interface RegistroCapacidades {
  skills(): EntradaSkill[]
  agentes(): EntradaAgente[]
  /** Texto completo de una skill (SKILL.md sin cabecera), o null si no existe. */
  leerSkill(id: string): string | null
  /** Las `n` skills y agentes más afines a un texto (prefiltro local barato antes de preguntar a Haiku). */
  candidatos(texto: string, n: number): { skills: EntradaSkill[]; agentes: EntradaAgente[] }
}

export interface FichaConectorInventario {
  id: string
  nombre: string
  visible: boolean
  configurado: boolean
}

/** El inventario real de Orbe, generado al arrancar a partir del código y la configuración (B3). */
export interface Inventario {
  /** ISO de cuándo se generó. */
  generado: string
  version: string
  capacidades: string[]
  modos: DescripcionModo[]
  herramientas: Array<{ nombre: string; descripcion: string }>
  skills: EntradaSkill[]
  agentes: EntradaAgente[]
  conectores: FichaConectorInventario[]
}
