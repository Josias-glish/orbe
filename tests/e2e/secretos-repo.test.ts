// E2E 10 (parte del repositorio): ningún token en texto plano en lo que está (o estaría) en git. Se recorren los
// archivos versionados y los nuevos sin ignorar (sin node_modules, out ni dist); de cada hallazgo solo se dice el
// archivo, la línea y el tipo de clave, nunca el valor. Los valores claramente de prueba («Prueba», «demo», el JWT
// de ejemplo de jwt.io…) se listan aparte y no hacen fallar la prueba.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buscarSecretos, describirHallazgo, type HallazgoSecreto } from './apoyo'

const raiz = resolve(__dirname, '../..')
const FUERA = /^(node_modules|out|dist|humo)\//
const MAX_BYTES = 2_000_000

function archivosDelRepositorio(): string[] {
  const salida = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: raiz, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return salida.split('\0').filter((a) => a && !FUERA.test(a))
}

describe('E2E 10: ningún token en texto plano en el repositorio', () => {
  it('ni claves de Anthropic, Meta, GitHub, Google, JWT, claves privadas, Supabase ni Groq', () => {
    const hallazgos: HallazgoSecreto[] = []
    for (const relativo of archivosDelRepositorio()) {
      const ruta = join(raiz, relativo)
      let contenido: Buffer
      try {
        if (statSync(ruta).size > MAX_BYTES) continue
        contenido = readFileSync(ruta)
      } catch {
        continue // borrado en el árbol de trabajo
      }
      if (contenido.includes(0)) continue // binario (imágenes, modelos 3D…)
      hallazgos.push(...buscarSecretos(contenido.toString('utf8'), relativo.replace(/\\/g, '/')))
    }
    const deVerdad = hallazgos.filter((h) => !h.dePrueba).map(describirHallazgo)
    const dePrueba = hallazgos.filter((h) => h.dePrueba).map(describirHallazgo)
    if (dePrueba.length > 0) console.info('[E2E 10] valores de prueba (permitidos):', dePrueba.join(' · '))
    expect(deVerdad, 'Hay algo con forma de clave en el repositorio (solo se dice dónde)').toEqual([])
  })
})
