import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RegistroCapacidades } from '../src/shared/capacidades'
import { crearHerramientaInventario } from '../src/main/agente/herramientas/inventario'
import { RegistroHerramientas } from '../src/main/agente/registro'
import { definirHerramienta, type Herramienta } from '../src/main/agente/tipos'
import { crearEsquema, crearValidador } from '../src/main/agente/validacion'
import { escribirInventario, generarInventario, resumenInventario, textoCapacidades } from '../src/main/inventario'

const falsa = (nombre: string): Herramienta =>
  definirHerramienta<Record<string, never>>({
    nombre,
    descripcion: `Hace ${nombre}`,
    esquema: crearEsquema({}),
    nivel: 'libre',
    validar: crearValidador<Record<string, never>>({}),
    describir: () => nombre,
    ejecutar: async () => ({ texto: 'ok' })
  })

const capacidades: RegistroCapacidades = {
  skills: () => [{ id: 'mi-voz', descripcion: 'Escribe como el usuario', origen: 'orbe' }],
  agentes: () => [{ id: 'ecc:planner', descripcion: 'Planifica', origen: 'ecc' }],
  leerSkill: () => null,
  candidatos: () => ({ skills: [], agentes: [] })
}

function inventario() {
  return generarInventario({
    version: '2.0.0',
    registro: new RegistroHerramientas([falsa('abrir_url'), falsa('abrir_aplicacion'), falsa('gmail_buscar'), falsa('usar_skill')]),
    capacidades,
    conectores: () => [
      { id: 'gmail', nombre: 'Gmail', visible: true, configurado: true },
      { id: 'supabase', nombre: 'Supabase', visible: false, configurado: false }
    ],
    activas: { pantalla: true, voz: true, vision: false },
    ahora: () => new Date('2026-11-22T10:00:00Z')
  })
}

describe('inventario (B3)', () => {
  it('sale del registro, las skills, los conectores y lo activo', () => {
    const inv = inventario()
    expect(inv.generado).toBe('2026-11-22T10:00:00.000Z')
    expect(inv.version).toBe('2.0.0')
    expect(inv.modos.map((m) => m.id)).toEqual(['general', 'productividad', 'escritura', 'investigacion', 'programacion', 'navegacion'])
    expect(inv.herramientas).toContainEqual({ nombre: 'gmail_buscar', descripcion: 'Hace gmail_buscar' })
    expect(inv.skills.map((s) => s.id)).toEqual(['mi-voz'])
    expect(inv.agentes.map((a) => a.id)).toEqual(['ecc:planner'])
    expect(inv.capacidades).toEqual(expect.arrayContaining(['Abrir webs', 'Abrir aplicaciones de tu PC', 'Gmail: buscar, leer y preparar borradores']))
    expect(inv.capacidades.some((c) => c.startsWith('Leer tu pantalla'))).toBe(true)
    expect(inv.capacidades.some((c) => c.startsWith('Visión'))).toBe(false)
  })

  it('se escribe en inventario.json', () => {
    const ruta = join(mkdtempSync(join(tmpdir(), 'orbe-inv-')), 'sub', 'inventario.json')
    escribirInventario(ruta, inventario())
    expect(JSON.parse(readFileSync(ruta, 'utf8'))).toMatchObject({ version: '2.0.0', conectores: [{ id: 'gmail' }, { id: 'supabase' }] })
  })

  it('el texto de capacidades solo enseña los conectores visibles', () => {
    const t = textoCapacidades(inventario())
    expect(t).toContain('Orbe 2.0.0')
    expect(t).toContain('- Abrir webs')
    expect(t).toContain('Gmail (conectado)')
    expect(t).not.toContain('Supabase')
    expect(t).toMatch(/6 modos/)
  })

  it('inventario_orbe es libre y devuelve el resumen', async () => {
    const inv = inventario()
    const h = crearHerramientaInventario(() => inv)
    expect(h.nivel).toBe('libre')
    expect(h.accion).toBeUndefined()
    const r = await h.ejecutar({}, {} as never)
    expect(r.texto).toBe(resumenInventario(inv))
    expect(r.texto).toContain('Herramientas: abrir_url')
    expect((await crearHerramientaInventario(() => null).ejecutar({}, {} as never)).texto).toMatch(/aún no está listo/)
  })
})
