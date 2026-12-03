import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DOMINIOS_BLOQUEADOS_CHROME, dominioBloqueado, PUERTO_PUENTE_CHROME } from '../src/shared/puente-chrome'
import { ID_EXTENSION_ORBE } from '../src/main/chrome/puente'
import { sitioBloqueado } from '../src/main/chrome/bloqueo'

const CARPETA = join(__dirname, '../extension-chrome')
const manifest = JSON.parse(readFileSync(join(CARPETA, 'manifest.json'), 'utf8')) as Record<string, any>
// Import dinámico con ruta variable: el JS de la extensión no tiene tipos y no entra en el typecheck.
const cargar = (archivo: string): Promise<any> => import(pathToFileURL(join(CARPETA, archivo)).href)

describe('manifest.json de la extensión', () => {
  it('es Manifest V3 con service worker de módulo y la ventanita', () => {
    expect(manifest['manifest_version']).toBe(3)
    expect(manifest['background']).toEqual({ service_worker: 'service-worker.js', type: 'module' })
    expect(manifest['action']['default_popup']).toBe('popup.html')
    expect(String(manifest['description']).length).toBeLessThanOrEqual(132)
    expect(manifest['version']).toMatch(/^\d+\.\d+\.\d+$/)
    // WebSocket alarga la vida del service worker desde Chrome 116; alarmas de 30 s desde Chrome 120.
    expect(Number(manifest['minimum_chrome_version'])).toBeGreaterThanOrEqual(120)
    for (const f of ['service-worker.js', 'popup.html', 'popup.js', 'popup.css', 'bloqueados.js', 'paginas.js']) expect(existsSync(join(CARPETA, f)), f).toBe(true)
  })

  it('pide solo los permisos justificados', () => {
    expect([...manifest['permissions']].sort()).toEqual(['alarms', 'contextMenus', 'scripting', 'storage', 'tabs'])
    expect(manifest['host_permissions']).toEqual(['http://127.0.0.1/*', 'http://*/*', 'https://*/*'])
    expect(manifest['optional_permissions']).toBeUndefined()
    expect(manifest['content_scripts']).toBeUndefined()
    expect(manifest['externally_connectable']).toBeUndefined()
    expect(manifest['web_accessible_resources']).toBeUndefined()
  })

  it('solo puede conectarse a Orbe en 127.0.0.1', () => {
    const csp = String(manifest['content_security_policy']['extension_pages'])
    expect(csp).toContain(`connect-src http://127.0.0.1:${PUERTO_PUENTE_CHROME} ws://127.0.0.1:${PUERTO_PUENTE_CHROME}`)
    expect(csp).toContain("script-src 'self'")
    const sw = readFileSync(join(CARPETA, 'service-worker.js'), 'utf8')
    expect(sw).toContain(`const PUERTO = ${PUERTO_PUENTE_CHROME}`)
    expect(sw).not.toMatch(/localhost|0\.0\.0\.0/)
  })

  it('la clave del manifest da el id que espera el puente', () => {
    const der = Buffer.from(String(manifest['key']), 'base64')
    const hex = createHash('sha256').update(der).digest('hex').slice(0, 32)
    const id = [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
    expect(id).toBe(ID_EXTENSION_ORBE)
  })

  it('va en la instalación como recurso extra', () => {
    const yml = readFileSync(join(__dirname, '../electron-builder.yml'), 'utf8')
    expect(yml).toMatch(/- from: extension-chrome\s+to: extension-chrome/)
  })
})

describe('bloqueados.js coincide con Orbe', () => {
  const muestras = [
    'https://www.facebook.com/',
    'https://m.facebook.com/x',
    'https://facebook.com.evil.example/',
    'https://notfacebook.com/',
    'https://www.instagram.com/p/1',
    'https://web.whatsapp.com/',
    'https://accounts.google.com/signin',
    'https://mail.google.com/',
    'https://www.google.com/',
    'https://www.paypal.com/',
    'https://BANCOLOMBIA.com/',
    'https://es.wikipedia.org/wiki/Lima',
    'chrome://settings',
    'no es una url',
    'https://facebook.com./'
  ]

  it('la misma lista y el mismo resultado', async () => {
    const ext = await cargar('bloqueados.js')
    expect(ext.DOMINIOS_BLOQUEADOS_CHROME).toEqual([...DOMINIOS_BLOQUEADOS_CHROME])
    for (const u of muestras) {
      expect(ext.dominioBloqueado(u), u).toBe(dominioBloqueado(u))
      expect(ext.sitioBloqueado(u), u).toBe(sitioBloqueado(u))
    }
    expect(ext.sitioBloqueado('https://facebook.com./')).toBe(true)
    expect(ext.esPaginaWeb('chrome://extensions')).toBe(false)
  })
})

// --- Un DOM de mentira, lo justo para paginas.js (el proyecto no trae jsdom) ------------------------

interface Falso {
  tagName: string
  nodeType: 1
  id: string
  atributos: Record<string, string>
  innerText?: string
  value?: string
  isContentEditable?: boolean
  disabled?: boolean
  readOnly?: boolean
  form?: { querySelectorAll(): Falso[] }
  eventos: string[]
  clics: number
  getAttribute(n: string): string | null
  closest(s: string): unknown
  click(): void
  focus(): void
  dispatchEvent(e: Event): boolean
}

class ProtoCampo {
  _valor = ''
  get value(): string {
    return this._valor
  }
  set value(v: string) {
    this._valor = v
  }
}

function elemento(tagName: string, atributos: Record<string, string> = {}, extra: Partial<Falso> = {}): Falso {
  const e = Object.create(ProtoCampo.prototype) as Falso
  Object.assign(e, {
    tagName,
    nodeType: 1,
    id: atributos['id'] ?? '',
    atributos,
    _valor: '',
    eventos: [],
    clics: 0,
    getAttribute: (n: string) => atributos[n] ?? null,
    closest: () => e.form ?? null,
    click: () => e.clics++,
    focus: () => undefined,
    dispatchEvent: (ev: Event) => (e.eventos.push(ev.type), true),
    ...extra
  })
  return e
}

function documentoCon(porSelector: Record<string, Falso>, extra: Record<string, unknown> = {}): void {
  ;(globalThis as Record<string, unknown>)['document'] = {
    querySelector: (s: string) => {
      if (s === '[[') throw new Error('selector')
      return porSelector[s] ?? null
    },
    querySelectorAll: () => [],
    title: 'Página',
    body: { innerText: '' },
    activeElement: null,
    ...extra
  }
}

describe('paginas.js: actuar sin tocar contraseñas ni pagos', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['document']
    delete (globalThis as Record<string, unknown>)['location']
    delete (globalThis as Record<string, unknown>)['window']
  })

  it('escribe en un campo normal con el setter del prototipo y avisa a la página', async () => {
    const { actuarEnPagina } = await cargar('paginas.js')
    const q = elemento('INPUT', { type: 'search', name: 'q', placeholder: 'Buscar' })
    documentoCon({ '#q': q })
    const r = actuarEnPagina('escribir', '#q', 'Lima')
    expect(r).toMatchObject({ ok: true, hecho: 'escribir' })
    expect(q.value).toBe('Lima')
    expect(q.eventos).toEqual(['input', 'change'])
  })

  it('nunca escribe en contraseñas, códigos ni tarjetas', async () => {
    const { actuarEnPagina } = await cargar('paginas.js')
    const casos = {
      '#a': elemento('INPUT', { type: 'password' }),
      '#b': elemento('INPUT', { type: 'text', autocomplete: 'current-password' }),
      '#c': elemento('INPUT', { type: 'text', autocomplete: 'cc-number' }),
      '#d': elemento('INPUT', { type: 'text', autocomplete: 'one-time-code' }),
      '#e': elemento('INPUT', { type: 'tel', name: 'cvv' }),
      '#f': elemento('INPUT', { type: 'text', id: 'contrasena-nueva' }),
      '#g': elemento('INPUT', { type: 'text', 'aria-label': 'Número de tarjeta' })
    }
    documentoCon(casos)
    for (const [s, el] of Object.entries(casos)) {
      expect(actuarEnPagina('escribir', s, 'x'), s).toMatchObject({ ok: false, bloqueado: true })
      expect(actuarEnPagina('clic', s, ''), s).toMatchObject({ ok: false, bloqueado: true })
      expect(el.value, s).toBe('')
      expect(el.clics, s).toBe(0)
    }
  })

  it('no pulsa pagar ni envía un formulario con contraseña; un enlace normal, sí', async () => {
    const { actuarEnPagina } = await cargar('paginas.js')
    const clave = elemento('INPUT', { type: 'password' })
    const formulario = { querySelectorAll: () => [elemento('INPUT', { type: 'email' }), clave] }
    const entrar = elemento('BUTTON', { type: 'submit' }, { innerText: 'Entrar', form: formulario })
    const pagar = elemento('BUTTON', {}, { innerText: 'Pagar ahora' })
    const comprar = elemento('INPUT', { type: 'submit', value: 'Buy now' })
    const enlace = elemento('A', { href: '/contacto' }, { innerText: 'Contacto' })
    documentoCon({ '#entrar': entrar, '#pagar': pagar, '#comprar': comprar, '#enlace': enlace })
    for (const s of ['#entrar', '#pagar', '#comprar']) expect(actuarEnPagina('clic', s, ''), s).toMatchObject({ ok: false, bloqueado: true })
    expect(entrar.clics + pagar.clics + comprar.clics).toBe(0)
    expect(actuarEnPagina('clic', '#enlace', '')).toMatchObject({ ok: true, elemento: '<a> «Contacto»' })
    expect(enlace.clics).toBe(1)
  })

  it('errores claros: selector inválido, sin elemento, campo que no es de texto', async () => {
    const { actuarEnPagina } = await cargar('paginas.js')
    documentoCon({ '#caja': elemento('INPUT', { type: 'checkbox' }), '#div': elemento('DIV') })
    expect(actuarEnPagina('clic', '[[', '')).toMatchObject({ ok: false, error: 'El selector CSS no es válido.' })
    expect(actuarEnPagina('clic', '#nada', '')).toMatchObject({ ok: false })
    expect(actuarEnPagina('escribir', '#caja', 'x').error).toContain('checkbox')
    expect(actuarEnPagina('escribir', '#div', 'x').error).toContain('no es un campo')
  })

  it('leerPagina no lee la selección dentro de un campo de contraseña', async () => {
    const { leerPagina } = await cargar('paginas.js')
    ;(globalThis as Record<string, unknown>)['location'] = { href: 'https://es.wikipedia.org/wiki/Lima' }
    ;(globalThis as Record<string, unknown>)['window'] = { getSelection: () => 'secreto' }
    const enlaces = [{ href: 'https://es.wikipedia.org/wiki/Peru', innerText: 'Perú', getAttribute: () => null }, { href: 'javascript:void(0)', innerText: 'x', getAttribute: () => null }]
    documentoCon({}, { body: { innerText: 'Lima\n\n\n\nes la capital' }, querySelectorAll: () => enlaces, activeElement: elemento('INPUT', { type: 'password' }) })
    const r = leerPagina(100, 10)
    expect(r).toEqual({
      url: 'https://es.wikipedia.org/wiki/Lima',
      titulo: 'Página',
      texto: 'Lima\n\nes la capital',
      recortado: false,
      enlaces: [{ texto: 'Perú', url: 'https://es.wikipedia.org/wiki/Peru' }],
      seleccion: ''
    })
    ;(globalThis as Record<string, any>)['document'].activeElement = null
    expect(leerPagina(4, 10)).toMatchObject({ texto: 'Lima', recortado: true, seleccion: 'secreto' })
  })
})
