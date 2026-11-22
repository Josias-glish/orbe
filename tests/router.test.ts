import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { RegistroCapacidades } from '../src/shared/capacidades'
import { SKILL_ASESORIA, SKILL_MI_VOZ, type AvisoModo, type DecisionRouter } from '../src/shared/modos'
import type { EventoChat } from '../src/shared/tipos'
import type { TurnoEntrada } from '../src/main/chat/contenido'
import { construirBloques } from '../src/main/chat/contenido'
import type { ManejadoresTurno, ProveedorChat, ResultadoTurno } from '../src/main/chat/proveedor'
import { ServicioChat, type OpcionesCerebro } from '../src/main/chat/servicio'
import { bloqueModo } from '../src/main/router/modos'
import { crearRouter, decidirPorReglas, mensajeRouter, promptRouter, validarDecision } from '../src/main/router/router'

describe('reglas locales del router', () => {
  const capacidades = (): string => 'Esto es lo que puedo hacer…'
  it.each<[string, Partial<DecisionRouter>]>([
    ['¿Qué puedes hacer?', { modo: 'general', delegar: false, respuesta: 'Esto es lo que puedo hacer…' }],
    ['Escribe un correo a mi profesor pidiendo una prórroga', { modo: 'escritura', skill: SKILL_MI_VOZ, delegar: true }],
    ['Redacta un mensaje para el grupo', { modo: 'escritura', skill: SKILL_MI_VOZ }],
    ['¿Cómo le escribo a Laura para pedirle el diseño?', { modo: 'escritura', skill: SKILL_ASESORIA }],
    ['Busca los precios de las impresoras 3D', { modo: 'investigacion' }],
    ['Investiga qué es NISAR', { modo: 'investigacion' }],
    ['Abre YouTube', { modo: 'navegacion' }],
    ['abre spotify y pon algo', { modo: 'navegacion' }],
    ['Recuérdame llamar a mamá a las 6', { modo: 'productividad' }],
    ['Programa una tarea para cada lunes', { modo: 'productividad' }],
    ['Organiza mi semana', { modo: 'productividad' }],
    ['Arregla este error: TypeError undefined', { modo: 'programacion' }],
    ['¿Cómo hago un servidor en Rust?', { modo: 'programacion' }],
    ['Hola, ¿cómo estás?', { modo: 'general', delegar: true }]
  ])('%s', (texto, esperado) => {
    expect(decidirPorReglas(texto, capacidades)).toMatchObject({ ...esperado, origen: 'reglas' })
  })

  it('«hazlo en segundo plano» marca segundoPlano sin cambiar el modo', () => {
    expect(decidirPorReglas('Investiga los competidores de morfy en segundo plano')).toMatchObject({ modo: 'investigacion', segundoPlano: true })
    expect(decidirPorReglas('Mientras tanto, busca vuelos a Bogotá').segundoPlano).toBe(true)
    expect(decidirPorReglas('Busca vuelos').segundoPlano).toBeUndefined()
  })

  it('sin inventario, «¿qué puedes hacer?» va al modelo principal', () => {
    expect(decidirPorReglas('¿qué sabes hacer?')).toMatchObject({ modo: 'general', delegar: true })
  })
})

describe('validarDecision (JSON de Haiku)', () => {
  const permitidas = { skills: new Set([SKILL_MI_VOZ, 'ecc:seo']), agentes: new Set(['ecc:planner']) }
  it('acepta un JSON correcto, también entre ```', () => {
    const d = validarDecision('```json\n{"modo":"investigacion","skill":"ecc:seo","agente":"ecc:planner","delegar":true,"respuesta":null,"segundoPlano":false,"motivo":"seo"}\n```', permitidas)
    expect(d).toEqual({ modo: 'investigacion', skill: 'ecc:seo', agente: 'ecc:planner', delegar: true, motivo: 'seo', origen: 'haiku' })
  })
  it('respuesta directa solo en general y con texto', () => {
    expect(validarDecision('{"modo":"general","delegar":false,"respuesta":"¡Hola!","motivo":"saludo"}', permitidas)).toMatchObject({ delegar: false, respuesta: '¡Hola!' })
    expect(validarDecision('{"modo":"escritura","delegar":false,"respuesta":"Aquí tu correo","motivo":"x"}', permitidas)).toBeNull()
    expect(validarDecision('{"modo":"general","delegar":false,"respuesta":"","motivo":"x"}', permitidas)).toBeNull()
  })
  it.each([
    ['no es JSON', 'claro, es escritura'],
    ['modo inexistente', '{"modo":"magia","delegar":true}'],
    ['delegar no booleano', '{"modo":"general","delegar":"si"}'],
    ['skill fuera de los candidatos', '{"modo":"general","skill":"inventada","delegar":true}'],
    ['agente fuera de los candidatos', '{"modo":"general","agente":"ecc:hacker","delegar":true}'],
    ['un array', '[]']
  ])('rechaza: %s', (_, bruto) => {
    expect(validarDecision(bruto, permitidas)).toBeNull()
  })
})

const capacidades: RegistroCapacidades = {
  skills: () => [],
  agentes: () => [],
  leerSkill: () => null,
  candidatos: vi.fn(() => ({ skills: [{ id: 'ecc:seo', descripcion: 'Auditoría SEO', origen: 'ecc' as const }], agentes: [] }))
}

describe('crearRouter', () => {
  it('pasa a Haiku solo los candidatos del prefiltro (12) y valida su respuesta', async () => {
    const haiku = vi.fn(async (_sistema: string, _mensaje: string) => '{"modo":"investigacion","skill":"ecc:seo","delegar":true,"motivo":"auditoría"}')
    const d = await crearRouter({ capacidades, haiku })('Audita el SEO de mi web')
    expect(capacidades.candidatos).toHaveBeenCalledWith('Audita el SEO de mi web', 12)
    expect(haiku.mock.calls[0][0]).toBe(promptRouter())
    expect(haiku.mock.calls[0][1]).toContain('ecc:seo: Auditoría SEO')
    expect(d).toMatchObject({ modo: 'investigacion', skill: 'ecc:seo', origen: 'haiku' })
  })
  it('el prompt lista los 6 modos y las skills fijas', () => {
    const p = promptRouter()
    for (const m of ['general', 'productividad', 'escritura', 'investigacion', 'programacion', 'navegacion']) expect(p).toContain(`- ${m} (`)
    expect(p).toContain(SKILL_MI_VOZ)
    expect(p).toContain(SKILL_ASESORIA)
    expect(mensajeRouter('x', { skills: [], agentes: [] })).toContain('(ninguno)')
  })
  it('si Haiku falla, da JSON inválido o tarda, deciden las reglas', async () => {
    const texto = 'Escribe un correo a Ana'
    for (const haiku of [async () => Promise.reject(new Error('sin red')), async () => 'no sé', () => new Promise<string>(() => {})]) {
      const d = await crearRouter({ haiku, limiteMs: 30 })(texto)
      expect(d).toMatchObject({ modo: 'escritura', skill: SKILL_MI_VOZ, origen: 'reglas' })
    }
  })
  it('«¿qué puedes hacer?» se contesta desde el inventario sin llamar a Haiku', async () => {
    const haiku = vi.fn(async () => '{}')
    const d = await crearRouter({ haiku, respuestaCapacidades: () => 'Inventario real' })('¿Qué puedes hacer?')
    expect(d).toMatchObject({ delegar: false, respuesta: 'Inventario real', origen: 'reglas' })
    expect(haiku).not.toHaveBeenCalled()
  })
  it('sin Haiku (demo, sin CLI) usa las reglas', async () => {
    expect(await crearRouter()('Abre Gmail')).toMatchObject({ modo: 'navegacion', origen: 'reglas' })
  })
  it('el «segundo plano» de las reglas vale aunque Haiku no lo marque', async () => {
    const d = await crearRouter({ haiku: async () => '{"modo":"investigacion","delegar":true,"motivo":"x"}' })('Busca X en segundo plano')
    expect(d).toMatchObject({ origen: 'haiku', segundoPlano: true })
  })
})

/** Proveedor de mentira: guarda lo que recibe y termina enseguida. */
class Proveedor implements ProveedorChat {
  readonly nombre = 'cli' as const
  readonly modelo = 'x'
  recibidos: TurnoEntrada[] = []
  async enviar(turno: TurnoEntrada, m: ManejadoresTurno): Promise<ResultadoTurno> {
    this.recibidos.push(turno)
    m.alTexto('respuesta del modelo')
    return { motivo: 'completo' }
  }
  cancelar(): void {}
  reiniciar(): void {}
  cerrar(): void {}
}

function montar(d: DecisionRouter, extra: Partial<OpcionesCerebro> = {}) {
  const proveedor = new Proveedor()
  const eventos: EventoChat[] = []
  const avisos: AvisoModo[] = []
  const archivoRegistro = join(mkdtempSync(join(tmpdir(), 'orbe-router-')), 'router.log')
  const servicio = new ServicioChat(proveedor, (e) => eventos.push(e), undefined, {
    router: async () => d,
    alModo: (a) => avisos.push(a),
    archivoRegistro,
    ...extra
  })
  const fin = (): Promise<void> => vi.waitFor(() => expect(eventos.some((e) => e.tipo === 'fin' || e.tipo === 'error')).toBe(true))
  return { servicio, proveedor, eventos, avisos, archivoRegistro, fin }
}

describe('ServicioChat aplica la decisión del router', () => {
  it('delegar: el bloque del modo va delante como nota de la app, no en el texto del usuario', async () => {
    const d: DecisionRouter = { modo: 'escritura', skill: SKILL_MI_VOZ, agente: 'ecc:writer', delegar: true, motivo: 'correo', origen: 'haiku' }
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const m = montar(d)
    m.servicio.iniciar({ id: 't1', texto: 'Escribe un correo a Ana' })
    await m.fin()
    const turno = m.proveedor.recibidos[0]
    expect(turno.texto).toBe('Escribe un correo a Ana')
    expect(turno.modo).toBe(bloqueModo(d))
    expect(turno.modo).toMatch(/usar_skill/)
    expect(turno.modo).toMatch(/ecc:writer/)
    const texto = (construirBloques(turno).at(-1) as { text: string }).text
    expect(texto.indexOf('<nota_de_la_app>')).toBeLessThan(texto.indexOf('Escribe un correo a Ana'))
    expect(m.avisos).toEqual([{ modo: 'escritura', nombre: 'Escritura', skill: SKILL_MI_VOZ }])
    expect(info).toHaveBeenCalledWith('[router] modo=escritura skill=mi-voz agente=ecc:writer delegar=true origen=haiku motivo="correo"')
    expect(readFileSync(m.archivoRegistro, 'utf8')).toContain('[router] modo=escritura')
    info.mockRestore()
  })

  it('delegar=false: emite la respuesta de Haiku sin llamar al proveedor', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const m = montar({ modo: 'general', delegar: false, respuesta: '¡Hola!', motivo: 'saludo', origen: 'haiku' })
    m.servicio.iniciar({ id: 't2', texto: 'hola' })
    await m.fin()
    expect(m.proveedor.recibidos).toHaveLength(0)
    expect(m.eventos.map((e) => e.tipo)).toEqual(['inicio', 'texto', 'fin'])
    expect(m.eventos[1]).toMatchObject({ delta: '¡Hola!' })
    expect(m.eventos[2]).toMatchObject({ motivo: 'completo' })
  })

  it('segundoPlano: llama a la dependencia inyectada y no al proveedor', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const iniciarSegundoPlano = vi.fn(async () => ({ id: 'sp1' }))
    const m = montar({ modo: 'investigacion', delegar: true, segundoPlano: true, motivo: 'x', origen: 'reglas' }, { iniciarSegundoPlano })
    m.servicio.iniciar({ id: 't3', texto: 'Investiga X en segundo plano' })
    await m.fin()
    expect(iniciarSegundoPlano).toHaveBeenCalledWith('Investiga X en segundo plano', 'Investiga X en segundo plano')
    expect(m.proveedor.recibidos).toHaveLength(0)
    expect(m.eventos.find((e) => e.tipo === 'texto')).toMatchObject({ delta: expect.stringMatching(/segundo plano/) })
  })

  it('si el segundo plano está ocupado, avisa y lo hace en el chat', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const m = montar({ modo: 'general', delegar: true, segundoPlano: true, motivo: 'x', origen: 'reglas' }, { iniciarSegundoPlano: async () => Promise.reject(new Error('ya hay una tarea')) })
    m.servicio.iniciar({ id: 't4', texto: 'hazlo de fondo' })
    await m.fin()
    expect(m.eventos.find((e) => e.tipo === 'aviso')).toMatchObject({ texto: expect.stringMatching(/ya hay una tarea/) })
    expect(m.proveedor.recibidos).toHaveLength(1)
  })

  it('el modo privado no pasa por el router', async () => {
    const router = vi.fn()
    const proveedor = new Proveedor()
    const eventos: EventoChat[] = []
    const servicio = new ServicioChat(proveedor, (e) => eventos.push(e), undefined, { router, privado: () => true })
    servicio.iniciar({ id: 't5', texto: 'hola' })
    await vi.waitFor(() => expect(eventos.some((e) => e.tipo === 'fin')).toBe(true))
    expect(router).not.toHaveBeenCalled()
    expect(proveedor.recibidos[0].modo).toBeUndefined()
  })

  it('Detener mientras el router decide termina el turno como cancelado', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    let soltar: (d: DecisionRouter) => void = () => {}
    const proveedor = new Proveedor()
    const eventos: EventoChat[] = []
    const servicio = new ServicioChat(proveedor, (e) => eventos.push(e), undefined, { router: () => new Promise((r) => (soltar = r)) })
    servicio.iniciar({ id: 't6', texto: 'busca algo' })
    servicio.cancelar('t6')
    soltar({ modo: 'investigacion', delegar: true, motivo: 'x', origen: 'reglas' })
    await vi.waitFor(() => expect(eventos.some((e) => e.tipo === 'fin')).toBe(true))
    expect(eventos.at(-1)).toMatchObject({ tipo: 'fin', motivo: 'cancelado' })
    expect(proveedor.recibidos).toHaveLength(0)
  })
})
