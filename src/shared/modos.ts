/**
 * Contrato del router (borrador v2, puntos B3–B8). Lo usan el Cerebro (lo implementa), Interfaz (pinta la etiqueta),
 * Skills (nombres de skills fijas) y QA (lee el registro). Cambiar un tipo de aquí se pide al orquestador.
 */

export const MODOS = ['general', 'productividad', 'escritura', 'investigacion', 'programacion', 'navegacion'] as const
export type IdModo = (typeof MODOS)[number]

export interface DescripcionModo {
  id: IdModo
  /** Lo que se ve en la etiqueta discreta del chat. */
  nombre: string
  /** Para el inventario y para el prompt del router. */
  descripcion: string
  /** Lo que se antepone al turno del modelo principal en este modo (no va en el prompt de sistema: rompería la caché). */
  instrucciones: string
  /** Skills que este modo carga por defecto (ids del registro). */
  skills: string[]
}

/** Skills con nombre fijo que el router puede pedir sin buscarlas. */
export const SKILL_MI_VOZ = 'mi-voz'
export const SKILL_ASESORIA = 'asesoria-escritura'

/** Lo que decide el router para cada mensaje del usuario. */
export interface DecisionRouter {
  modo: IdModo
  /** Skill que el modelo principal debe cargar con `usar_skill` antes de responder (id del registro). */
  skill?: string
  /** Agente (de Orbe o de ECC, id del registro) al que conviene delegar. */
  agente?: string
  /** true: responde el modelo principal (Sonnet). false: Haiku ya respondió y su texto está en `respuesta`. */
  delegar: boolean
  respuesta?: string
  /** El usuario pidió hacerlo en segundo plano (B10). */
  segundoPlano?: boolean
  /** Motivo corto, solo para el registro. */
  motivo: string
  /** 'haiku' si lo clasificó el modelo; 'reglas' si se usó el respaldo local (sin CLI, demo o fallo de Haiku). */
  origen: 'haiku' | 'reglas'
}

/** Canal IPC por el que el proceso principal avisa a la interfaz del modo elegido para el turno en curso. */
export const CANAL_MODO_TURNO = 'chat:modo'
export interface AvisoModo {
  modo: IdModo
  nombre: string
  skill?: string
}

/** Línea única y estable del registro del router: QA la busca en la salida de la consola y en `router.log`. */
export function lineaRegistroRouter(d: DecisionRouter): string {
  return `[router] modo=${d.modo} skill=${d.skill ?? '-'} agente=${d.agente ?? '-'} delegar=${d.delegar} origen=${d.origen} motivo=${JSON.stringify(d.motivo)}`
}
