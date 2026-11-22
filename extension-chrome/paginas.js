// Funciones que se inyectan en la página con chrome.scripting.executeScript({ func, args }). Chrome las serializa y
// las ejecuta en el «mundo aislado» de la extensión: tienen que ser autocontenidas (sin nada de fuera de su cuerpo).
// Nunca leen el valor de un campo de formulario y nunca escriben en campos de contraseña, códigos o tarjetas.

/** Título, dirección, texto visible, enlaces y selección. `innerText` no incluye el valor de los campos. */
export function leerPagina(maxTexto, maxEnlaces) {
  const SENSIBLE = /(password|one-time-code|cc-|csc|cvv|cvc)/i
  const activo = document.activeElement
  const campoSensible =
    activo &&
    activo.tagName === 'INPUT' &&
    ((activo.getAttribute('type') || '').toLowerCase() === 'password' || SENSIBLE.test(activo.getAttribute('autocomplete') || ''))
  const texto = String((document.body && document.body.innerText) || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const enlaces = []
  const vistos = new Set()
  for (const a of document.querySelectorAll('a[href]')) {
    if (enlaces.length >= maxEnlaces) break
    const url = String(a.href || '')
    if (!/^https?:/i.test(url) || vistos.has(url)) continue
    vistos.add(url)
    const etiqueta = String(a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim()
    enlaces.push({ texto: etiqueta.slice(0, 120), url: url.slice(0, 500) })
  }
  // La selección dentro de un campo de contraseña no se lee nunca.
  const sel = !campoSensible && typeof window.getSelection === 'function' ? window.getSelection() : null
  return {
    url: location.href,
    titulo: document.title,
    texto: texto.slice(0, maxTexto),
    recortado: texto.length > maxTexto,
    enlaces,
    seleccion: sel ? String(sel).slice(0, 5000) : ''
  }
}

/**
 * Clic o escritura sobre el elemento del selector. Devuelve { ok, hecho, elemento } o { ok: false, error, bloqueado? }.
 * Bloqueado: campos de contraseña, códigos de un solo uso y tarjetas (por tipo, `autocomplete` o nombre), botones de
 * pago o compra, y enviar un formulario que tiene alguno de esos campos.
 */
export function actuarEnPagina(accion, selector, texto) {
  const AUTO_SENSIBLE = /(password|one-time-code|cc-|csc|cvv|cvc)/i
  const NOMBRE_SENSIBLE = /(pass|contrase|clave|\bpin\b|cvv|cvc|csc|card.?num|tarjeta|iban|\botp\b|2fa|token|secret)/i
  const PAGO = /\b(pagar|pago|pay|comprar|compra|buy|purchase|checkout|transferir|suscrib\w*|subscribe|place order|realizar pedido|finalizar compra)\b/i
  const TIPOS_TEXTO = ['', 'text', 'search', 'email', 'url', 'tel', 'number', 'date', 'datetime-local', 'month', 'week', 'time']

  function esCampo(el) {
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true
  }
  function sensible(el) {
    if (!el || el.nodeType !== 1) return false
    const tipo = (el.getAttribute('type') || '').toLowerCase()
    if (el.tagName === 'INPUT' && tipo === 'password') return true
    if (AUTO_SENSIBLE.test(el.getAttribute('autocomplete') || '')) return true
    const nombre = [el.getAttribute('name'), el.id, el.getAttribute('aria-label'), el.getAttribute('placeholder')].filter(Boolean).join(' ')
    return esCampo(el) && NOMBRE_SENSIBLE.test(nombre)
  }
  function formularioSensible(el) {
    const form = typeof el.closest === 'function' ? el.closest('form') : null
    if (!form) return false
    for (const c of form.querySelectorAll('input, textarea')) if (sensible(c)) return true
    return false
  }
  function describir(el) {
    const etiqueta = String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('name') || '')
      .trim()
      .slice(0, 80)
    return `<${el.tagName.toLowerCase()}>${etiqueta ? ` «${etiqueta}»` : ''}`
  }
  const bloqueado = (error) => ({ ok: false, bloqueado: true, error })

  let el
  try {
    el = document.querySelector(selector)
  } catch {
    return { ok: false, error: 'El selector CSS no es válido.' }
  }
  if (!el) return { ok: false, error: 'No encuentro ningún elemento con ese selector en la página.' }
  if (sensible(el)) return bloqueado('Es un campo de contraseña, código o tarjeta: no lo toco.')

  if (accion === 'clic') {
    const tipo = (el.getAttribute('type') || '').toLowerCase()
    const etiqueta = `${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.tagName === 'INPUT' ? el.getAttribute('value') || '' : ''}`
    if (PAGO.test(etiqueta)) return bloqueado('Es un botón de pago o compra: eso lo hace el usuario.')
    const envia = el.tagName === 'BUTTON' ? tipo === '' || tipo === 'submit' : el.tagName === 'INPUT' && (tipo === 'submit' || tipo === 'image')
    if (envia && formularioSensible(el)) return bloqueado('Ese botón envía un formulario con contraseña o datos de pago: eso lo hace el usuario.')
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' })
    el.click()
    return { ok: true, hecho: 'clic', elemento: describir(el) }
  }

  if (accion === 'escribir') {
    if (el.tagName === 'INPUT') {
      const tipo = (el.getAttribute('type') || '').toLowerCase()
      if (!TIPOS_TEXTO.includes(tipo)) return { ok: false, error: `Es un campo de tipo «${tipo}»: no se escribe en él.` }
    } else if (el.tagName !== 'TEXTAREA' && el.isContentEditable !== true) {
      return { ok: false, error: 'Ese elemento no es un campo de texto.' }
    }
    if (el.disabled || el.readOnly) return { ok: false, error: 'El campo está desactivado o es de solo lectura.' }
    if (typeof el.focus === 'function') el.focus()
    if (el.isContentEditable === true && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
      el.textContent = texto
    } else {
      // El «setter» del prototipo: los frameworks (React…) vigilan la propiedad de la instancia y si no, ignoran el cambio.
      const prop = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')
      if (prop && typeof prop.set === 'function') prop.set.call(el, texto)
      else el.value = texto
    }
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true, hecho: 'escribir', elemento: describir(el) }
  }
  return { ok: false, error: 'Acción desconocida.' }
}
