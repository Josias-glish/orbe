/**
 * Contrato de las tareas en segundo plano (borrador v2, B10). Decisión del usuario (22-nov): una tarea a la vez, en
 * una ventana propia que se puede mirar; al terminar, notificación de Windows y globo del conejo.
 */

export type EstadoSegundoPlano = 'trabajando' | 'esperando_permiso' | 'terminada' | 'fallida' | 'detenida'

export interface TareaSegundoPlano {
  id: string
  titulo: string
  encargo: string
  estado: EstadoSegundoPlano
  inicio: number
  fin?: number
  /** Última línea de progreso (acción en curso). */
  progreso?: string
  resultado?: string
}

export const CANALES_SEGUNDO_PLANO = {
  /** invoke → TareaSegundoPlano | null (la actual o la última). */
  estado: 'segundo-plano:estado',
  /** main → renderer (ventana principal y la propia), con la TareaSegundoPlano actualizada. */
  evento: 'segundo-plano:evento',
  /** invoke(encargo: string) → { ok: true, id } | { ok: false, motivo } (motivo si ya hay una en curso). */
  iniciar: 'segundo-plano:iniciar',
  detener: 'segundo-plano:detener',
  /** Muestra u oculta su ventana. */
  ventana: 'segundo-plano:ventana'
} as const

/** Título de la ventana propia: QA la busca por este nombre. */
export const TITULO_VENTANA_SEGUNDO_PLANO = 'Orbe · segundo plano'
