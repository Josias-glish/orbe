import { dominioBloqueado } from '../../shared/puente-chrome'

/**
 * `dominioBloqueado` del contrato, más dos huecos que cierra aquí sin cambiar el contrato: un host con punto final
 * («facebook.com.», que el navegador trata como el mismo sitio) y cualquier esquema que no sea http/https cuando
 * se va a leer o actuar (chrome://, file://, data:… nunca se tocan). La extensión hace lo mismo en `bloqueados.js`.
 */
export function sitioBloqueado(url: string): boolean {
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

/** Solo páginas web normales se leen o se tocan. */
export function esPaginaWeb(url: string): boolean {
  try {
    const p = new URL(url).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}

/** El sitio (host) de una dirección, para decir cuál está bloqueado sin repetir la dirección entera. */
export function sitioDe(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'dirección no válida'
  }
}
