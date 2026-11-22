import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buscarClaves } from '../src/main/cofre/patrones'

/**
 * D15: ninguna clave real en el repositorio. Recorre lo que git ve (lo guardado y lo nuevo sin ignorar: el `.env` y el
 * cofre de tu equipo no cuentan, ya están en .gitignore) y falla si encuentra algo con forma de clave. El informe da
 * solo archivo, línea y tipo, nunca el valor. Las claves de prueba evidentes («…abcdef…», «…Humo…») se dejan pasar.
 */
const RAIZ = join(__dirname, '..')
const FUERA = /(^|\/)(node_modules|out|dist|\.git)(\/|$)/

function archivosDelRepositorio(): string[] {
  try {
    const salida = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return salida.split('\0').filter((f) => f && !FUERA.test(f))
  } catch {
    // Sin git (copia descargada en zip): se recorre la carpeta entera menos lo de fuera.
    const lista: string[] = []
    const recorrer = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const ruta = join(dir, n)
        const rel = relative(RAIZ, ruta).replace(/\\/g, '/')
        if (FUERA.test(rel)) continue
        if (statSync(ruta).isDirectory()) recorrer(ruta)
        else lista.push(rel)
      }
    }
    recorrer(RAIZ)
    return lista
  }
}

describe('repositorio sin claves', () => {
  it('ningún archivo contiene algo con forma de clave real', () => {
    const hallazgos: string[] = []
    const archivos = archivosDelRepositorio()
    expect(archivos.length).toBeGreaterThan(50)
    for (const rel of archivos) {
      let datos: Buffer
      try {
        datos = readFileSync(join(RAIZ, rel))
      } catch {
        continue // borrado del disco pero aún en el índice
      }
      // Binarios (imágenes, modelos 3D) y archivos enormes: no son texto que alguien pegue.
      if (datos.length > 5_000_000 || datos.subarray(0, 8000).includes(0)) continue
      for (const h of buscarClaves(datos.toString('utf8'))) hallazgos.push(`${rel}:${h.linea} · ${h.tipo}`)
    }
    expect(hallazgos, `Hay claves en el repositorio (quítalas y revócalas):\n${hallazgos.join('\n')}`).toEqual([])
  }, 120_000) // recorre todo el árbol: con el equipo cargado tarda más que los 5 s por defecto
})
