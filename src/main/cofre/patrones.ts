/**
 * Formas reconocibles de claves y tokens de los servicios que usa Orbe (D15). Sirven para dos cosas:
 * - tachar cualquier clave que asome en un aviso, un error o un resultado de herramienta, aunque no esté en el cofre;
 * - la prueba que recorre el repositorio y falla si encuentra una (`tests/repositorio-sin-claves.test.ts`).
 *
 * Solo entran patrones con prefijo propio del servicio: un patrón genérico («cadena larga con letras y números»)
 * tacharía identificadores normales y dejaría la prueba en rojo por nada.
 */

export interface PatronClave {
  tipo: string
  /** Siempre con la bandera `g` (se usa con `replace` y `matchAll`). */
  re: RegExp
}

export const PATRONES_CLAVE: readonly PatronClave[] = [
  { tipo: 'clave de Anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { tipo: 'clave de OpenAI u OpenRouter', re: /\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{32,}/g },
  { tipo: 'token de Meta (EAA…)', re: /\bEAA[A-Za-z0-9]{30,}/g },
  { tipo: 'token de Instagram', re: /\bIG(?:QV|AA)[A-Za-z0-9_-]{30,}/g },
  { tipo: 'token de GitHub', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { tipo: 'clave de Google', re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { tipo: 'secreto de cliente OAuth de Google', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}/g },
  { tipo: 'permiso de Google (refresh token)', re: /\b1\/\/0[A-Za-z0-9_-]{30,}/g },
  { tipo: 'token de Slack', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { tipo: 'JWT (p. ej. clave antigua de Supabase)', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // La cabecera sola (sin el cuerpo en base64) no es una clave: así las pruebas pueden hablar de ella.
  { tipo: 'clave privada', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\n|\s)+[A-Za-z0-9+/=]{40,}/g },
  { tipo: 'clave secreta de Supabase', re: /\bsb_secret_[A-Za-z0-9_-]{8,}/g },
  { tipo: 'clave de Composio', re: /\b(?:ck|ak)_[A-Za-z0-9_-]{20,}/g },
  { tipo: 'clave de AWS', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { tipo: 'clave de Groq', re: /\bgsk_[A-Za-z0-9]{30,}/g },
  { tipo: 'clave de NVIDIA', re: /\bnvapi-[A-Za-z0-9_-]{30,}/g },
  { tipo: 'clave de Tavily', re: /\btvly-[A-Za-z0-9_-]{20,}/g },
  { tipo: 'clave de Stripe', re: /\b[sr]k_live_[A-Za-z0-9]{20,}/g }
]

export const TACHADO_PATRON = '[clave oculta]'

/** Sustituye por «[clave oculta]» todo lo que tenga forma de clave. */
export function tacharPatrones(texto: string): string {
  let salida = texto
  for (const { re } of PATRONES_CLAVE) salida = salida.replace(re, TACHADO_PATRON)
  return salida
}

/**
 * Valores de prueba evidentes («sb_secret_abcdefgh…», «…Humo…»). La prueba del repositorio los deja pasar: las
 * pruebas necesitan claves de mentira con la forma real para comprobar que se tachan.
 */
const FICTICIA = /abcdef|humo|prueba|falso|falsa|ficticio|ficticia|ejemplo|example|demo|test|x{6,}|0{8,}|12345678/i

export function esClaveFicticia(valor: string): boolean {
  return FICTICIA.test(valor)
}

export interface HallazgoClave {
  /** Línea (desde 1). */
  linea: number
  tipo: string
}

/** Dónde hay algo con forma de clave real en un texto: solo línea y tipo, nunca el valor. */
export function buscarClaves(texto: string): HallazgoClave[] {
  const hallazgos: HallazgoClave[] = []
  for (const { tipo, re } of PATRONES_CLAVE) {
    for (const m of texto.matchAll(re)) {
      if (esClaveFicticia(m[0])) continue
      const linea = texto.slice(0, m.index).split('\n').length
      hallazgos.push({ linea, tipo })
    }
  }
  return hallazgos
}
