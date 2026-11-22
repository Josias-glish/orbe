import { enmascarar, type EstadoSecretoVisible } from '../../shared/conectores'

/** Por debajo de esto, enseñar 4 caracteres sería enseñar media clave: solo se ven los puntos. */
const LARGO_MIN_MASCARA = 12

/** El texto secreto de lo guardado: un token suelto o el `{ token, renovado }` de Instagram. */
function textoDe(guardado: unknown): string | null {
  if (typeof guardado === 'string') return guardado
  if (typeof guardado === 'object' && guardado !== null) {
    const token = (guardado as { token?: unknown }).token
    if (typeof token === 'string') return token
  }
  return null
}

/**
 * Lo único que la interfaz llega a saber de un secreto (D15): si hay algo y, como mucho, `••••1234`. Se calcula aquí,
 * en el proceso principal: el valor nunca cruza el IPC.
 */
export function estadoSecretoVisible(id: string, guardado: unknown): EstadoSecretoVisible {
  if (guardado === undefined || guardado === null) return { id, guardado: false, mascara: null }
  const texto = textoDe(guardado)
  const mascara = texto && texto.length >= LARGO_MIN_MASCARA ? enmascarar(texto) : '••••'
  return { id, guardado: true, mascara }
}
