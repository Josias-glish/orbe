import { describe, expect, it, vi } from 'vitest'
import { conectoresInventario, fichasConectores, FUENTES_GUIA } from '../src/main/conectores/catalogo'
import { ControladorConectores, type DepsVistaConectores } from '../src/main/conectores/vista'
import { conTachado, crearTachador } from '../src/main/conectores/tachado'
import { estadoSecretoVisible } from '../src/main/cofre/mascara'
import { buscarClaves, tacharPatrones } from '../src/main/cofre/patrones'
import { crearGuiaConector } from '../src/main/agente/herramientas/guia-conector'
import { AccionProhibida, type ContextoHerramienta, type Herramienta } from '../src/main/agente/tipos'
import { SECRETOS } from '../src/shared/cofre'

// Claves «reales» de forma, montadas en tiempo de ejecución: así este archivo no contiene ninguna en el código.
const azar = (n: number): string => Array.from({ length: n }, (_, i) => 'Qw7Zk3Rt9Lm2Vb5N'[i % 16]).join('')
const CLAVE_COMPOSIO = 'ck_' + azar(32)
const TOKEN_META = 'EA' + 'A' + azar(60)
const SUPABASE = 'sb_' + 'secret_' + azar(30)

function deps(guardados: Record<string, unknown>, desarrollador = false): DepsVistaConectores & { abiertas: string[]; dev: { v: boolean } } {
  const dev = { v: desarrollador }
  const abiertas: string[] = []
  return {
    cofre: { leer: (c) => guardados[c], estado: () => Object.fromEntries(Object.keys(guardados).map((k) => [k, true])) },
    desarrollador: () => dev.v,
    fijarDesarrollador: (v) => (dev.v = v),
    abrir: async (url) => void abiertas.push(url),
    abiertas,
    dev
  }
}

const ctx = (dominios: string[] = []): ContextoHerramienta => ({
  senal: new AbortController().signal,
  preguntar: async () => false,
  vigilar: () => {},
  permitirLocal: false,
  dominios
})

describe('catálogo y visibilidad (D16)', () => {
  it('tiene Composio y Gmail siempre, Instagram y Supabase solo en modo desarrollador, y nada de visión', () => {
    const fichas = fichasConectores()
    expect(fichas.map((f) => [f.id, f.visibilidad])).toEqual([
      ['composio', 'siempre'],
      ['gmail', 'siempre'],
      ['instagram', 'desarrollador'],
      ['supabase', 'desarrollador']
    ])
    expect(fichas.flatMap((f) => f.secretos)).not.toContain('vision.clave')
    // Todos los secretos de las fichas existen en la lista cerrada del cofre.
    for (const c of fichas.flatMap((f) => f.secretos)) expect(SECRETOS.some((s) => s.clave === c)).toBe(true)
  })

  it('el inventario dice visible y configurado, sin valores, con y sin modo desarrollador', () => {
    const guardado = (c: string): boolean => c === 'composio.clave' || c === 'ig.personal'
    const sin = conectoresInventario({ guardado, desarrollador: () => false })
    expect(sin).toEqual([
      { id: 'composio', nombre: 'Composio', visible: true, configurado: true },
      { id: 'gmail', nombre: 'Gmail', visible: true, configurado: false },
      { id: 'instagram', nombre: 'Instagram / Meta', visible: false, configurado: true },
      { id: 'supabase', nombre: 'Supabase', visible: false, configurado: false }
    ])
    expect(conectoresInventario({ guardado, desarrollador: () => true }).every((c) => c.visible)).toBe(true)
    // Sin fuente inyectada (otra parte que aún no la cablea): todo sin configurar, nada falla.
    expect(conectoresInventario().every((c) => !c.configurado)).toBe(true)
  })

  it('la vista solo manda los visibles; el interruptor los enseña y ocultarlos no toca el cofre', () => {
    const guardados = { 'supabase.secret': SUPABASE, 'composio.clave': CLAVE_COMPOSIO }
    const d = deps(guardados)
    const control = new ControladorConectores(d)
    expect(control.vista().conectores.map((c) => c.id)).toEqual(['composio', 'gmail'])
    expect(control.fijarDesarrollador(true).conectores.map((c) => c.id)).toEqual(['composio', 'gmail', 'instagram', 'supabase'])
    expect(control.fijarDesarrollador(false).conectores.map((c) => c.id)).toEqual(['composio', 'gmail'])
    expect(control.fijarDesarrollador('sí').desarrollador).toBe(false)
    expect(Object.keys(guardados)).toEqual(['supabase.secret', 'composio.clave'])
  })
})

describe('tokens ocultos (D15)', () => {
  it('lo que recibe la interfaz nunca lleva el valor: solo ••••1234', () => {
    const guardados = {
      'composio.clave': CLAVE_COMPOSIO,
      'ig.morfy': { token: TOKEN_META, renovado: '2026-11-01T00:00:00.000Z' },
      'supabase.secret': SUPABASE,
      'vision.clave': 'corta'
    }
    const vista = new ControladorConectores(deps(guardados, true)).vista()
    const json = JSON.stringify(vista)
    for (const v of [CLAVE_COMPOSIO, TOKEN_META, SUPABASE, 'corta', CLAVE_COMPOSIO.slice(0, 12)]) expect(json).not.toContain(v)
    const composio = vista.conectores.find((c) => c.id === 'composio')!.secretos[0]!
    expect(composio).toMatchObject({ id: 'composio.clave', guardado: true, mascara: `••••${CLAVE_COMPOSIO.slice(-4)}` })
    expect(vista.conectores.find((c) => c.id === 'instagram')!.secretos[0]!.mascara).toBe(`••••${TOKEN_META.slice(-4)}`)
    // Visión sale aparte (su apartado) y una clave corta no enseña ni sus últimos caracteres.
    expect(vista.vision).toMatchObject({ id: 'vision.clave', guardado: true, mascara: '••••' })
    expect(vista.conectores.find((c) => c.id === 'gmail')!.secretos[0]).toMatchObject({ guardado: false, mascara: null })
  })

  it('estadoSecretoVisible no devuelve nada más que id, guardado y máscara', () => {
    expect(Object.keys(estadoSecretoVisible('x', SUPABASE)).sort()).toEqual(['guardado', 'id', 'mascara'])
    expect(estadoSecretoVisible('x', undefined)).toEqual({ id: 'x', guardado: false, mascara: null })
  })

  it('con el cofre roto la vista dice el motivo y no revienta', () => {
    const d = deps({})
    d.cofre.estado = () => {
      throw new Error('No he podido abrir el cofre (cofre.bin). No lo he tocado.')
    }
    const v = new ControladorConectores(d).vista()
    expect(v.disponible).toBe(false)
    expect(v.error).toMatch(/cofre/)
  })

  it('el tachado quita valores del cofre, claves del .env y cualquier cosa con forma de clave', () => {
    const tachar = crearTachador({ tachar: (t) => t.split(SUPABASE).join('[secreto]') }, () => ['clave-del-env-larga', ''])
    const t = tachar(`a ${SUPABASE} b clave-del-env-larga c ${TOKEN_META} d`)
    expect(t).not.toContain(SUPABASE)
    expect(t).not.toContain('clave-del-env-larga')
    expect(t).not.toContain(TOKEN_META)
    expect(tacharPatrones('nada secreto aquí')).toBe('nada secreto aquí')
  })

  it('una herramienta de conector envuelta no saca el secreto ni en el resultado ni en el error', async () => {
    const tachar = crearTachador({ tachar: (t) => t })
    const base: Herramienta = {
      nombre: 'falsa',
      descripcion: '',
      esquema: { type: 'object', properties: {}, required: [] } as never,
      nivel: 'libre',
      validar: (e) => ({ ok: true, valor: e }),
      describir: () => 'x',
      ejecutar: async (e) => {
        if (e === 'falla') throw new AccionProhibida(`token ${TOKEN_META} rechazado`)
        return { texto: `url?access_token=${TOKEN_META}` }
      }
    }
    const h = conTachado(base, tachar)
    expect((await h.ejecutar('ok', ctx())).texto).not.toContain(TOKEN_META)
    const error = await h.ejecutar('falla', ctx()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AccionProhibida)
    expect((error as Error).message).not.toContain(TOKEN_META)
    expect((error as Error).stack ?? '').not.toContain(TOKEN_META)
  })

  it('buscarClaves da línea y tipo, y deja pasar las de prueba evidentes', () => {
    expect(buscarClaves(`uno\ndos ${SUPABASE}`)).toEqual([{ linea: 2, tipo: 'clave secreta de Supabase' }])
    expect(buscarClaves('sb_' + 'secret_abcdefghijklmnop')).toEqual([])
    expect(buscarClaves('-----BEGIN RSA PRIVATE KEY-----')).toEqual([])
  })
})

describe('configuración guiada (D17)', () => {
  it('cada ficha tiene enlace https oficial, pasos en español que acaban en Ajustes → Conectores y su fuente', () => {
    for (const f of fichasConectores()) {
      expect(new URL(f.guia.url).protocol).toBe('https:')
      expect(f.guia.pasos.length).toBeGreaterThanOrEqual(3)
      expect(f.guia.pasos.join(' ')).toMatch(/Ajustes → Conectores/)
      expect(FUENTES_GUIA[f.id].fuentes.length).toBeGreaterThan(0)
    }
    expect(fichasConectores().find((f) => f.id === 'gmail')!.guia.pasos.join(' ')).toMatch(/google-cliente\.json/)
    expect(fichasConectores().find((f) => f.id === 'instagram')!.guia.pasos.join(' ')).toMatch(/instagram_manage_insights/)
  })

  it('«Cómo configurarlo» abre la dirección del catálogo y nunca una que llegue de fuera', async () => {
    const d = deps({})
    const control = new ControladorConectores(d)
    const r = await control.guia('composio')
    expect(r).toMatchObject({ ok: true, url: 'https://dashboard.composio.dev', abierta: true })
    expect(d.abiertas).toEqual(['https://dashboard.composio.dev'])
    expect(await control.guia('https://malo.example')).toEqual({ ok: false, error: 'Ese conector no existe.' })
    expect(d.abiertas).toHaveLength(1)
  })

  it('guia_conector abre la guía y devuelve los pasos; sin modo desarrollador no abre Instagram', async () => {
    const abrir = vi.fn(async () => {})
    let dev = false
    const h = crearGuiaConector({ abrir }, () => dev)
    expect(h.nombre).toBe('guia_conector')
    expect(h.nivel).toBe('libre')
    expect(h.validar({ id: 'otro' }).ok).toBe(false)
    const gmail = await h.ejecutar({ id: 'gmail' }, ctx())
    expect(abrir).toHaveBeenCalledWith('https://console.developers.google.com/auth/clients')
    expect(gmail.texto).toMatch(/1\. .*\n2\. /s)
    const ig = await h.ejecutar({ id: 'instagram' }, ctx())
    expect(ig.texto).toMatch(/Modo desarrollador/)
    expect(abrir).toHaveBeenCalledTimes(1)
    dev = true
    await h.ejecutar({ id: 'instagram' }, ctx())
    expect(abrir).toHaveBeenLastCalledWith('https://developers.facebook.com/apps')
  })

  it('respeta ORBE_DOMINIOS: si la web no está permitida, da los pasos sin abrirla', async () => {
    const abrir = vi.fn(async () => {})
    const r = await crearGuiaConector({ abrir }, () => true).ejecutar({ id: 'supabase' }, ctx(['wikipedia.org']))
    expect(abrir).not.toHaveBeenCalled()
    expect(r.texto).toMatch(/No he abierto/)
    expect(r.texto).toMatch(/sb_secret_/)
  })
})
