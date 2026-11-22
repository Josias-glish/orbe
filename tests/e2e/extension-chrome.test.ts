// E2E 8 (parte estática): la extensión de Chrome de `extension-chrome/` es Manifest V3, nombra solo archivos que
// existen, puede hablar con Orbe en 127.0.0.1 y lleva su propia lista de sitios bloqueados (decisión del usuario:
// lo bloqueado se rechaza siempre, también en la extensión). Hasta que la parte Chrome se integre, la carpeta no existe
// en esta rama y la prueba se salta (describe.skipIf). La carga real en Chromium está en scripts/e2e/chrome-real.mjs.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DOMINIOS_BLOQUEADOS_CHROME, PUERTO_PUENTE_CHROME } from '../../src/shared/puente-chrome'
import { buscarSecretos, erroresManifiesto } from './apoyo'

const carpeta = resolve(__dirname, '../../extension-chrome')
const rutaManifiesto = join(carpeta, 'manifest.json')
const hayExtension = existsSync(rutaManifiesto)

/** Todo el texto de la extensión (js, html, json), para buscar lo que deba llevar dentro. */
function textosExtension(dir = carpeta): Array<{ ruta: string; texto: string }> {
  const salida: Array<{ ruta: string; texto: string }> = []
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) salida.push(...textosExtension(ruta))
    else if (/\.(m?js|html|json)$/i.test(nombre)) salida.push({ ruta: ruta.slice(carpeta.length + 1), texto: readFileSync(ruta, 'utf8') })
  }
  return salida
}

describe.skipIf(!hayExtension)('E2E 8: la extensión de Chrome (MV3)', () => {
  it('el manifiesto es MV3 válido y todo lo que nombra existe', () => {
    const manifiesto = JSON.parse(readFileSync(rutaManifiesto, 'utf8')) as unknown
    expect(erroresManifiesto(manifiesto, (r) => existsSync(join(carpeta, r)))).toEqual([])
  })

  it('habla con Orbe en 127.0.0.1 y en el puerto del contrato', () => {
    const todo = textosExtension().map((t) => t.texto).join('\n')
    expect(todo).toMatch(/127\.0\.0\.1|localhost/)
    expect(todo).toContain(String(PUERTO_PUENTE_CHROME))
  })

  it('lleva la lista de sitios bloqueados (Meta, cuentas de Google y bancos)', () => {
    const todo = textosExtension().map((t) => t.texto).join('\n')
    const faltan = DOMINIOS_BLOQUEADOS_CHROME.filter((d) => !todo.includes(d))
    expect(faltan).toEqual([])
  })

  it('no carga código remoto ni lleva claves', () => {
    for (const { ruta, texto } of textosExtension()) {
      expect(texto, `${ruta} carga un script remoto`).not.toMatch(/<script[^>]+src=["']https?:/i)
      expect(texto, `${ruta} usa eval`).not.toMatch(/\beval\(|new Function\(/)
      expect(buscarSecretos(texto, ruta).filter((h) => !h.dePrueba), `${ruta} tiene algo con forma de clave`).toEqual([])
    }
  })
})
