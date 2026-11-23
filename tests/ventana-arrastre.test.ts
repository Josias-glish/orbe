import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A2 (borrador v2): el orbe crecía al arrastrarlo. Causa: arrastreMover hacía setBounds({ ...getBounds(), x, y }) y,
 * con el escalado de Windows al 150 %, getBounds() devuelve el tamaño redondeado hacia arriba (comprobado con Electron
 * 44 en el PC del usuario: 60 movimientos llevaban la ventana de 150×150 a 191×191). La ventana falsa de aquí redondea
 * igual que Windows: pasa los píxeles lógicos a físicos con el rectángulo que los encierra, y vuelta.
 */
const ESCALA = 1.5
const datos = vi.hoisted(() => ({
  carpeta: '',
  cursor: { x: 0, y: 0 },
  manejadores: new Map<string, (...a: unknown[]) => void>(),
  ventana: null as unknown as VentanaFalsa
}))

class VentanaFalsa {
  fisico = { l: 0, t: 0, r: 0, b: 0 }
  puestos: Array<{ x: number; y: number; width: number; height: number }> = []
  readonly webContents = { on: vi.fn(), send: vi.fn(), setWindowOpenHandler: vi.fn() }
  constructor(o: { x: number; y: number; width: number; height: number }) {
    this.fijar(o)
    datos.ventana = this
  }
  private fijar(r: { x: number; y: number; width: number; height: number }): void {
    this.fisico = { l: Math.floor(r.x * ESCALA), t: Math.floor(r.y * ESCALA), r: Math.ceil((r.x + r.width) * ESCALA), b: Math.ceil((r.y + r.height) * ESCALA) }
  }
  setBounds(r: { x: number; y: number; width: number; height: number }): void {
    this.puestos.push({ ...r })
    this.fijar(r)
  }
  getBounds(): { x: number; y: number; width: number; height: number } {
    const x = Math.floor(this.fisico.l / ESCALA)
    const y = Math.floor(this.fisico.t / ESCALA)
    return { x, y, width: Math.ceil(this.fisico.r / ESCALA) - x, height: Math.ceil(this.fisico.b / ESCALA) - y }
  }
  getPosition(): [number, number] {
    const b = this.getBounds()
    return [b.x, b.y]
  }
  on = vi.fn()
  once = vi.fn()
  setAlwaysOnTop = vi.fn()
  setVisibleOnAllWorkspaces = vi.fn()
  setIgnoreMouseEvents = vi.fn()
  showInactive = vi.fn()
  moveTop = vi.fn()
  focus = vi.fn()
  loadURL = vi.fn(() => Promise.resolve())
  loadFile = vi.fn(() => Promise.resolve())
  isDestroyed = (): boolean => false
  isVisible = (): boolean => true
}

vi.mock('electron', () => {
  const pantalla = { bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: ESCALA }
  return {
    app: { getPath: () => datos.carpeta, on: vi.fn() },
    BrowserWindow: VentanaFalsa,
    ipcMain: { on: (canal: string, fn: (...a: unknown[]) => void) => datos.manejadores.set(canal, fn) },
    screen: {
      on: vi.fn(),
      getPrimaryDisplay: () => pantalla,
      getAllDisplays: () => [pantalla],
      getDisplayNearestPoint: () => pantalla,
      getCursorScreenPoint: () => ({ ...datos.cursor })
    }
  }
})

const { CANALES } = await import('../src/shared/tipos')
const { VentanaOrbe } = await import('../src/main/ventana')
const { leerAjustes } = await import('../src/main/ajustes')
const { HOLGURA_ORBE, TAM_COLAPSADO, alinearAPixel, dentroDeOrbe } = await import('../src/main/geometria')

/** Manda un mensaje IPC como si viniera de la página de Orbe. */
function ipc(canal: string, ...args: unknown[]): void {
  datos.manejadores.get(canal)!({ sender: datos.ventana.webContents }, ...args)
}

function arrastrar(orbe: InstanceType<typeof VentanaOrbe>, pasos: number): void {
  const [x0, y0] = orbe.ventana.getPosition()
  datos.cursor = { x: x0 + 75, y: y0 + 75 }
  ipc(CANALES.arrastreInicio, datos.cursor.x, datos.cursor.y)
  for (let i = 1; i <= pasos; i++) {
    // Pasos de 1,33 px: cada uno deja la ventana en un píxel físico impar, donde Windows redondea.
    datos.cursor = { x: x0 + 75 + Math.round(i * 1.33), y: y0 + 75 + Math.round(i * 0.67) }
    ipc(CANALES.arrastreMover, datos.cursor.x, datos.cursor.y)
  }
  ipc(CANALES.arrastreFin)
}

describe('arrastrar el orbe (A1, A2)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    datos.carpeta = mkdtempSync(join(tmpdir(), 'orbe-arrastre-'))
    datos.manejadores.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('plegado, la ventana no crece aunque Windows devuelva el tamaño redondeado', () => {
    const orbe = new VentanaOrbe('http://localhost', 'index.html')
    const v = datos.ventana
    v.puestos = []
    arrastrar(orbe, 60)
    expect(v.puestos.length).toBeGreaterThanOrEqual(60)
    for (const r of v.puestos) expect({ width: r.width, height: r.height }).toEqual(TAM_COLAPSADO)
  })

  it('con el panel abierto, arrastrar por la cabecera mantiene el tamaño del panel', () => {
    const orbe = new VentanaOrbe('http://localhost', 'index.html')
    orbe.establecerExpandido(true)
    const v = datos.ventana
    const tam = { width: v.puestos.at(-1)!.width, height: v.puestos.at(-1)!.height }
    v.puestos = []
    arrastrar(orbe, 40)
    for (const r of v.puestos) expect({ width: r.width, height: r.height }).toEqual(tam)
  })

  it('sigue al cursor que lee el proceso principal y recuerda dónde se soltó', () => {
    const orbe = new VentanaOrbe('http://localhost', 'index.html')
    datos.cursor = { x: 600, y: 300 }
    const [wx, wy] = orbe.ventana.getPosition()
    ipc(CANALES.arrastreInicio, 0, 0)
    datos.cursor = { x: 400, y: 200 }
    ipc(CANALES.arrastreMover, 0, 0)
    ipc(CANALES.arrastreFin)
    const esperado = { x: wx - 200, y: wy - 100 }
    expect(datos.ventana.puestos.at(-1)).toMatchObject({ ...esperado, ...TAM_COLAPSADO })
    expect(leerAjustes().posicion).toEqual(esperado)
  })

  it('al 150 %, una x o y impar no hace que Windows devuelva 151×151 (E2E 1 centro y E2E 2)', () => {
    const orbe = new VentanaOrbe('http://localhost', 'index.html')
    const v = datos.ventana
    const [x0, y0] = orbe.ventana.getPosition()
    datos.cursor = { x: x0 + 75, y: y0 + 75 }
    ipc(CANALES.arrastreInicio, 0, 0)
    const tamanos = new Set<string>()
    // Temblor de 0–1 px y un salto a una posición impar, como el centro de 1280×720 (565, 285).
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 0], [565 - x0, 285 - y0], [566 - x0, 286 - y0], [567 - x0, 287 - y0]]) {
      datos.cursor = { x: x0 + 75 + dx!, y: y0 + 75 + dy! }
      ipc(CANALES.arrastreMover, 0, 0)
      const b = v.getBounds()
      tamanos.add(`${b.width}x${b.height}`)
    }
    ipc(CANALES.arrastreFin)
    const b = v.getBounds()
    tamanos.add(`${b.width}x${b.height}`)
    expect([...tamanos]).toEqual(['150x150'])
    expect(leerAjustes().posicion).toEqual({ x: b.x, y: b.y })
  })

  it('alinearAPixel: paso 2 al 150 %, 4 al 125 % y al 175 %, 1 al 100 % y al 200 %, contado desde el origen de la pantalla', () => {
    const r = { x: 565, y: 285, width: 150, height: 150 }
    expect(alinearAPixel(r, 1.5, { x: 0, y: 0 })).toMatchObject({ x: 566, y: 286 })
    expect(alinearAPixel(r, 1.25, { x: 0, y: 0 })).toMatchObject({ x: 564, y: 284 })
    expect(alinearAPixel(r, 1.75, { x: 0, y: 0 })).toMatchObject({ x: 564, y: 284 })
    expect(alinearAPixel(r, 1, { x: 0, y: 0 })).toMatchObject({ x: 565, y: 285 })
    expect(alinearAPixel(r, 2, { x: 0, y: 0 })).toMatchObject({ x: 565, y: 285 })
    expect(alinearAPixel(r, 1.5, { x: 1281, y: -1 })).toMatchObject({ x: 565, y: 285 })
  })

  it('al soltarlo fuera, vuelve al área de trabajo dejando salir solo el margen transparente', () => {
    const area = { x: 0, y: 0, width: 1280, height: 720 }
    expect(dentroDeOrbe({ ...TAM_COLAPSADO, x: 1270, y: 700 }, area)).toEqual({ ...TAM_COLAPSADO, x: 1280 - 150 + HOLGURA_ORBE.x, y: 720 - 150 + HOLGURA_ORBE.abajo })
    expect(dentroDeOrbe({ ...TAM_COLAPSADO, x: -500, y: -500 }, area)).toEqual({ ...TAM_COLAPSADO, x: -HOLGURA_ORBE.x, y: 0 - HOLGURA_ORBE.arriba || 0 })
    expect(dentroDeOrbe({ ...TAM_COLAPSADO, x: 300, y: 200 }, area)).toEqual({ ...TAM_COLAPSADO, x: 300, y: 200 })
  })
})
