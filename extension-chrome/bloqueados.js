// Copia de la lista de src/shared/puente-chrome.ts (la extensión no puede importar el código de Orbe). La prueba
// tests/chrome-extension.test.ts comprueba que la lista y el resultado de dominioBloqueado coinciden con los de Orbe:
// si cambias una, cambia la otra.

export const DOMINIOS_BLOQUEADOS_CHROME = [
  'facebook.com', 'instagram.com', 'meta.com', 'messenger.com', 'whatsapp.com', 'threads.net',
  'accounts.google.com', 'myaccount.google.com', 'pay.google.com', 'payments.google.com',
  'paypal.com', 'nequi.com.co', 'bancolombia.com', 'daviplata.com', 'davivienda.com', 'bancodebogota.com', 'bbva.com.co'
]

/** Igual que en Orbe: el dominio o un subdominio suyo; una dirección que no se entiende cuenta como bloqueada. */
export function dominioBloqueado(url) {
  let host
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return true
  }
  return DOMINIOS_BLOQUEADOS_CHROME.some((d) => host === d || host.endsWith(`.${d}`))
}

/** Lo que usa la extensión: además, un host con punto final («facebook.com.») es el mismo sitio. */
export function sitioBloqueado(url) {
  if (dominioBloqueado(url)) return true
  try {
    const u = new URL(url)
    const sinPunto = u.hostname.replace(/\.+$/, '')
    if (sinPunto !== u.hostname) {
      u.hostname = sinPunto
      return dominioBloqueado(u.href)
    }
  } catch {
    return true
  }
  return false
}

/** Solo las páginas web normales se leen o se tocan (nunca chrome://, file://, la Web Store…). */
export function esPaginaWeb(url) {
  try {
    const p = new URL(url).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}

export function sitioDe(url) {
  try {
    return new URL(url).hostname
  } catch {
    return 'dirección no válida'
  }
}
