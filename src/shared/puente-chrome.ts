/**
 * Contrato entre Orbe y su extensión de Chrome (borrador v2, B11). La extensión (Manifest V3, en `extension-chrome/`)
 * habla solo con 127.0.0.1 y se empareja con un código que Orbe muestra en Ajustes. Decisión del usuario (22-nov):
 * lee y actúa sin pedir permiso, salvo lo bloqueado, que se rechaza siempre (también en la propia extensión).
 */

export const PUERTO_PUENTE_CHROME = 47822

export type OrdenChrome =
  | { id: string; tipo: 'listar_pestanas' }
  | { id: string; tipo: 'leer_pestana'; pestana?: number }
  | { id: string; tipo: 'abrir'; url: string }
  | { id: string; tipo: 'activar'; pestana: number }
  | { id: string; tipo: 'cerrar'; pestana: number }
  | { id: string; tipo: 'clic'; pestana?: number; selector: string }
  | { id: string; tipo: 'escribir'; pestana?: number; selector: string; texto: string }

export interface RespuestaChrome {
  id: string
  ok: boolean
  datos?: unknown
  error?: string
}

/** Lo que la extensión manda por su cuenta: «Preguntar a Orbe sobre esto». */
export interface PreguntaDesdeChrome {
  url: string
  titulo: string
  seleccion?: string
  texto?: string
  pregunta?: string
}

/**
 * Sitios donde no se lee ni se actúa: Meta, cuentas de Google y bancos (reglas del usuario: nada que pueda suspender
 * sus cuentas). Se compara con el dominio y sus subdominios.
 */
export const DOMINIOS_BLOQUEADOS_CHROME: readonly string[] = [
  'facebook.com', 'instagram.com', 'meta.com', 'messenger.com', 'whatsapp.com', 'threads.net',
  'accounts.google.com', 'myaccount.google.com', 'pay.google.com', 'payments.google.com',
  'paypal.com', 'nequi.com.co', 'bancolombia.com', 'daviplata.com', 'davivienda.com', 'bancodebogota.com', 'bbva.com.co'
]

export function dominioBloqueado(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return true
  }
  return DOMINIOS_BLOQUEADOS_CHROME.some((d) => host === d || host.endsWith(`.${d}`))
}
