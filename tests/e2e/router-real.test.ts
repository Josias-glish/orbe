/**
 * E2E 4 y 5 contra Haiku de verdad (y E2E 3 con el modelo real): lanza `electron . --smoke --real --solo-router`, que
 * manda las tres peticiones de PETICIONES_MODOS, la de la asesoría y «¿Qué puedes hacer?», y lee humo/informe-real.json.
 *
 * Gasta unos céntimos del plan de Claude: solo corre con ORBE_PRUEBA_REAL=1.
 *   ORBE_PRUEBA_REAL=1 npx vitest run tests/e2e/router-real
 * Construye antes (`electron-vite build`) salvo que ORBE_SIN_BUILD=1.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PETICIONES_MODOS, esModo, leerRegistroRouter } from './apoyo'

const raiz = join(__dirname, '..', '..')
const real = process.env['ORBE_PRUEBA_REAL'] === '1'

describe.skipIf(!real)('router con Haiku (E2E 4 y 5 reales)', () => {
  it('tres peticiones → tres modos distintos decididos por Haiku, y la asesoría carga su skill', () => {
    const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
    if (process.env['ORBE_SIN_BUILD'] !== '1') execFileSync(npx, ['electron-vite', 'build'], { cwd: raiz, stdio: 'inherit', shell: true })
    const r = spawnSync(npx, ['electron', '.', '--smoke', '--real', '--solo-router'], { cwd: raiz, stdio: 'inherit', shell: true, timeout: 15 * 60_000 })
    expect(r.error, 'no se pudo lanzar Electron').toBeUndefined()

    const informe = JSON.parse(readFileSync(join(raiz, 'humo', 'informe-real.json'), 'utf8')) as {
      fallos: string[]
      e2e4?: Array<{ esperado: string; registro: string | null }>
      e2e5?: { registro: string | null }
    }
    const decisiones = (informe.e2e4 ?? []).map((t) => leerRegistroRouter(t.registro ?? '')[0])
    const modos = decisiones.map((d) => d?.modo ?? '')
    expect(decisiones, 'una línea [router] por petición').toHaveLength(PETICIONES_MODOS.length)
    expect(modos.every(esModo), `modos válidos: ${modos.join(', ')}`).toBe(true)
    expect(new Set(modos).size, `modos distintos: ${modos.join(', ')}`).toBe(3)
    expect(decisiones.map((d) => d?.origen)).toEqual(['haiku', 'haiku', 'haiku'])
    expect(leerRegistroRouter(informe.e2e5?.registro ?? '')[0]?.skill).toBe('asesoria-escritura')
    // El resto de fallos E2E del informe real (etiqueta, AvisoModo, inventario), con su nombre «E2E n: …».
    expect(informe.fallos.filter((f) => f.startsWith('E2E'))).toEqual([])
  })
})
