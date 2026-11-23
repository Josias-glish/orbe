import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crearHerramientasMemoria } from '../src/main/agente/herramientas/memoria'
import type { ContextoHerramienta, Herramienta, PeticionConfirmacion } from '../src/main/agente/tipos'
import { prepararMemoriaDeMentira } from '../src/main/memoria/fuente-demo'
import { ServicioMemoria } from '../src/main/memoria/servicio'

function crear(conClaude = false) {
  const base = mkdtempSync(join(tmpdir(), 'orbe-mem-herr-'))
  const memoria = new ServicioMemoria({
    carpeta: join(base, 'memoria'),
    archivoConversacion: join(base, 'conversacion.json'),
    max: 6000,
    origenesClaude: conClaude ? prepararMemoriaDeMentira(base) : [],
    ahora: () => new Date('2026-11-22T10:00:00.000Z')
  })
  memoria.iniciar()
  const herramientas = new Map(crearHerramientasMemoria(memoria).map((h) => [h.nombre, h]))
  const preguntas: PeticionConfirmacion[] = []
  let respuesta = true
  const ctx: ContextoHerramienta = {
    senal: new AbortController().signal,
    preguntar: async (p) => (preguntas.push(p), respuesta),
    vigilar: () => {},
    permitirLocal: false
  }
  const usar = async (nombre: string, entrada: unknown): Promise<string> => {
    const h = herramientas.get(nombre) as Herramienta
    const v = h.validar(entrada)
    if (!v.ok) throw new Error(v.error)
    return (await h.ejecutar(v.valor, ctx)).texto
  }
  return { base, memoria, herramientas, usar, preguntas, responder: (r: boolean) => (respuesta = r) }
}

describe('herramientas de memoria (B9)', () => {
  it('declaran nivel libre y los nombres del contrato', () => {
    const { herramientas } = crear()
    for (const n of ['memoria_listar', 'memoria_agregar', 'memoria_modificar', 'memoria_borrar', 'memoria_recuperar']) {
      expect(herramientas.get(n)?.nivel).toBe('libre')
    }
  })

  it('agregar guarda sin preguntar, avisa y se ve en la lista con su id', async () => {
    const { usar, memoria, preguntas } = crear()
    const r = await usar('memoria_agregar', { texto: 'Prefiere los informes en PDF', tipo: 'preferencia' })
    expect(r).toMatch(/^Guardé en la memoria «Prefiere los informes en PDF» \(id preferencia-/)
    expect(preguntas).toHaveLength(0)
    const [rec] = memoria.listarBreve()
    expect(rec).toMatchObject({ tipo: 'preferencia', descripcion: 'Prefiere los informes en PDF' })
    expect(await usar('memoria_listar', {})).toContain(`${rec!.id} · [Preferencia] Prefiere los informes en PDF`)
    expect(await usar('memoria_listar', { buscar: 'pdf' })).toContain(rec!.id)
    expect(await usar('memoria_listar', { buscar: 'tortilla' })).toMatch(/Ningún recuerdo/)
    // Repetirlo no duplica.
    expect(await usar('memoria_agregar', { texto: 'Prefiere los informes en PDF' })).toMatch(/Ya estaba/)
    expect(memoria.listarBreve()).toHaveLength(1)
  })

  it('nunca guarda una clave como recuerdo (ni al agregar ni al modificar)', async () => {
    const { usar, memoria } = crear()
    expect(await usar('memoria_agregar', { texto: 'La clave de Anthropic es sk-ant-api03-abcdefghijklmnopqrstuvwxyz' })).toMatch(/^No se guardó: parece contener una clave de API/)
    expect(memoria.listarBreve()).toHaveLength(0)
    await usar('memoria_agregar', { texto: 'Usa el correo del trabajo' })
    const id = memoria.listarBreve()[0]!.id
    expect(await usar('memoria_modificar', { id, texto: 'mi contraseña es Gato2026!' })).toMatch(/^No se cambió/)
    expect(memoria.obtener(id)!.cuerpo).toBe('Usa el correo del trabajo')
  })

  it('modificar cambia el texto sin preguntar, rehace el resumen automático y avisa de lo que había', async () => {
    const { usar, memoria, preguntas } = crear()
    await usar('memoria_agregar', { texto: 'Su color favorito es el azul' })
    const id = memoria.listarBreve()[0]!.id
    const r = await usar('memoria_modificar', { id, texto: 'Su color favorito es el verde' })
    expect(r).toMatch(/^Cambié el recuerdo «Su color favorito es el verde»/)
    expect(r).toContain('Antes decía: «Su color favorito es el azul»')
    expect(preguntas).toHaveLength(0)
    expect(memoria.obtener(id)).toMatchObject({ cuerpo: 'Su color favorito es el verde', descripcion: 'Su color favorito es el verde' })
    expect(await usar('memoria_modificar', { id: 'no-existe', texto: 'x' })).toMatch(/no existe/)
  })

  it('borrar pregunta siempre; si dice que no, no toca nada', async () => {
    const { usar, memoria, preguntas, responder } = crear()
    await usar('memoria_agregar', { texto: 'Vive en Moniquirá' })
    const id = memoria.listarBreve()[0]!.id
    responder(false)
    expect(await usar('memoria_borrar', { id })).toMatch(/no quiso borrarlo/)
    expect(preguntas).toHaveLength(1)
    expect(preguntas[0]).toMatchObject({ titulo: '¿Borro este recuerdo de tu memoria?', porTarea: false })
    expect(preguntas[0]!.detalle).toContain('Vive en Moniquirá')
    expect(memoria.obtener(id)).not.toBeNull()
  })

  it('borrar archiva en _archivo/ y memoria_recuperar lo devuelve tal cual', async () => {
    const { usar, memoria, base } = crear()
    await usar('memoria_agregar', { texto: 'Trabaja por fases con aprobación', resumen: 'Por fases' })
    const id = memoria.listarBreve()[0]!.id
    expect(await usar('memoria_borrar', { id })).toBe('Borré «Por fases» (recuperable con memoria_recuperar o desde el gestor de memoria).')
    expect(memoria.obtener(id)).toBeNull()
    expect(readdirSync(join(base, 'memoria', '_archivo'))).toHaveLength(1)
    expect(memoria.estado().recuperable).toEqual({ id, titulo: 'Por fases' })

    expect(await usar('memoria_recuperar', {})).toBe(`Recuperé «Por fases» (id ${id}): vuelve a estar en la memoria.`)
    expect(memoria.obtener(id)).toMatchObject({ descripcion: 'Por fases', cuerpo: 'Trabaja por fases con aprobación' })
    expect(readdirSync(join(base, 'memoria', '_archivo'))).toHaveLength(0)
    expect(memoria.estado().recuperable).toBeUndefined()
    expect(await usar('memoria_recuperar', {})).toMatch(/^No se recuperó: No hay nada borrado/)
  })

  it('recuperar algo importado de Claude lo vuelve a vincular: una importación nueva no lo duplica', () => {
    const { memoria } = crear(true)
    const antes = memoria.listarBreve().length
    const id = memoria.listarBreve()[0]!.id
    expect(memoria.borrar(id).ok).toBe(true)
    expect(memoria.importar().nuevas).toBe(0) // ignorado: no resucita
    expect(memoria.recuperar().ok).toBe(true)
    expect(memoria.importar().nuevas).toBe(0) // vinculado otra vez: no se duplica
    expect(memoria.listarBreve()).toHaveLength(antes)
  })

  it('si el id está ocupado al recuperar, vuelve con uno nuevo; si el archivo desapareció, se dice', async () => {
    const { usar, memoria, base } = crear()
    await usar('memoria_agregar', { texto: 'Uno' })
    const id = memoria.listarBreve()[0]!.id
    memoria.borrar(id)
    await usar('memoria_agregar', { texto: 'Uno' }) // mismo texto: mismo id libre
    const r = memoria.recuperar()
    expect(r.ok && r.id).not.toBe(id)
    expect(memoria.listarBreve()).toHaveLength(2)

    const otro = memoria.listarBreve()[0]!.id
    memoria.borrar(otro)
    const archivo = memoria.ultimoBorrado()!.archivo
    const { rmSync } = await import('node:fs')
    rmSync(join(base, 'memoria', '_archivo', archivo))
    expect(memoria.recuperar()).toMatchObject({ ok: false })
    expect(memoria.ultimoBorrado()).toBeNull()
    expect(existsSync(join(base, 'memoria', `${otro}.md`))).toBe(false)
  })

  it('cambiar solo el texto (como el gestor por IPC) rehace el resumen automático; uno escrito a mano se respeta', () => {
    const { memoria, base } = crear()
    const r = memoria.guardarNota('Mi color favorito es el verde esmeralda')
    const id = r.ok ? r.id! : ''
    expect(memoria.actualizar(id, { cuerpo: 'Mi color favorito es el azul cobalto' }).ok).toBe(true)
    const archivo = readFileSync(join(base, 'memoria', `${id}.md`), 'utf8')
    expect(archivo).toContain('azul cobalto')
    expect(archivo).not.toContain('verde esmeralda')
    memoria.actualizar(id, { titulo: 'Color favorito' })
    memoria.actualizar(id, { cuerpo: 'Mi color favorito es el rojo' })
    expect(memoria.obtener(id)!.descripcion).toBe('Color favorito')
  })

  it('con la memoria desactivada, agregar no guarda y lo dice', async () => {
    const { usar, memoria } = crear()
    memoria.fijarActiva(false)
    expect(await usar('memoria_agregar', { texto: 'Algo' })).toMatch(/^No se guardó: la memoria está desactivada/)
  })
})
