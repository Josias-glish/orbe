import { describe, expect, it } from 'vitest'
import { lineaRegistroRouter, SKILL_ASESORIA } from '../../src/shared/modos'
import {
  buscarSecretos,
  coberturaInventario,
  contrasteSobrePila,
  describirHallazgo,
  erroresInventario,
  erroresManifiesto,
  leerRegistroRouter,
  parsearColor,
  razonContraste
} from './apoyo'

// Los valores de mentira se construyen por partes para que el propio archivo no tenga nada con forma de clave.
const falsa = (prefijo: string, n: number): string => prefijo + 'Qz7'.repeat(Math.ceil(n / 3)).slice(0, n)

describe('E2E apoyo: búsqueda de secretos', () => {
  it('encuentra cada forma de clave y dice dónde, sin el valor', () => {
    const texto = ['nada', `a ${falsa('sk-ant-api03-', 30)}`, `b ${falsa('EAA', 50)}`, `c ${falsa('ghp_', 36)}`, `d ${falsa('AIza', 35)}`].join('\n')
    const h = buscarSecretos(texto, 'texto')
    expect(h.map((x) => x.linea)).toEqual([2, 3, 4, 5])
    expect(h.every((x) => !x.dePrueba)).toBe(true)
    const descrito = h.map(describirHallazgo).join(' ')
    expect(descrito).toContain('texto:2 (clave de Anthropic')
    expect(descrito).not.toContain('Qz7')
  })

  it('un JWT completo cuenta una sola vez y el de ejemplo se reconoce como de prueba', () => {
    const cabecera = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')
    const real = Buffer.from('{"sub":"u-91k2","rol":"service_role","iat":1716239022}').toString('base64url')
    const ejemplo = Buffer.from('{"sub":"1234567890","name":"John Doe","iat":1516239022}').toString('base64url')
    const firma = 'Qz7'.repeat(12)
    const h = buscarSecretos(`${cabecera}.${real}.${firma}\n${cabecera}.${ejemplo}.${firma}`, 'x')
    expect(h).toHaveLength(2)
    expect(h.map((x) => x.dePrueba)).toEqual([false, true])
  })

  it('no salta con prefijos sueltos ni con la cabecera de una clave sin cuerpo', () => {
    expect(buscarSecretos('Guarda tu clave sk-ant- en el cofre; -----BEGIN RSA PRIVATE KEY-----', 'x')).toEqual([])
    const cuerpo = 'MIIEow' + 'Qz7'.repeat(20)
    expect(buscarSecretos(`-----BEGIN RSA PRIVATE KEY-----\n${cuerpo}`, 'x')).toHaveLength(1)
  })

  it('un secreto con «Prueba» en el valor es de prueba', () => {
    const [h] = buscarSecretos('sb_secret_' + 'HumoDePrueba' + '1234567890', 'humo.ts')
    expect(h?.dePrueba).toBe(true)
  })
})

describe('E2E apoyo: registro del router', () => {
  it('lee las líneas de lineaRegistroRouter tal cual (también con prefijos de la consola)', () => {
    const l1 = lineaRegistroRouter({ modo: 'escritura', skill: SKILL_ASESORIA, delegar: true, motivo: 'pide "ayuda" para escribir', origen: 'reglas' })
    const l2 = lineaRegistroRouter({ modo: 'general', delegar: false, respuesta: 'Hola', motivo: 'saludo', origen: 'haiku' })
    const d = leerRegistroRouter(`otra cosa\n2026-11-22T10:00:00Z ${l1}\r\n${l2}\n`)
    expect(d).toHaveLength(2)
    expect(d[0]).toMatchObject({ modo: 'escritura', skill: 'asesoria-escritura', agente: null, delegar: true, origen: 'reglas', motivo: 'pide "ayuda" para escribir' })
    expect(d[1]).toMatchObject({ modo: 'general', skill: null, delegar: false, origen: 'haiku' })
    expect(d[0]!.linea.startsWith('[router]')).toBe(true)
  })
})

describe('E2E apoyo: cobertura del inventario', () => {
  const inventario = {
    capacidades: ['Leer tu pantalla y lo que tienes seleccionado', 'Abrir aplicaciones y páginas web', 'Buscar en internet con fuentes', 'Recordar lo que me pidas'],
    conectores: [
      { id: 'composio', nombre: 'Composio', visible: true, configurado: false },
      { id: 'gmail', nombre: 'Gmail', visible: true, configurado: false },
      { id: 'supabase', nombre: 'Supabase', visible: false, configurado: false }
    ]
  }

  it('cuenta lo mencionado aunque se diga con otras palabras', () => {
    const c = coberturaInventario('Puedo leer tus pantallas, abrir aplicaciones o páginas, y buscar en internet. Me conecto a Gmail y Composio.', inventario)
    expect(c.capacidades.mencionadas).toHaveLength(3)
    expect(c.capacidades.faltan).toEqual(['Recordar lo que me pidas'])
    expect(c.conectoresVisibles.faltan).toEqual([])
    expect(c.fraccion).toBe(0.75)
  })

  it('una respuesta genérica no cubre el inventario', () => {
    const c = coberturaInventario('Claro, esto es una respuesta de demostración.', inventario)
    expect(c.fraccion).toBe(0)
    expect(c.conectoresVisibles.faltan).toEqual(['Composio', 'Gmail'])
  })

  it('valida la forma del inventario.json', () => {
    expect(erroresInventario(null)).toEqual(['no es un objeto'])
    const modos = ['general', 'productividad', 'escritura', 'investigacion', 'programacion', 'navegacion'].map((id) => ({ id }))
    expect(erroresInventario({ generado: new Date().toISOString(), version: '2.0.0', capacidades: [], modos, herramientas: [], skills: [], agentes: [], conectores: [] })).toEqual([])
    expect(erroresInventario({ generado: 'ayer', version: '2', capacidades: [], modos: [{ id: 'general' }], herramientas: [], skills: [], agentes: [] })).toEqual([
      '«generado» no es una fecha ISO',
      '«conectores» no es una lista',
      'faltan modos: productividad, escritura, investigacion, programacion, navegacion'
    ])
  })
})

describe('E2E apoyo: contraste', () => {
  it('parsea los colores calculados', () => {
    expect(parsearColor('rgb(255, 0, 10)')).toEqual([255, 0, 10, 1])
    expect(parsearColor('rgba(0, 0, 0, 0.5)')).toEqual([0, 0, 0, 0.5])
    expect(parsearColor('#ffffff80')![3]).toBeCloseTo(0.5, 2)
    expect(parsearColor('oklch(0.5 0.1 200)')).toBeNull()
  })

  it('blanco sobre negro es 21:1 y gris medio sobre blanco no llega a AA', () => {
    expect(razonContraste([255, 255, 255, 1], [0, 0, 0, 1])).toBeCloseTo(21, 5)
    expect(razonContraste([150, 150, 150, 1], [255, 255, 255, 1])).toBeLessThan(4.5)
  })

  it('un panel oscuro translúcido se mide también sobre un escritorio blanco', () => {
    const texto: [number, number, number, number] = [235, 235, 240, 1]
    expect(contrasteSobrePila(texto, [[18, 18, 24, 0.95]])).toBeGreaterThan(4.5)
    expect(contrasteSobrePila(texto, [[18, 18, 24, 0.3]])).toBeLessThan(4.5)
  })
})

describe('E2E apoyo: manifiesto MV3', () => {
  const existe = (r: string): boolean => ['fondo.js', 'contenido.js', 'icono-48.png', 'ventana.html'].includes(r)
  const bueno = {
    manifest_version: 3,
    name: 'Orbe',
    version: '0.1.0',
    background: { service_worker: 'fondo.js', type: 'module' },
    permissions: ['tabs', 'scripting', 'storage'],
    host_permissions: ['http://127.0.0.1/*', '<all_urls>'],
    content_scripts: [{ matches: ['<all_urls>'], js: ['contenido.js'] }],
    action: { default_popup: 'ventana.html', default_icon: { '48': 'icono-48.png' } },
    icons: { '48': 'icono-48.png' }
  }

  it('acepta un manifiesto MV3 completo', () => {
    expect(erroresManifiesto(bueno, existe)).toEqual([])
  })

  it('la CSP solo cuenta en script-src/object-src: connect-src a Orbe en local es válido', () => {
    const local = { extension_pages: "script-src 'self'; object-src 'self'; connect-src http://127.0.0.1:47822 ws://127.0.0.1:47822" }
    expect(erroresManifiesto({ ...bueno, content_security_policy: local }, existe)).toEqual([])
    const remoto = { extension_pages: "script-src 'self' https://cdn.example.com; connect-src http://127.0.0.1:47822" }
    expect(erroresManifiesto({ ...bueno, content_security_policy: remoto }, existe)).toContain('la CSP permite eval o código remoto')
  })

  it('rechaza lo de MV2, los archivos que faltan y la CSP con eval', () => {
    const malo = {
      ...bueno,
      manifest_version: 2,
      background: { scripts: ['fondo.js'] },
      browser_action: {},
      permissions: ['http://*/*'],
      host_permissions: ['https://example.com/*'],
      content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" },
      content_scripts: [{ matches: ['<all_urls>'], js: ['no-esta.js'] }]
    }
    const e = erroresManifiesto(malo, existe)
    expect(e).toEqual(
      expect.arrayContaining([
        'manifest_version no es 3',
        'falta background.service_worker (MV3 no admite páginas de fondo)',
        'background.scripts/page son de MV2',
        'browser_action/page_action son de MV2 (en MV3 es «action»)',
        'host_permissions no incluye 127.0.0.1 (la extensión no podría hablar con Orbe)',
        'el permiso de sitio «http://*/*» va en host_permissions en MV3',
        'la CSP permite eval o código remoto',
        'el manifiesto nombra «no-esta.js», que no existe'
      ])
    )
  })
})
