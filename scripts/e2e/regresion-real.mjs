#!/usr/bin/env node
// E2E 11 · regresión con Orbe v2 de verdad (borrador v2, parte 7 · QA). Prueba MANUAL guiada: lo de siempre (leer la
// pantalla, abrir apps y webs, buscar) no puede ensayarse entero en el humo sin abrir cosas reales en el PC.
//
// Uso, con Orbe v2 abierto (`npm run dev` o el instalado):
//   node scripts/e2e/regresion-real.mjs [--datos <carpeta userData>]
// Por cada paso te dice qué escribirle a Orbe, esperas a que conteste y respondes s/n. Al final lee (solo lectura)
// las líneas nuevas de <userData>/router.log para ver qué modo eligió en cada una. No escribe nada en userData.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const args = process.argv.slice(2)
const i = args.indexOf('--datos')
const datos = i >= 0 ? args[i + 1] : join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'orbe')
const registro = join(datos, 'router.log')
const leer = () => (existsSync(registro) ? readFileSync(registro, 'utf8') : '')

const PASOS = [
  { pide: '¿Qué tengo abierto en la pantalla?', mira: 'describe lo que de verdad se ve (lectura de pantalla)' },
  { pide: 'Abre la calculadora', mira: 'se abre la Calculadora de Windows (abrir_aplicacion)' },
  { pide: 'Abre youtube.com', mira: 'se abre YouTube en el navegador (abrir_url, modo navegacion)' },
  { pide: 'Busca en internet cuándo es el próximo eclipse solar', mira: 'busca en la web y cita fuentes (buscar_web, modo investigacion)' },
  { pide: '¿Qué te conté sobre mí?', mira: 'usa la memoria (buscar_memoria) sin inventar' }
]

const rl = createInterface({ input: process.stdin, output: process.stdout })
const desde = leer().length
const resultados = []
console.log(`E2E 11 · regresión real. Registro del router: ${registro}${existsSync(registro) ? '' : ' (aún no existe)'}\n`)
for (const [n, p] of PASOS.entries()) {
  console.log(`${n + 1}. Escríbele a Orbe: «${p.pide}»\n   Debe: ${p.mira}`)
  const r = (await rl.question('   ¿Funcionó? (s/n): ')).trim().toLowerCase()
  resultados.push({ paso: p.pide, ok: r.startsWith('s') })
}
rl.close()

const lineas = leer().slice(desde).split(/\r?\n/).filter((l) => l.includes('[router]'))
console.log('\nDecisiones del router en esta prueba:')
for (const l of lineas) console.log(`  ${l.trim()}`)
if (lineas.length < PASOS.length) console.log(`  (solo ${lineas.length} de ${PASOS.length}: ¿Orbe v2 escribe router.log en ${datos}?)`)
const fallidos = resultados.filter((r) => !r.ok)
console.log(`\nE2E 11: ${fallidos.length === 0 ? 'OK' : `FALLA en ${fallidos.map((f) => `«${f.paso}»`).join(', ')}`}`)
process.exit(fallidos.length === 0 ? 0 : 1)
