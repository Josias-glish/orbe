// El router contra Haiku REAL por el CLI de Claude (gasta un poco de tu suscripción). Solo si lo pides:
//   PowerShell:  $env:ORBE_PRUEBA_REAL = '1'; npm test -- tests/integracion/router-real
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolverRutaCli } from '../../src/main/chat/proveedor-cli'
import { pedirHaiku } from '../../src/main/companero/voz'
import { crearRouter } from '../../src/main/router/router'

const activa = process.env['ORBE_PRUEBA_REAL'] === '1'

describe.skipIf(!activa)('router con Haiku real (B4)', () => {
  it('3 peticiones distintas → 3 modos distintos, clasificados por Haiku', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'orbe-router-'))
    // Sin el límite de 10 s de la app: la primera llamada del CLI puede tardar más en frío.
    const router = crearRouter({
      haiku: (sistema, mensaje) => pedirHaiku({ rutaCli: resolverRutaCli() ?? 'claude', cwd, sistema, mensaje }),
      limiteMs: 60_000
    })
    const casos: Array<[string, string]> = [
      ['Escríbele un mensaje a mi cliente diciéndole que el logo estará el viernes', 'escritura'],
      ['Arregla este error de TypeScript: Property "x" does not exist on type "{}"', 'programacion'],
      ['Recuérdame mañana a las 7 que tengo examen de química', 'productividad']
    ]
    const modos: string[] = []
    for (const [texto, esperado] of casos) {
      const d = await router(texto)
      console.log(texto, '→', d)
      expect(d.origen).toBe('haiku')
      expect(d.modo).toBe(esperado)
      modos.push(d.modo)
    }
    expect(new Set(modos).size).toBe(3)
  }, 240_000)
})
