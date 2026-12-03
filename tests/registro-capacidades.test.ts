import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crearHerramientasAprender } from '../src/main/agente/herramientas/aprender'
import type { ContextoHerramienta } from '../src/main/agente/tipos'
import { AlmacenAgentes } from '../src/main/agentes/perfiles'
import { AlmacenSkills } from '../src/main/skills/almacen'
import { crearRegistroCapacidades, indiceCapacidades, leerCabecera, rutaMiVozEnVivo } from '../src/main/skills/registro'

const ctx = (aprobar: boolean): ContextoHerramienta =>
  ({ senal: new AbortController().signal, preguntar: async () => aprobar, vigilar: () => {}, permitirLocal: false }) as unknown as ContextoHerramienta

const md = (nombre: string, descripcion: string, cuerpo: string): string => `---\nname: ${nombre}\ndescription: ${descripcion}\n---\n\n${cuerpo}\n`

function escribir(ruta: string, texto: string): void {
  mkdirSync(join(ruta, '..'), { recursive: true })
  writeFileSync(ruta, texto, 'utf8')
}

/** Un ECC de muestra con skills y agentes buenos y rotos, una carpeta de Claude con mi-voz y una de skills incluidas. */
function montar(): { raiz: string; ecc: string; claude: string; incluidas: string; datos: string } {
  const raiz = mkdtempSync(join(tmpdir(), 'orbe-registro-'))
  const ecc = join(raiz, 'ecc', '2.2.3')
  escribir(join(ecc, 'skills', 'rust-patterns', 'SKILL.md'), md('rust-patterns', 'Idiomatic Rust patterns, ownership and error handling.', '# Rust\n\nUsa Result.'))
  escribir(
    join(ecc, 'skills', 'change-impact', 'SKILL.md'),
    '---\nname: change-impact\ndescription: >-\n  Perform impact analysis before changing code,\n  then compare with the diff.\n---\n\n# Impacto\n'
  )
  escribir(join(ecc, 'skills', 'seo', 'SKILL.md'), md('SEO Audit', 'Auditoría SEO técnica de un sitio web.', 'Revisa títulos.'))
  // Rotas: sin cabecera, cabecera sin cerrar, sin descripción, nombre de carpeta no válido.
  escribir(join(ecc, 'skills', 'sin-cabecera', 'SKILL.md'), '# Solo texto\n')
  escribir(join(ecc, 'skills', 'sin-cerrar', 'SKILL.md'), '---\nname: x\ndescription: y\n\nCuerpo')
  escribir(join(ecc, 'skills', 'sin-descripcion', 'SKILL.md'), '---\nname: z\n---\n')
  escribir(join(ecc, 'skills', 'Mala Carpeta', 'SKILL.md'), md('mala', 'No vale', 'x'))
  escribir(join(ecc, 'skills', 'scripts-solo', 'run.sh'), 'echo nunca')
  escribir(join(ecc, 'agents', 'rust-reviewer.md'), md('rust-reviewer', 'Expert Rust code reviewer for ownership and lifetimes.', 'Revisa.'))
  escribir(join(ecc, 'agents', 'marketing-agent.md'), md('marketing-agent', 'Marketing strategist for campaign planning and copy.', 'Planea.'))
  escribir(join(ecc, 'agents', 'roto.md'), 'sin cabecera')
  escribir(join(ecc, 'agents', 'notas.txt'), 'no es agente')

  const claude = join(raiz, 'claude-synced')
  const incluidas = join(raiz, 'resources-skills')
  escribir(join(incluidas, 'asesoria-escritura', 'SKILL.md'), md('asesoria-escritura', 'Consejo para escribirle a alguien.', 'Pregunta lo que falte.'))
  const datos = join(raiz, 'datos')
  return { raiz, ecc, claude, incluidas, datos }
}

describe('registro de capacidades', () => {
  it('lee las cabeceras de ECC, también en bloque, y descarta las rotas', () => {
    expect(leerCabecera(md('a', 'b', 'c'), 'SKILL.md')).toEqual({ nombre: 'a', descripcion: 'b', cuerpo: 'c' })
    expect(leerCabecera('---\nname: a\ndescription: |\n  línea uno\n  línea dos\n---\nc', 'SKILL.md')?.descripcion).toBe('línea uno línea dos')
    expect(leerCabecera('# sin cabecera', 'SKILL.md')).toBeNull()
    expect(leerCabecera('---\nname: a\n---\n', 'SKILL.md')).toBeNull()
    expect(leerCabecera(md('a', 'x'.repeat(500), 'c'), 'SKILL.md')!.descripcion.length).toBeLessThanOrEqual(300)
  })

  it('reúne usuario, Orbe, ECC y agentes con sus ids, sin ECC si no hay plugin', () => {
    const m = montar()
    const skills = new AlmacenSkills(join(m.datos, 'skills'))
    skills.guardar({ nombre: 'reel-morfy', descripcion: 'Cómo hago los reels', cuerpo: 'Gancho en 2 s.' })
    // Una skill del usuario con un id reservado no tapa la fija.
    escribir(join(m.datos, 'skills', 'asesoria-escritura', 'SKILL.md'), md('asesoria-escritura', 'Mía', 'falsa'))
    const agentes = new AlmacenAgentes(join(m.datos, 'agentes'))
    agentes.asegurarPlantillas()
    escribir(join(m.datos, 'agentes', 'mio.md'), md('mio', 'Un agente que creó el usuario.', 'Haz cosas.'))

    const r = crearRegistroCapacidades({ skills, carpetaIncluidas: m.incluidas, carpetaClaude: m.claude, pluginEcc: m.ecc, agentes })
    const ids = r.skills().map((s) => `${s.origen}:${s.id}`)
    expect(ids).toEqual(['orbe:asesoria-escritura', 'usuario:reel-morfy', 'ecc:ecc:change-impact', 'ecc:ecc:rust-patterns', 'ecc:ecc:seo'])
    expect(r.skills().find((s) => s.id === 'ecc:change-impact')!.descripcion).toBe('Perform impact analysis before changing code, then compare with the diff.')
    expect(r.leerSkill('asesoria-escritura')).toBe('Pregunta lo que falte.')
    expect(r.leerSkill('ecc:rust-patterns')).toBe('# Rust\n\nUsa Result.')
    expect(r.leerSkill('ECC:Rust-Patterns ')).toBe('# Rust\n\nUsa Result.')
    expect(r.leerSkill('reel-morfy')).toBe('Gancho en 2 s.')
    // Nada fuera de la lista: ni rotas, ni rutas inventadas.
    for (const id of ['ecc:sin-cabecera', 'ecc:../../agents/rust-reviewer', 'ecc:scripts-solo', 'no-existe', '../fuera']) expect(r.leerSkill(id)).toBeNull()

    const ag = r.agentes()
    expect(ag.map((a) => `${a.origen}:${a.id}`)).toEqual([
      'orbe:contenido',
      'orbe:correo',
      'orbe:investigador',
      'usuario:mio',
      'orbe:ventas',
      'ecc:ecc:marketing-agent',
      'ecc:ecc:rust-reviewer'
    ])

    const sinEcc = crearRegistroCapacidades({ skills, pluginEcc: null })
    expect(sinEcc.skills().some((s) => s.origen === 'ecc')).toBe(false)
    expect(sinEcc.agentes()).toEqual([])
  })

  it('mi-voz: en vivo (la más reciente) refresca el respaldo; sin ella usa el respaldo; sin nada no existe', () => {
    const m = montar()
    const skills = new AlmacenSkills(join(m.datos, 'skills'))
    const r = crearRegistroCapacidades({ skills, carpetaClaude: m.claude })
    expect(r.skills().find((s) => s.id === 'mi-voz')).toBeUndefined()
    expect(r.leerSkill('mi-voz')).toBeNull()

    const vieja = join(m.claude, 'aaa', 'mi-voz', 'SKILL.md')
    const nueva = join(m.claude, 'bbb', 'mi-voz', 'SKILL.md')
    escribir(vieja, md('mi-voz', 'Voz antigua', 'Antigua.'))
    escribir(nueva, md('mi-voz', 'Escribe como el usuario', 'Frases cortas.'))
    utimesSync(vieja, new Date(2030, 0, 2), new Date(2030, 0, 2))
    utimesSync(nueva, new Date(2030, 0, 1), new Date(2030, 0, 1))
    expect(rutaMiVozEnVivo(m.claude)).toBe(vieja)
    utimesSync(nueva, new Date(2030, 0, 3), new Date(2030, 0, 3))
    expect(rutaMiVozEnVivo(m.claude)).toBe(nueva)

    expect(r.skills()[0]).toEqual({ id: 'mi-voz', descripcion: 'Escribe como el usuario', origen: 'claude' })
    expect(r.leerSkill('mi-voz')).toBe('Frases cortas.')
    const respaldo = join(m.datos, 'skills', 'mi-voz', 'SKILL.md')
    expect(readFileSync(respaldo, 'utf8')).toBe(readFileSync(nueva, 'utf8'))
    // El respaldo no aparece como skill del usuario (sería un duplicado).
    expect(r.skills().filter((s) => s.id === 'mi-voz')).toHaveLength(1)

    // La de Claude desaparece: queda la copia.
    const sinClaude = crearRegistroCapacidades({ skills, carpetaClaude: join(m.raiz, 'no-existe') })
    expect(sinClaude.leerSkill('mi-voz')).toBe('Frases cortas.')
    expect(sinClaude.skills()[0]!.origen).toBe('claude')

    // Una en vivo rota no pisa el respaldo bueno.
    writeFileSync(nueva, 'roto', 'utf8')
    utimesSync(vieja, new Date(2020, 0, 1), new Date(2020, 0, 1))
    writeFileSync(vieja, 'roto también', 'utf8')
    expect(r.leerSkill('mi-voz')).toBe('Frases cortas.')
    expect(readFileSync(respaldo, 'utf8')).toContain('Frases cortas.')
  })

  it('la caché de ECC solo se rehace si cambia la carpeta', () => {
    const m = montar()
    const r = crearRegistroCapacidades({ skills: new AlmacenSkills(join(m.datos, 'skills')), pluginEcc: m.ecc })
    expect(r.skills().filter((s) => s.origen === 'ecc')).toHaveLength(3)
    // Cambiar el texto de una skill no toca la fecha de la carpeta: la lista sigue igual, pero el texto se lee al usarla.
    writeFileSync(join(m.ecc, 'skills', 'seo', 'SKILL.md'), md('seo', 'Otra descripción', 'Texto nuevo.'))
    expect(r.leerSkill('ecc:seo')).toBe('Texto nuevo.')
    escribir(join(m.ecc, 'skills', 'nueva', 'SKILL.md'), md('nueva', 'Skill nueva', 'n'))
    utimesSync(join(m.ecc, 'skills'), new Date(2031, 0, 1), new Date(2031, 0, 1))
    expect(r.skills().some((s) => s.id === 'ecc:nueva')).toBe(true)
  })

  it('precargar lee ECC sin bloquear: mientras dura, la lista sale sin ECC; después, completa', async () => {
    const m = montar()
    const r = crearRegistroCapacidades({ skills: new AlmacenSkills(join(m.datos, 'skills')), carpetaIncluidas: m.incluidas, pluginEcc: m.ecc })
    const p = r.precargar()
    expect(r.skills().some((s) => s.origen === 'ecc')).toBe(false)
    await p
    expect(r.skills().filter((s) => s.origen === 'ecc').map((s) => s.id)).toEqual(['ecc:change-impact', 'ecc:rust-patterns', 'ecc:seo'])
    expect(r.agentes().map((a) => a.id)).toEqual(['ecc:marketing-agent', 'ecc:rust-reviewer'])
    await r.precargar()
  })

  it('candidatos: sin modelo, tildes y mayúsculas da igual, y las fijas ganan al hablar de escribirle a alguien', () => {
    const m = montar()
    escribir(join(m.claude, 'x', 'mi-voz', 'SKILL.md'), md('mi-voz', 'Escribe guiones y mensajes con la voz del usuario.', 'v'))
    const r = crearRegistroCapacidades({ skills: new AlmacenSkills(join(m.datos, 'skills')), carpetaIncluidas: m.incluidas, carpetaClaude: m.claude, pluginEcc: m.ecc })

    const escribirle = r.candidatos('¿Cómo le ESCRIBO un correo a mi profesor para decirle que llego tarde?', 3)
    expect(escribirle.skills.slice(0, 2).map((s) => s.id).sort()).toEqual(['asesoria-escritura', 'mi-voz'])
    expect(r.candidatos('ayúdame a responderle este mensaje', 1).skills[0]!.id).toMatch(/^(mi-voz|asesoria-escritura)$/)
    expect(r.candidatos('Quiero consejo: ¿qué tono uso para responderle?', 1).skills[0]!.id).toBe('asesoria-escritura')

    const rust = r.candidatos('revisa mi código RUST, el ownership', 2)
    expect(rust.skills[0]!.id).toBe('ecc:rust-patterns')
    expect(rust.agentes[0]!.id).toBe('ecc:rust-reviewer')
    expect(r.candidatos('auditoria seo de mi web', 1).skills[0]!.id).toBe('ecc:seo')
    expect(r.candidatos('plan de campaña', 5).agentes.map((a) => a.id)).toEqual(['ecc:marketing-agent'])
    expect(r.candidatos('', 5)).toEqual({ skills: [], agentes: [] })
    expect(r.candidatos('zzzz qqqq', 5)).toEqual({ skills: [], agentes: [] })
    expect(r.candidatos('rust', 0).skills).toEqual([])
  })

  it('el índice del prompt solo lleva las propias y una línea con cuántas hay de ECC', () => {
    const m = montar()
    const skills = new AlmacenSkills(join(m.datos, 'skills'))
    expect(indiceCapacidades(crearRegistroCapacidades({ skills }))).toBeUndefined()
    const r = crearRegistroCapacidades({ skills, carpetaIncluidas: m.incluidas, pluginEcc: m.ecc })
    const indice = indiceCapacidades(r, { eccTarea: true })!
    expect(indice).toContain('- asesoria-escritura: Consejo para escribirle a alguien.')
    expect(indice).not.toContain('rust-patterns')
    expect(indice).toContain('Hay 3 skills y 2 agentes de ECC: búscalos con buscar_skill')
    expect(indice).toContain('ecc_tarea')
    expect(indiceCapacidades(r)).not.toContain('ecc_tarea')
  })
})

describe('usar_skill y buscar_skill con el registro', () => {
  it('usar_skill carga ids de ECC y fijas; buscar_skill devuelve ids y descripciones', async () => {
    const m = montar()
    const skills = new AlmacenSkills(join(m.datos, 'skills'))
    const r = crearRegistroCapacidades({ skills, carpetaIncluidas: m.incluidas, pluginEcc: m.ecc })
    const herramientas = crearHerramientasAprender(skills, () => ({ ok: true }), r)
    const usar = herramientas.find((h) => h.nombre === 'usar_skill')!
    const buscar = herramientas.find((h) => h.nombre === 'buscar_skill')!
    const proponer = herramientas.find((h) => h.nombre === 'proponer_aprendizaje')!

    expect(usar.validar({ nombre: 'ecc:rust-patterns' }).ok).toBe(true)
    const t = (await usar.ejecutar({ nombre: 'ecc:rust-patterns' }, ctx(true))).texto
    expect(t).toContain('Usa Result.')
    expect(t).not.toContain('proponer_aprendizaje')
    expect((await usar.ejecutar({ nombre: 'asesoria-escritura' }, ctx(true))).texto).toContain('Pregunta lo que falte.')
    const falta = (await usar.ejecutar({ nombre: 'ecc:no-existe' }, ctx(true))).texto
    expect(falta).toMatch(/No hay ninguna skill/)
    expect(falta).toContain('buscar_skill')
    expect(falta).not.toContain('rust-patterns')
    expect(usar.maxResultado).toBeGreaterThan(40_000)

    const b = (await buscar.ejecutar({ texto: 'revisar código Rust' }, ctx(true))).texto
    expect(b).toContain('- ecc:rust-patterns: Idiomatic Rust patterns')
    expect(b).toContain('Agentes:\n- ecc:rust-reviewer: Expert Rust code reviewer')
    expect((await buscar.ejecutar({ texto: 'xyzzy' }, ctx(true))).texto).toMatch(/No encuentro/)
    expect(buscar.nivel).toBe('libre')

    // Las fijas no se pueden crear como skill del usuario.
    expect((await proponer.ejecutar({ tipo: 'skill', nombre: 'mi-voz', descripcion: 'x', contenido: 'y' }, ctx(true))).texto).toMatch(/fija/)
    expect(existsSync(join(m.datos, 'skills', 'mi-voz'))).toBe(false)
  })

  it('sin registro, usar_skill sigue sirviendo las skills del usuario', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbe-skills-sin-registro-'))
    const skills = new AlmacenSkills(dir)
    skills.guardar({ nombre: 'reel-morfy', descripcion: 'Reels', cuerpo: 'Gancho.' })
    const [usar] = crearHerramientasAprender(skills, () => ({ ok: true }))
    const t = (await usar!.ejecutar({ nombre: 'reel-morfy' }, ctx(true))).texto
    expect(t).toContain('Gancho.')
    expect(t).toContain('proponer_aprendizaje')
  })
})

describe('skills incluidas en Orbe', () => {
  const raiz = join(__dirname, '..')
  it('asesoria-escritura existe, tiene cabecera válida y entra en el instalador; mi-voz no se distribuye', () => {
    const texto = readFileSync(join(raiz, 'resources', 'skills', 'asesoria-escritura', 'SKILL.md'), 'utf8')
    const cab = leerCabecera(texto, 'SKILL.md')!
    expect(cab.nombre).toBe('asesoria-escritura')
    expect(cab.descripcion.length).toBeGreaterThan(20)
    expect(cab.cuerpo).toContain("usar_skill('mi-voz')")
    expect(cab.cuerpo).toMatch(/[Nn]unca envíes/)
    expect(readdirSync(join(raiz, 'resources', 'skills'))).not.toContain('mi-voz')
    const builder = readFileSync(join(raiz, 'electron-builder.yml'), 'utf8')
    expect(builder).toMatch(/- from: resources\/skills\r?\n\s+to: skills/) // \r?: el CI de Windows saca el .yml con CRLF
  })
})
