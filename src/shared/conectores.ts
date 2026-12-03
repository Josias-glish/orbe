/**
 * Contrato de la sección Conectores (borrador v2, D15–D17). Lo implementa Conectores y seguridad; el Cerebro lo
 * usa para el inventario y la configuración guiada.
 */

export type IdConector = 'composio' | 'gmail' | 'instagram' | 'supabase'

/**
 * 'siempre': lo ve cualquiera. 'desarrollador': solo con el interruptor «Modo desarrollador» de Ajustes.
 * Decisión del usuario (22-nov): Composio y Gmail visibles; Instagram/Meta y Supabase solo en modo desarrollador.
 * Visión ya no es un conector: se configura en su propio apartado.
 */
export type VisibilidadConector = 'siempre' | 'desarrollador'

export interface GuiaConector {
  /** Enlace oficial donde se genera la clave o se conecta la cuenta. */
  url: string
  /** Pasos en español, en orden, para que Orbe los explique. */
  pasos: string[]
}

export interface FichaConector {
  id: IdConector
  nombre: string
  descripcion: string
  visibilidad: VisibilidadConector
  /** Ids del cofre (`src/shared/cofre.ts`) que usa. */
  secretos: string[]
  guia: GuiaConector
}

/** Lo que la interfaz recibe de un secreto: nunca el valor, como mucho sus 4 últimos caracteres enmascarados. */
export interface EstadoSecretoVisible {
  id: string
  guardado: boolean
  /** `••••1234`, o null si no hay nada guardado. */
  mascara: string | null
}

export function enmascarar(valor: string): string {
  return valor.length <= 4 ? '••••' : `••••${valor.slice(-4)}`
}
