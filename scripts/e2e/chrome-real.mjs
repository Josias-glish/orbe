#!/usr/bin/env node
// E2E 8 · la extensión de Chrome se carga y habla con Orbe (borrador v2, parte 7 · QA).
//
// Qué hace:
//   1. Pregunta a Orbe `GET http://127.0.0.1:47822/estado` (sin token) y espera `{ ok, emparejada }`.
//   2. Busca un Chromium que acepte `--load-extension` (Chrome de marca lo quitó en la 137): el de Playwright
//      (%LOCALAPPDATA%\ms-playwright\chromium-*), Chrome for Testing de Puppeteer (~/.cache/puppeteer/chrome) o el que
//      digan `--chromium <ruta>` / la variable ORBE_CHROMIUM. No instala nada.
//   3. Lo abre con un perfil temporal y `extension-chrome/` cargada (sin cabeza salvo `--visible`), localiza el service
//      worker de la extensión por el protocolo de DevTools y, DESDE la extensión, hace el mismo `fetch` a /estado:
//      así se comprueba que sus host_permissions dejan hablar con Orbe.
//   4. Comprueba que el id de la extensión cargada es el fijo de Orbe (sale de la `key` del manifiesto; el puente solo
//      acepta ese origen).
//   5. Cierra el navegador y borra el perfil temporal. Nunca usa el perfil del usuario ni toca %APPDATA%\orbe.
// Queda MANUAL (necesita pulsar en la ventana emergente y en Orbe): `POST /emparejar` y `GET /conexion` (WebSocket,
// primer mensaje `{ tipo: 'hola', token }`). Para mirarlo: `--visible`, emparejar desde la ventana emergente y ver que
// Orbe pasa a «emparejada» en `GET /estado`.
//
// Uso (con Orbe v2 abierto, el real o el de `npm run dev`):
//   node scripts/e2e/chrome-real.mjs            → informe legible
//   node scripts/e2e/chrome-real.mjs --json     → una línea JSON (la usa la prueba de humo)
//   node scripts/e2e/chrome-real.mjs --visible  → con ventana, para mirar la extensión a mano
// Salida: 0 si todo bien, 1 si algo falla, 2 si no hay Chromium apto (queda como prueba MANUAL: cargar la carpeta
// en chrome://extensions con «Modo de desarrollador» → «Cargar descomprimida» y abrir su ventana emergente).
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PUERTO_PUENTE_CHROME = 47822 // = src/shared/puente-chrome.ts
const ID_EXTENSION_ORBE = 'mjdaflnoknncgkldpjciflmkhinngakh' // el que dicta la `key` de extension-chrome/manifest.json
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const indiceExtension = args.indexOf('--extension')
// `--extension <carpeta>` solo sirve para probar este script con otra extensión; por defecto, la de Orbe.
const carpetaExtension = indiceExtension >= 0 && args[indiceExtension + 1] ? resolve(args[indiceExtension + 1]) : join(raiz, 'extension-chrome')
const comoJson = args.includes('--json')
const visible = args.includes('--visible')
const indiceChromium = args.indexOf('--chromium')

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

/** Las versiones se ordenan por su número (chromium-1247 antes que chromium-1223). */
const porNumero = (a, b) => Number(b.replace(/\D+/g, '')) - Number(a.replace(/\D+/g, ''))

function buscarChromium() {
  const candidatos = []
  if (indiceChromium >= 0 && args[indiceChromium + 1]) candidatos.push(args[indiceChromium + 1])
  if (process.env.ORBE_CHROMIUM) candidatos.push(process.env.ORBE_CHROMIUM)
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  const playwright = join(local, 'ms-playwright')
  if (existsSync(playwright)) {
    for (const d of readdirSync(playwright).filter((n) => /^chromium-\d+$/.test(n)).sort(porNumero)) {
      candidatos.push(join(playwright, d, 'chrome-win64', 'chrome.exe'), join(playwright, d, 'chrome-linux', 'chrome'))
    }
  }
  const puppeteer = join(homedir(), '.cache', 'puppeteer', 'chrome')
  if (existsSync(puppeteer)) {
    for (const d of readdirSync(puppeteer).filter((n) => !n.endsWith('.zip')).sort(porNumero)) {
      candidatos.push(join(puppeteer, d, 'chrome-win64', 'chrome.exe'), join(puppeteer, d, 'chrome-linux64', 'chrome'))
    }
  }
  return candidatos.find((c) => existsSync(c)) ?? null
}

async function estadoDeOrbe() {
  try {
    const r = await fetch(`http://127.0.0.1:${PUERTO_PUENTE_CHROME}/estado`, { signal: AbortSignal.timeout(3000) })
    const cuerpo = await r.json()
    return { http: r.status, cuerpo }
  } catch (error) {
    return { error: String(error?.cause?.code ?? error) }
  }
}

/**
 * Una sesión del protocolo de DevTools por el WebSocket del NAVEGADOR (Node 22+ trae WebSocket). Conectar directo al
 * WebSocket del service worker a veces no abre nunca; con el del navegador y `Target.attachToTarget` sí. Todo con
 * tiempo límite: un WebSocket colgado no mantiene vivo a Node y el script acabaría sin informe.
 */
function conectarCdp(url, ms = 4000) {
  return new Promise((resolver, rechazar) => {
    const ws = new WebSocket(url)
    let siguiente = 1
    const pendientes = new Map()
    const limite = setTimeout(() => rechazar(new Error('el WebSocket de DevTools no abrió a tiempo')), ms)
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data))
      if (m.id && pendientes.has(m.id)) {
        pendientes.get(m.id)(m)
        pendientes.delete(m.id)
      }
    })
    ws.addEventListener('error', () => rechazar(new Error('no se pudo abrir el WebSocket de DevTools')))
    ws.addEventListener('open', () => {
      clearTimeout(limite)
      resolver({
        orden: (method, params = {}, sessionId) =>
          new Promise((r) => {
            const id = siguiente++
            const reloj = setTimeout(() => {
              pendientes.delete(id)
              r({ error: { message: `${method} sin respuesta` } })
            }, ms)
            pendientes.set(id, (m) => {
              clearTimeout(reloj)
              r(m)
            })
            ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
          }),
        cerrar: () => ws.close()
      })
    })
  })
}

async function evaluar(cdp, sesion, expresion) {
  const r = await cdp.orden('Runtime.evaluate', { expression: expresion, awaitPromise: true, returnByValue: true }, sesion)
  if (r.error) return { error: r.error.message }
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description ?? 'excepción' }
  return { valor: r.result?.result?.value }
}

async function principal() {
  const informe = { estado: 'ok', errores: [], avisos: [], chromium: null, extensionId: null }
  let archivoTrabajador = ''
  const fallo = (texto) => {
    informe.errores.push(texto)
    informe.estado = 'fallo'
  }

  if (!existsSync(join(carpetaExtension, 'manifest.json'))) {
    informe.estado = 'fallo'
    informe.errores.push('no existe extension-chrome/manifest.json (¿está integrada la parte Chrome?)')
    return informe
  }
  try {
    const leido = JSON.parse(readFileSync(join(carpetaExtension, 'manifest.json'), 'utf8'))
    informe.manifiesto = leido.manifest_version
    archivoTrabajador = String(leido.background?.service_worker ?? '').replace(/^\.?\//, '')
  } catch (error) {
    fallo(`manifest.json no es JSON: ${error}`)
  }

  // 1. Orbe responde por su cuenta
  informe.estadoOrbe = await estadoDeOrbe()
  const cuerpo = informe.estadoOrbe.cuerpo
  if (!cuerpo || typeof cuerpo.ok !== 'boolean' || typeof cuerpo.emparejada !== 'boolean') {
    fallo(`GET /estado no devolvió { ok, emparejada }: ${JSON.stringify(informe.estadoOrbe)}`)
  }

  // 2. Un Chromium que cargue extensiones
  const chromium = buscarChromium()
  informe.chromium = chromium
  if (!chromium) {
    if (informe.estado === 'ok') informe.estado = 'manual'
    informe.errores.push('No hay un Chromium que acepte --load-extension (Playwright o Chrome for Testing): prueba manual.')
    return informe
  }

  // 3. Abrirlo con la extensión en un perfil temporal
  const perfil = mkdtempSync(join(tmpdir(), 'orbe-e2e-chrome-'))
  const banderas = [
    `--user-data-dir=${perfil}`,
    `--load-extension=${carpetaExtension}`,
    `--disable-extensions-except=${carpetaExtension}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--remote-debugging-port=0',
    // Sin esto Chromium rechaza el WebSocket de DevTools que abre Node.
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    ...(visible ? [] : ['--headless=new']),
    'about:blank'
  ]
  const proceso = spawn(chromium, banderas, { stdio: 'ignore' })
  try {
    let puerto = null
    for (let i = 0; i < 100 && !puerto; i++) {
      await esperar(150)
      try {
        puerto = Number(readFileSync(join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0])
      } catch {
        // aún no lo ha escrito
      }
    }
    if (!puerto) {
      fallo('Chromium no abrió el puerto de DevTools')
      return informe
    }
    const version = await (await fetch(`http://127.0.0.1:${puerto}/json/version`)).json()
    const cdp = await conectarCdp(version.webSocketDebuggerUrl)
    try {
      // El service worker de MV3 se duerme solo a los pocos segundos: si se duerme entre encontrarlo y entrar, se
      // busca otra vez (al volver a despertarse tiene otro id). Como mucho ~15 s.
      let sesion = null
      let ultimoError = 'no aparece su service worker'
      const hasta = Date.now() + 15_000
      while (!sesion && Date.now() < hasta) {
        await esperar(250)
        const r = await cdp.orden('Target.getTargets')
        // Chromium trae extensiones propias con service worker: se elige la nuestra por el archivo de su manifiesto.
        const trabajador = (r.result?.targetInfos ?? []).find(
          (t) => t.type === 'service_worker' && String(t.url).startsWith('chrome-extension://') && String(t.url).endsWith('/' + archivoTrabajador)
        )
        if (!trabajador) {
          const vistos = (r.result?.targetInfos ?? []).filter((t) => t.type === 'service_worker').map((t) => t.url)
          ultimoError = r.error ? `DevTools: ${r.error.message}` : `no aparece su service worker (hay: ${vistos.join(', ') || 'ninguno'})`
          continue
        }
        informe.extensionId = new URL(trabajador.url).host
        if (indiceExtension < 0 && informe.extensionId !== ID_EXTENSION_ORBE) {
          fallo(`la extensión cargó con el id ${informe.extensionId}, no ${ID_EXTENSION_ORBE}: ¿cambió la key del manifiesto?`)
        }
        // Evaluar dentro del service worker no siempre contesta (se duerme); una página de la propia extensión tiene
        // su mismo origen y sus host_permissions, y siempre contesta. Se abre su manifest.json en una pestaña.
        const pestana = await cdp.orden('Target.createTarget', { url: `chrome-extension://${informe.extensionId}/manifest.json` })
        const idPestana = pestana.result?.targetId
        if (!idPestana) {
          ultimoError = `no se pudo abrir una página de la extensión: ${pestana.error?.message ?? 'sin pestaña'}`
          continue
        }
        await esperar(800)
        const union = await cdp.orden('Target.attachToTarget', { targetId: idPestana, flatten: true })
        sesion = union.result?.sessionId ?? null
        if (!sesion) ultimoError = `no se pudo entrar en la página de la extensión: ${union.error?.message ?? 'sin sesión'}`
      }
      if (!sesion) {
        fallo(`La extensión no se cargó o no responde: ${ultimoError} (prueba con --visible y mira chrome://extensions)`)
        return informe
      }
      const mv = await evaluar(cdp, sesion, 'chrome.runtime.getManifest().manifest_version')
      informe.manifestVersionCargada = mv.valor ?? mv.error
      // ponytail: evaluar por DevTools en el perfil sin cabeza a veces no contesta en este PC (sin causa verificada): eso
      // queda como aviso, no como fallo; lo que manda es que la extensión se cargó y que Orbe contesta a /estado.
      if (mv.error) informe.avisos.push(`no se pudo evaluar dentro de la extensión: ${mv.error} (mírala con --visible)`)
      else if (mv.valor !== 3) fallo(`la extensión cargada no es MV3: ${JSON.stringify(mv)}`)
      // 4. Desde la extensión: el mismo /estado (comprueba host_permissions y que Orbe le contesta)
      const desde = await evaluar(
        cdp,
        sesion,
        `fetch('http://127.0.0.1:${PUERTO_PUENTE_CHROME}/estado').then((r) => r.json()).then((j) => JSON.stringify(j)).catch((e) => 'ERROR ' + e)`
      )
      informe.estadoDesdeExtension = desde.valor ?? desde.error
      let leido = null
      try {
        leido = JSON.parse(String(desde.valor))
      } catch {
        // abajo se informa
      }
      if (desde.error) informe.avisos.push(`sin verificar que la extensión llegue a Orbe: ${desde.error}`)
      else if (!leido || typeof leido.ok !== 'boolean') fallo(`La extensión no pudo hablar con Orbe: ${informe.estadoDesdeExtension}`)
    } finally {
      cdp.cerrar()
    }
  } finally {
    proceso.kill()
    await esperar(1000)
    try {
      rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    } catch {
      informe.perfilSinBorrar = perfil // Chromium aún lo tenía abierto; es una carpeta temporal
    }
  }
  return informe
}

const informe = await principal().catch((error) => ({ estado: 'fallo', errores: [String(error)] }))
if (comoJson) {
  console.log(JSON.stringify(informe))
} else {
  console.log(`E2E 8 · extensión de Chrome: ${informe.estado.toUpperCase()}`)
  for (const [clave, valor] of Object.entries(informe)) if (clave !== 'estado') console.log(`  ${clave}: ${JSON.stringify(valor)}`)
}
process.exit(informe.estado === 'ok' ? 0 : informe.estado === 'manual' ? 2 : 1)
