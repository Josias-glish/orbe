import { app, dialog, ipcMain, screen } from 'electron'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { CANALES, type CalibracionModelo, type RecursosPersonaje, type ResultadoDiseno3d } from '../shared/tipos'
import type { Config } from './entorno'
import type { VentanaOrbe } from './ventana'
import { Vigia } from './vigia'

/** Cada cuánto se mira dónde está el cursor (para que el personaje lo siga con los ojos). */
const INTERVALO_CURSOR_MS = 90
/** Un .riv razonable pesa unos KB o pocos MB. */
const RIVE_MAX_BYTES = 20 * 1024 * 1024

/** El motor de Rive (WebAssembly) va dentro de la aplicación: nunca se descarga de internet. */
function rutaWasmRive(): string {
  return join(app.getAppPath(), 'node_modules', '@rive-app', 'canvas', 'rive.wasm')
}

/** Un modelo 3D razonable para la esquina pesa de cientos de KB a pocos MB. */
const MODELO_MAX_BYTES = 64 * 1024 * 1024

/** El conejo que trae Orbe (resources/personaje), dentro o fuera del instalador. */
export function rutaModeloIncluido(): string {
  return app.isPackaged ? join(process.resourcesPath, 'personaje', 'conejo.glb') : join(app.getAppPath(), 'resources', 'personaje', 'conejo.glb')
}

/**
 * ¿Sirve este archivo como figura? Un .glb (binario, cabecera «glTF» versión 2) o un .gltf de texto que lo lleve todo
 * dentro (buffers e imágenes como data:): uno que apunte a archivos aparte no se vería al copiarlo solo.
 * Devuelve el motivo si no sirve, o null si sirve.
 */
export function motivoDisenoNoValido(nombre: string, datos: Uint8Array): string | null {
  const ext = extname(nombre).toLowerCase()
  if (ext !== '.glb' && ext !== '.gltf') return 'El diseño tiene que ser un archivo .glb o .gltf.'
  if (datos.length > MODELO_MAX_BYTES) return 'El diseño pesa más de 64 MB.'
  if (datos.length < 20) return 'El archivo está vacío o incompleto.'
  const b = Buffer.from(datos.buffer, datos.byteOffset, datos.byteLength)
  if (ext === '.glb') {
    if (b.subarray(0, 4).toString('latin1') !== 'glTF' || b.readUInt32LE(4) !== 2) return 'No es un .glb válido (glTF 2.0).'
    return null
  }
  let json: { asset?: { version?: unknown }; buffers?: Array<{ uri?: unknown }>; images?: Array<{ uri?: unknown }> }
  try {
    json = JSON.parse(b.toString('utf8')) as typeof json
  } catch {
    return 'No es un .gltf válido (no se puede leer).'
  }
  if (!String(json?.asset?.version ?? '').startsWith('2')) return 'No es un .gltf válido (glTF 2.0).'
  const externos = [...(json.buffers ?? []), ...(json.images ?? [])].some((x) => typeof x.uri === 'string' && !x.uri.startsWith('data:'))
  if (externos) return 'Este .gltf usa archivos aparte (texturas o .bin). Expórtalo como .glb, que lo lleva todo dentro.'
  return null
}

/** Carpeta de datos de Orbe donde se copia el diseño 3D propio. */
const carpetaDiseno = (): string => join(app.getPath('userData'), 'personaje')

/** El diseño 3D propio que cargó el usuario, si lo hay. */
function rutaDisenoPropio(): string | null {
  for (const ext of ['.glb', '.gltf']) {
    const ruta = join(carpetaDiseno(), `diseno-propio${ext}`)
    if (existsSync(ruta)) return ruta
  }
  return null
}

async function quitarDisenoPropio(): Promise<void> {
  for (const ext of ['.glb', '.gltf']) await rm(join(carpetaDiseno(), `diseno-propio${ext}`), { force: true })
}

/** Lee el GLB (o un .gltf que lo lleve todo dentro) y, si existe a su lado, su calibración (mismo nombre con .json). */
async function leerModelo3d(ruta: string): Promise<NonNullable<RecursosPersonaje['modelo3d']>> {
  const glb = await readFile(ruta)
  const motivo = motivoDisenoNoValido(ruta, glb)
  if (motivo) throw new Error(motivo)
  let calibracion: Partial<CalibracionModelo> | undefined
  try {
    const leida = JSON.parse(await readFile(ruta.replace(/\.(glb|gltf)$/i, '.json'), 'utf8')) as unknown
    if (leida && typeof leida === 'object') calibracion = leida as Partial<CalibracionModelo>
  } catch {
    // sin calibración: la de por defecto
  }
  // Texturas de detalle junto al modelo (pelo.jpg y tejido.jpg), si las hay.
  const carpeta = dirname(ruta)
  const leerOpcional = async (nombre: string): Promise<Uint8Array | undefined> => {
    try {
      const b = await readFile(join(carpeta, nombre))
      return b.length <= 8 * 1024 * 1024 ? new Uint8Array(b) : undefined
    } catch {
      return undefined
    }
  }
  const pelo = await leerOpcional('pelo.jpg')
  const tejido = await leerOpcional('tejido.jpg')
  const detalles = pelo || tejido ? { ...(pelo ? { pelo } : {}), ...(tejido ? { tejido } : {}) } : undefined
  return { glb: new Uint8Array(glb), ...(calibracion ? { calibracion } : {}), ...(detalles ? { detalles } : {}) }
}

/**
 * La figura de la esquina: le dice a la interfaz cuál usar (y, si es de Rive, le pasa el archivo y el motor), y le va
 * diciendo dónde está el cursor mientras la ventana se ve, para que el personaje lo mire. Con el orbe clásico no
 * se mira el cursor.
 */
export function registrarPersonaje(opciones: { ventana: VentanaOrbe; config: Config }): void {
  const { ventana, config } = opciones
  const propia = (e: Electron.IpcMainInvokeEvent): boolean => e.sender === ventana.ventana.webContents

  ipcMain.handle(CANALES.personajeRecursos, async (e): Promise<RecursosPersonaje> => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    if (config.apariencia === '3d') {
      // El diseño que cargó el usuario manda; si no se puede leer, vuelve el conejo (decisión del usuario).
      const propio = rutaDisenoPropio()
      let aviso: string | undefined
      if (propio) {
        try {
          return { apariencia: '3d', diseno: config.diseno, modelo3d: await leerModelo3d(propio), propio: true }
        } catch (error) {
          aviso = `No he podido cargar tu diseño 3D (${error instanceof Error ? error.message : String(error)}). Vuelvo al conejo.`
        }
      }
      try {
        return { apariencia: '3d', diseno: config.diseno, modelo3d: await leerModelo3d(config.modelo3d || rutaModeloIncluido()), ...(aviso ? { aviso } : {}) }
      } catch (error) {
        const motivo = error instanceof Error ? error.message : String(error)
        return { apariencia: 'personaje', diseno: config.diseno, aviso: `No he podido cargar el personaje 3D (${motivo}). Uso el personaje dibujado.` }
      }
    }
    if (config.apariencia !== 'rive') return { apariencia: config.apariencia, diseno: config.diseno }
    try {
      const archivo = await readFile(config.rive.archivo)
      if (archivo.length > RIVE_MAX_BYTES) throw new Error('El archivo .riv pesa más de 20 MB.')
      const wasm = await readFile(rutaWasmRive())
      return { apariencia: 'rive', diseno: config.diseno, rive: { archivo: new Uint8Array(archivo), wasm: new Uint8Array(wasm), maquina: config.rive.maquina || null } }
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error)
      return { apariencia: 'personaje', diseno: config.diseno, aviso: `No he podido cargar el personaje de Rive (${motivo}). Uso el personaje de siempre.` }
    }
  })

  // «Cargar tu diseño 3D» (Ajustes → Personaje): el archivo se valida y se copia a <datos>/personaje; nunca se usa
  // desde su sitio original (podría moverse o borrarse).
  ipcMain.handle(CANALES.disenoEstado, async (e): Promise<{ propio: boolean; nombre?: string }> => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    const ruta = rutaDisenoPropio()
    if (!ruta) return { propio: false }
    const nombre = await readFile(ruta.replace(/\.(glb|gltf)$/i, '.json'), 'utf8')
      .then((t) => (JSON.parse(t) as { nombre?: unknown }).nombre)
      .catch(() => undefined)
    return { propio: true, ...(typeof nombre === 'string' && nombre.trim() ? { nombre: nombre.trim().slice(0, 40) } : {}) }
  })
  ipcMain.handle(CANALES.disenoCargar, async (e): Promise<ResultadoDiseno3d | null> => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    const r = await dialog.showOpenDialog(ventana.ventana, {
      title: 'Elige tu diseño 3D',
      properties: ['openFile'],
      filters: [{ name: 'Modelo 3D (glTF)', extensions: ['glb', 'gltf'] }]
    })
    const origen = r.canceled ? undefined : r.filePaths[0]
    if (!origen) return null
    try {
      // El tamaño se mira antes de leerlo: un archivo enorme no llega a cargarse en memoria.
      if ((await stat(origen)).size > MODELO_MAX_BYTES) return { ok: false, error: 'El diseño pesa más de 64 MB.' }
      const motivo = motivoDisenoNoValido(origen, await readFile(origen))
      if (motivo) return { ok: false, error: motivo }
      await mkdir(carpetaDiseno(), { recursive: true })
      await quitarDisenoPropio()
      await copyFile(origen, join(carpetaDiseno(), `diseno-propio${extname(origen).toLowerCase()}`))
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `No he podido copiar el diseño: ${error instanceof Error ? error.message : String(error)}` }
    }
  })
  ipcMain.handle(CANALES.disenoQuitar, async (e): Promise<void> => {
    if (!propia(e)) throw new Error('Remitente no autorizado')
    await quitarDisenoPropio()
  })

  if (config.apariencia === 'orbe') return

  // Lo que pasa en el equipo (te fuiste, volviste, bloqueaste…) para que el personaje reaccione.
  const vigia = new Vigia((evento) => {
    const w = ventana.ventana
    if (!w.isDestroyed()) w.webContents.send(CANALES.personajeEntorno, evento)
  })
  vigia.iniciar()
  app.once('will-quit', () => vigia.detener())
  let ultimo = { x: Number.NaN, y: Number.NaN }
  const temporizador = setInterval(() => {
    const w = ventana.ventana
    if (w.isDestroyed() || !w.isVisible()) return
    const p = screen.getCursorScreenPoint()
    if (p.x === ultimo.x && p.y === ultimo.y) return
    ultimo = p
    w.webContents.send(CANALES.personajeCursor, { x: p.x, y: p.y })
  }, INTERVALO_CURSOR_MS)
  temporizador.unref?.()
  app.once('will-quit', () => clearInterval(temporizador))
}
