import {
  AmbientLight,
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  AdditiveBlending,
  AnimationMixer,
  LoopOnce,
  type AnimationAction,
  type AnimationClip,
  type Bone,
  type Euler
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { EXPRESIONES, caraNumerica, type CaraNumerica, type Expresion, type IdExpresion } from '../../shared/expresiones'
import type { CalibracionModelo, EjeHueso, EstadoOrbe } from '../../shared/tipos'
import { suavizar } from '../orbe/estados'
import { nivelVoz } from '../voz/nivel'
import type { Avatar, Reaccion } from './avatar'
import { Director } from './director'
import { GESTOS_OCIOSOS, POSE_NEUTRA, poseGesto, type IdGesto, type Pose } from './gestos'
import { aplicarDetalle, texturaDetalle } from './detalle-material'
import { dibujarAdorno, dibujarOjoLed } from './dibujo-led'
import { completarEsqueleto } from './auto-esqueleto'

/** Cuánto más allá de los huesos del borde llega la silueta (membrana y puntas de las alas). */
const MARGEN_ALAS = 1.04
/** Mientras Orbe trabaja (todo el turno, de herramienta en herramienta), el personaje vuela. */
const TRABAJANDO: ReadonlySet<EstadoOrbe> = new Set(['pensando', 'respondiendo', 'actuando'])
/** Tras el trabajo sigue volando este rato antes de aterrizar (entre dos pasos no baja y sube). */
const ATERRIZAR_MS = 1500
const azar = <T,>(lista: readonly T[]): T => lista[Math.floor(Math.random() * lista.length)]!

/** Color de las luces (los «ojos» de las gafas y el contraluz) según el estado de la conversación. */
const COLOR_ESTADO: Record<EstadoOrbe, string> = {
  reposo: '#67e8f9',
  leyendo: '#5eead4',
  pensando: '#c4b5fd',
  respondiendo: '#7dd3fc',
  escuchando: '#f0abfc',
  actuando: '#38bdf8'
}

/** Dónde están los cristales en la foto del modelo (relativo a su silueta), si el modelo no trae su propia calibración. */
export const CALIBRACION_POR_DEFECTO: CalibracionModelo = {
  lentes: { x: 0.158, y: 0.505, ancho: 0.26, alto: 0.12 },
  encuadre: { arriba: 0, abajo: 1 },
  giro: { y: 0, x: 0 },
  cuello: 0.36
}

/** Un hueso que se mueve desde su giro de reposo. */
interface HuesoVivo {
  hueso: Object3D
  reposo: Euler
}

/** Suma `angulo` al giro del hueso sobre su eje local (con el signo del eje). */
export function girarHueso(h: Object3D, eje: EjeHueso, angulo: number): void {
  const k = eje.slice(-1) as 'x' | 'y' | 'z'
  h.rotation[k] += eje.startsWith('-') ? -angulo : angulo
}

export interface RecursosModelo {
  glb: Uint8Array
  calibracion?: Partial<CalibracionModelo>
  detalles?: { pelo?: Uint8Array; tejido?: Uint8Array }
}

/**
 * El personaje en 3D (three.js): un modelo GLB que respira, bota, se ladea y gira la cabeza hacia el cursor. Sus
 * gafas oscuras hacen de pantalla: las 20 expresiones se dibujan como ojos de luz en los cristales, y los adornos
 * (corazones, zzz, «?»…) flotan alrededor. Pinta a 30 fps en reposo, a 60 cuando hace algo y se para si no se ve.
 */
export class Personaje3D implements Avatar {
  private readonly director = new Director()
  private readonly canvas: HTMLCanvasElement
  private readonly capaAdornos: HTMLCanvasElement
  private readonly renderer: WebGLRenderer
  private readonly escena = new Scene()
  private readonly camara = new PerspectiveCamera(24, 1, 0.01, 100)
  private readonly pivote = new Group()
  private readonly contraluz: DirectionalLight
  private lentes: Array<{ malla: Mesh; lienzo: HTMLCanvasElement; textura: CanvasTexture }> = []

  private cara: CaraNumerica = caraNumerica(EXPRESIONES.neutral)
  private expresion: IdExpresion = 'neutral'
  private formaVisible: Expresion = EXPRESIONES.neutral
  private cambioForma = 0
  private cursor: { x: number; y: number; cuando: number } | null = null
  private mirada = { x: 0, y: 0 }
  private paseo = { x: 0, y: 0, proximo: 0 }
  /** Con el cursor quieto lo sigue mirando, pero de vez en cuando aparta la vista un momento. */
  private vistazo = { x: 0, y: 0, hasta: 0, proximo: performance.now() + 4000 }
  /** Cuándo trabajó por última vez, cuánto está volando (0–1) y cuándo toca hacer algo distinto en reposo. */
  private ultimoTrabajo = -Infinity
  private vuelo = 0
  private proximaVariedad = performance.now() + 5000
  private parpadeo = 1
  private proximoParpadeo = performance.now() + 2500
  private pulsoEnergia = 0
  private t = 0
  private colorLuz = new Color(COLOR_ESTADO.reposo)
  private colorObjetivo = new Color(COLOR_ESTADO.reposo)
  private ultimaFirmaLed = ''
  private pose: Pose = POSE_NEUTRA
  /** Altura del modelo en unidades de la escena (para que los saltos midan lo mismo con cualquier modelo). */
  private altoModelo = 1
  /** Modelos con esqueleto: los huesos que se mueven solos (ver `EsqueletoModelo`). */
  private huesos: { cabeza?: HuesoVivo; mandibula?: HuesoVivo; dientes?: HuesoVivo; vaiven: HuesoVivo[] } = { vaiven: [] }
  /** Cuánto asoman los dientes retráctiles (0 guardados, 1 fuera). */
  private dientesFuera = 0
  /** Apertura de la boca (0–1), suavizada desde el nivel de la voz. */
  private boca = 0
  /**
   * Las animaciones del GLB: el reposo y la de trabajar (en bucle), las sueltas, la base a la que se vuelve (reposo o
   * tarea) y la que suena ahora.
   */
  private animacion: {
    mezcla: AnimationMixer
    reposo: AnimationAction
    tarea?: AnimationAction
    emocion?: AnimationAction
    sueltas: AnimationAction[]
    base: AnimationAction
    actual: AnimationAction
  } | null = null
  private modelo: Object3D | null = null
  /** Dónde mira la cámara y cuánto abarca (media altura visible), ahora y hacia dónde va. */
  private marco: {
    centroY: number
    frente: number
    mitadBase: number
    bordes: Object3D[]
    x: number
    mitad: number
    objetivo: { x: number; mitad: number }
  } | null = null

  private visible = true
  private idRaf = 0
  private ultimoTick = 0
  private ultimoDibujo = 0
  private marcaFps = 0
  private cuadros = 0
  private fps = 0
  private triangulos = 0

  private constructor(
    private readonly contenedor: HTMLElement,
    private readonly calibracion: CalibracionModelo
  ) {
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'personaje-3d'
    this.capaAdornos = document.createElement('canvas')
    this.capaAdornos.className = 'personaje-3d-adornos'
    contenedor.append(this.canvas, this.capaAdornos)

    this.renderer = new WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.setClearColor(0x000000, 0)

    // Luz de estudio suave, como en las imágenes del diseño, y un contraluz del color del estado.
    this.escena.add(new HemisphereLight(0xdfe7ff, 0x1a1530, 1.4))
    this.escena.add(new AmbientLight(0xffffff, 0.35))
    const clave = new DirectionalLight(0xffffff, 1.8)
    clave.position.set(1.2, 1.6, 2.4)
    this.escena.add(clave)
    this.contraluz = new DirectionalLight(this.colorLuz, 1.6)
    this.contraluz.position.set(-1.5, 0.8, -1.8)
    this.escena.add(this.contraluz)
    this.escena.add(this.pivote)

    this.escucharGestos()
    this.observador.observe(contenedor)
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad)
  }

  /** Carga el modelo; si falla (sin WebGL, GLB dañado…), rechaza y la interfaz usa el personaje dibujado. */
  static async crear(contenedor: HTMLElement, recursos: RecursosModelo): Promise<Personaje3D> {
    const calibracion: CalibracionModelo = {
      lentes: { ...CALIBRACION_POR_DEFECTO.lentes, ...recursos.calibracion?.lentes },
      encuadre: { ...CALIBRACION_POR_DEFECTO.encuadre, ...recursos.calibracion?.encuadre },
      giro: { ...CALIBRACION_POR_DEFECTO.giro, ...recursos.calibracion?.giro },
      cuello: recursos.calibracion?.cuello ?? CALIBRACION_POR_DEFECTO.cuello,
      ...(recursos.calibracion?.gafas === false ? { gafas: false } : {}),
      ...(recursos.calibracion?.esqueleto ? { esqueleto: recursos.calibracion.esqueleto } : {})
    }
    const p = new Personaje3D(contenedor, calibracion)
    try {
      await p.cargar(recursos.glb, recursos.detalles)
      return p
    } catch (e) {
      p.destruir()
      throw e
    }
  }

  private async cargar(glb: Uint8Array, detalles?: RecursosModelo['detalles']): Promise<void> {
    const cargador = new GLTFLoader()
    cargador.setMeshoptDecoder(MeshoptDecoder)
    const datos = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer
    const gltf = await cargador.parseAsync(datos, '')
    const modelo: Object3D = gltf.scene
    modelo.rotation.set(this.calibracion.giro.x, this.calibracion.giro.y, 0)
    const [pelo, tejido] = await Promise.all([
      detalles?.pelo ? texturaDetalle(detalles.pelo).catch(() => undefined) : undefined,
      detalles?.tejido ? texturaDetalle(detalles.tejido).catch(() => undefined) : undefined
    ])
    const { lentes } = this.calibracion
    modelo.traverse((o) => {
      const m = o as Mesh
      if (!m.isMesh) return
      this.triangulos += (m.geometry.index?.count ?? m.geometry.attributes['position']?.count ?? 0) / 3
      aplicarDetalle(m, {
        ...(pelo ? { pelo } : {}),
        ...(tejido ? { tejido } : {}),
        cuello: this.calibracion.cuello ?? 0.36,
        gafas: { y0: 1 - lentes.y - lentes.alto * 0.6, y1: 1 - lentes.y + lentes.alto * 0.45, x: lentes.x + lentes.ancho * 0.55 }
      })
    })

    // Lo que su JSON no diga se deduce del propio modelo (sus clips y sus alas): así cualquier modelo nuevo se mueve.
    const huesos: string[] = []
    modelo.traverse((o) => (o as Bone).isBone && huesos.push(o.name))
    const auto = completarEsqueleto(this.calibracion.esqueleto, { clips: gltf.animations.map((c) => c.name), huesos })
    if (auto.esqueleto) this.calibracion.esqueleto = auto.esqueleto
    if (auto.alas.length && !this.calibracion.encuadre.ancho) this.calibracion.encuadre.ancho = auto.alas
    // Con animaciones, se mide ya en la postura de reposo (no en la de modelado, que puede ser otra).
    this.prepararAnimaciones(modelo, gltf.animations)
    // Centrar y escalar a 1 de alto, con la base en y = 0: así el encuadre y las gafas no dependen del modelo.
    const caja = new Box3().setFromObject(modelo)
    const tam = caja.getSize(new Vector3())
    const escala = 1 / Math.max(tam.y, 1e-6)
    modelo.scale.setScalar(escala)
    caja.setFromObject(modelo)
    const centro = caja.getCenter(new Vector3())
    modelo.position.sub(new Vector3(centro.x, caja.min.y, centro.z))
    this.pivote.add(modelo)
    this.modelo = modelo
    this.pivote.updateMatrixWorld(true)
    caja.setFromObject(modelo)

    if (this.calibracion.gafas !== false) this.colocarLentes(modelo, caja)
    this.buscarHuesos(modelo)
    // Con hueso de cabeza, la cámara se centra en la cara (no en alas o cola, que descentran la silueta).
    if (this.huesos.cabeza) {
      modelo.position.x -= this.huesos.cabeza.hueso.getWorldPosition(new Vector3()).x
      this.pivote.updateMatrixWorld(true)
      caja.setFromObject(modelo)
    }
    this.encuadrar(caja)
    this.ajustarTamano()
    const saludo = this.calibracion.esqueleto?.animaciones?.saludo
    const accionSaludo = saludo && this.animacion ? this.accion(gltf.animations, saludo) : undefined
    if (accionSaludo) this.tocar(accionSaludo)
    this.iniciar()
  }

  /** Clips por nombre: el nombre exacto o lo que va tras «|» (Blender exporta «armadura|clip»). */
  private static clip(clips: AnimationClip[], nombre: string): AnimationClip | undefined {
    return clips.find((c) => c.name === nombre || c.name.endsWith(`|${nombre}`))
  }

  /** Una animación suelta: suena una vez y se queda en su última postura hasta que otra la funde. */
  private accion(clips: AnimationClip[], nombre: string): AnimationAction | undefined {
    const clip = Personaje3D.clip(clips, nombre)
    if (!clip || !this.animacion) return undefined
    const a = this.animacion.mezcla.clipAction(clip)
    a.setLoop(LoopOnce, 1)
    a.clampWhenFinished = true
    return a
  }

  private prepararAnimaciones(modelo: Object3D, clips: AnimationClip[]): void {
    const nombres = this.calibracion.esqueleto?.animaciones
    if (!nombres) return
    const clip = Personaje3D.clip(clips, nombres.reposo)
    if (!clip) return
    const mezcla = new AnimationMixer(modelo)
    const reposo = mezcla.clipAction(clip).play()
    this.animacion = { mezcla, reposo, sueltas: [], base: reposo, actual: reposo }
    // La de trabajar (volar) va en bucle, como el reposo.
    const tarea = nombres.tarea ? Personaje3D.clip(clips, nombres.tarea) : undefined
    if (tarea) this.animacion.tarea = mezcla.clipAction(tarea)
    const emocion = nombres.emocion ? this.accion(clips, nombres.emocion.clip) : undefined
    if (emocion) this.animacion.emocion = emocion
    // Lo que se cuela en el reposo de vez en cuando: la variedad, y también la emoción y el saludo.
    this.animacion.sueltas = [nombres.emocion?.clip, nombres.saludo, ...(nombres.variedad ?? [])]
      .map((n) => (n ? this.accion(clips, n) : undefined))
      .filter((a): a is AnimationAction => a !== undefined)
    // Al acabar una suelta se vuelve a la base (reposo, o volar si está trabajando) fundiendo, sin salto.
    mezcla.addEventListener('finished', () => this.animacion && this.tocar(this.animacion.base))
    mezcla.update(0)
  }

  /**
   * Vuela mientras trabaja y aterriza al acabar. En reposo, cada pocos segundos hace algo distinto: una animación
   * suelta del modelo o un gesto (mirar alrededor, estirarse, un bailecito…), al azar para que no sea previsible.
   */
  private variar(ahora: number, volando: boolean): void {
    const an = this.animacion
    if (an) {
      const base = volando && an.tarea ? an.tarea : an.reposo
      if (base !== an.base) {
        an.base = base
        this.tocar(base)
      }
    }
    if (volando || ahora < this.proximaVariedad) return
    if (this.director.obtenerEstado() !== 'reposo' || this.director.estaDormido() || this.pose !== POSE_NEUTRA) return
    if (an && an.actual !== an.base) return
    this.proximaVariedad = ahora + 5000 + Math.random() * 9000
    if (an?.sueltas.length && Math.random() < 0.6) this.tocar(azar(an.sueltas))
    else this.director.gesticular(azar(GESTOS_OCIOSOS))
  }

  /** Pasa a otra animación fundiendo la de ahora (las sueltas se reinician desde el principio). */
  private tocar(a: AnimationAction): void {
    const an = this.animacion
    if (!an || an.actual === a) return
    a.reset().fadeIn(0.4).play()
    an.actual.fadeOut(0.4)
    an.actual = a
  }

  /**
   * Busca la superficie de los cristales lanzando un rayo desde delante a la altura de cada uno, y pone encima una
   * pantalla transparente donde se dibujan los ojos de luz.
   */
  private colocarLentes(modelo: Object3D, caja: Box3): void {
    const { lentes } = this.calibracion
    const ancho = caja.max.x - caja.min.x
    const alto = caja.max.y - caja.min.y
    const y = caja.max.y - lentes.y * alto
    const rayo = new Raycaster()
    for (const lado of [-1, 1]) {
      const x = lado * lentes.x * ancho
      // El cristal es curvo y la pantalla plana: se pone delante del punto más saliente de todo el cristal (no solo
      // del centro), o la parte que sobresale tapa medio ojo con un corte vertical.
      let zMax = -Infinity
      for (let i = 0; i <= 4; i++) {
        for (let j = 0; j <= 2; j++) {
          const px = x + (i / 4 - 0.5) * lentes.ancho * ancho * 0.9
          const py = y + (j / 2 - 0.5) * lentes.alto * alto * 0.9
          rayo.set(new Vector3(px, py, caja.max.z + 1), new Vector3(0, 0, -1))
          const impacto = rayo.intersectObject(modelo, true)[0]
          if (impacto) zMax = Math.max(zMax, impacto.point.z)
        }
      }
      const z = (Number.isFinite(zMax) ? zMax : caja.max.z) + 0.004
      const lienzo = document.createElement('canvas')
      lienzo.width = 192
      lienzo.height = 96
      const textura = new CanvasTexture(lienzo)
      textura.colorSpace = SRGBColorSpace
      const material = new MeshBasicMaterial({ map: textura, transparent: true, depthWrite: false, blending: AdditiveBlending })
      const malla = new Mesh(new PlaneGeometry(lentes.ancho * ancho, lentes.alto * alto), material)
      malla.position.set(x, y, z)
      malla.renderOrder = 2
      this.pivote.add(malla)
      this.lentes.push({ malla, lienzo, textura })
    }
  }

  /** Los huesos de la calibración que existan en el modelo (uno que falte se ignora). */
  private buscarHuesos(modelo: Object3D): void {
    const e = this.calibracion.esqueleto
    if (!e) return
    const vivo = (nombre: string): HuesoVivo | undefined => {
      const hueso = modelo.getObjectByName(nombre)
      return hueso ? { hueso, reposo: hueso.rotation.clone() } : undefined
    }
    const cabeza = e.cabeza ? vivo(e.cabeza.hueso) : undefined
    const mandibula = e.mandibula ? vivo(e.mandibula.hueso) : undefined
    const dientes = e.dientes ? vivo(e.dientes.hueso) : undefined
    this.huesos = {
      ...(cabeza ? { cabeza } : {}),
      ...(mandibula ? { mandibula } : {}),
      ...(dientes ? { dientes } : {}),
      vaiven: (e.vaiven?.huesos ?? []).map(vivo).filter((h): h is HuesoVivo => h !== undefined)
    }
  }

  /** Cabeza hacia el cursor, boca al ritmo de la voz y la cola meciéndose. */
  private moverHuesos(dt: number): void {
    const e = this.calibracion.esqueleto
    if (!e) return
    const { cabeza, mandibula, vaiven } = this.huesos
    // Cada hueso vuelve a su reposo, la animación del GLB (si hay) pone los suyos y lo nuestro se suma encima.
    for (const h of [cabeza, mandibula, ...vaiven]) h?.hueso.rotation.copy(h.reposo)
    this.animacion?.mezcla.update(dt)
    if (cabeza && e.cabeza) {
      girarHueso(cabeza.hueso, e.cabeza.lado, this.mirada.x * 0.45)
      girarHueso(cabeza.hueso, e.cabeza.arriba, -this.mirada.y * 0.25)
    }
    if (mandibula && e.mandibula) {
      this.boca = suavizar(this.boca, nivelVoz(this.t), dt, 0.05)
      girarHueso(mandibula.hueso, e.mandibula.eje, e.mandibula.cerrada + (e.mandibula.abierta - e.mandibula.cerrada) * this.boca)
    }
    if (this.huesos.dientes && e.dientes) {
      this.dientesFuera = suavizar(this.dientesFuera, e.dientes.con.includes(this.expresion) ? 1 : 0, dt, 0.08)
      this.huesos.dientes.hueso.scale.setScalar(Math.max(0.001, this.dientesFuera))
    }
    vaiven.forEach((h, i) => {
      if (e.vaiven) girarHueso(h.hueso, e.vaiven.eje, Math.sin(this.t * 1.4 - i * 0.6) * e.vaiven.amplitud)
    })
  }

  /** La cámara mira al busto entero, centrado, con un poco de margen para respirar y botar. */
  private encuadrar(caja: Box3): void {
    const { encuadre } = this.calibracion
    const alto = (caja.max.y - caja.min.y) * (encuadre.abajo - encuadre.arriba)
    const centroY = caja.max.y - (caja.max.y - caja.min.y) * ((encuadre.arriba + encuadre.abajo) / 2)
    const bordes: Object3D[] = []
    const prefijos = encuadre.ancho ?? []
    if (prefijos.length) {
      this.modelo?.traverse((o) => prefijos.some((p) => o.name.startsWith(p)) && bordes.push(o))
      if (this.huesos.cabeza) bordes.push(this.huesos.cabeza.hueso)
    }
    // Sin huesos que seguir, cabe también a lo ancho (un modelo con las alas abiertas es más ancho que alto).
    const mitadBase = bordes.length ? alto / 2 : Math.max(alto / 2, ((caja.max.x - caja.min.x) / 2) * MARGEN_ALAS)
    this.marco = { centroY, frente: caja.max.z, mitadBase, bordes, x: 0, mitad: 0, objetivo: { x: 0, mitad: 0 } }
    this.marco.objetivo = this.medirMarco()
    this.marco.x = this.marco.objetivo.x
    this.marco.mitad = this.marco.objetivo.mitad
    this.colocarCamara()
  }

  /**
   * Hacia dónde mira la cámara (x) y cuánto abarca (media altura): lo del encuadre o, con `ancho`, lo justo para que
   * quepan esos huesos y la cabeza, centrando entre los extremos.
   */
  private medirMarco(): { x: number; mitad: number } {
    const m = this.marco
    if (!m?.bordes.length) return { x: 0, mitad: m?.mitadBase ?? 0 }
    const caja = new Box3()
    for (const h of m.bordes) caja.expandByPoint(h.getWorldPosition(new Vector3()))
    // Los huesos son articulaciones: la membrana y las puntas de las alas llegan un poco más allá (de ahí el margen).
    // Las alas también bajan al batir: cuenta lo de abajo del centro, no solo lo de arriba.
    const alto = Math.max(caja.max.y - m.centroY, m.centroY - caja.min.y)
    const mitad = Math.max(m.mitadBase, ((caja.max.x - caja.min.x) / 2) * MARGEN_ALAS, alto * MARGEN_ALAS)
    return { x: (caja.min.x + caja.max.x) / 2, mitad }
  }

  private colocarCamara(): void {
    const m = this.marco
    if (!m) return
    const distancia = (m.mitad * 1.12) / Math.tan((this.camara.fov * Math.PI) / 360)
    this.camara.position.set(m.x, m.centroY, m.frente + distancia)
    this.camara.lookAt(m.x, m.centroY, 0)
  }

  /**
   * Con `encuadre.ancho`, mira en cada cuadro dónde están esos huesos: si las alas se abren, la cámara se aleja en el
   * acto (nada se sale del borde); si se recogen, se acerca despacio (sin dar bandazos).
   */
  private seguirSilueta(dt: number): void {
    const m = this.marco
    if (!m?.bordes.length) return
    m.objetivo = this.medirMarco()
    const crece = m.objetivo.mitad > m.mitad
    m.x = suavizar(m.x, m.objetivo.x, dt, crece ? 0.05 : 0.5)
    m.mitad = suavizar(m.mitad, m.objetivo.mitad, dt, crece ? 0.05 : 0.8)
    this.colocarCamara()
  }

  private readonly observador = new ResizeObserver(() => this.ajustarTamano())
  private readonly alCambiarVisibilidad = (): void => this.fijarVisible(!document.hidden)

  private ajustarTamano(): void {
    const r = this.contenedor.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const lado = Math.max(1, Math.round(Math.min(r.width, r.height)))
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(lado, lado, false)
    this.capaAdornos.width = Math.round(lado * dpr)
    this.capaAdornos.height = Math.round(lado * dpr)
    this.camara.aspect = 1
    this.camara.updateProjectionMatrix()
  }

  // -------------------------------------------------------------------------------------------
  // Avatar
  // -------------------------------------------------------------------------------------------

  establecerEstado(estado: EstadoOrbe): void {
    this.director.establecerEstado(estado)
    this.colorObjetivo.set(COLOR_ESTADO[estado])
  }
  obtenerEstado(): EstadoOrbe {
    return this.director.obtenerEstado()
  }
  pulso(intensidad = 0.5): void {
    this.pulsoEnergia = Math.min(1, this.pulsoEnergia + intensidad)
  }
  expresar(id: IdExpresion | null, duracionMs = 2500): void {
    this.director.expresar(id, duracionMs)
  }
  /** La que toca ahora (no la del último fotograma dibujado: con un equipo lento puede ir por detrás). */
  expresionActual(): IdExpresion | null {
    return this.director.actual()
  }
  mirarA(x: number, y: number): void {
    const anterior = this.cursor
    this.cursor = { x, y, cuando: performance.now() }
    if (anterior && (anterior.x !== x || anterior.y !== y)) this.director.reaccionar('despertar')
  }
  gesto(id: IdGesto, conCara = false): void {
    this.director.gesticular(id, conCara)
  }
  reaccionar(reaccion: Reaccion): void {
    this.director.reaccionar(reaccion)
  }
  fijarVisible(visible: boolean): void {
    if (visible === this.visible) return
    this.visible = visible
    if (visible) this.iniciar()
    else this.detener()
  }
  iniciar(): void {
    if (this.idRaf || !this.visible) return
    this.ultimoTick = performance.now()
    this.idRaf = requestAnimationFrame(this.bucle)
  }
  detener(): void {
    if (this.idRaf) cancelAnimationFrame(this.idRaf)
    this.idRaf = 0
  }
  diagnostico(): Record<string, unknown> {
    const info = this.renderer.info
    return {
      figura: '3d',
      estado: this.director.obtenerEstado(),
      expresion: this.director.actual(),
      dibujada: this.expresion,
      dormido: this.director.estaDormido(),
      clip: this.animacion?.actual.getClip().name ?? null,
      vuelo: Math.round(this.vuelo * 100) / 100,
      fps: Math.round(this.fps),
      triangulos: Math.round(this.triangulos),
      texturas: info.memory.textures,
      geometrias: info.memory.geometries,
      mirada: { x: Math.round(this.mirada.x * 100) / 100, y: Math.round(this.mirada.y * 100) / 100 }
    }
  }

  /** Libera la GPU (al cambiar de figura o si falla la carga). */
  destruir(): void {
    // Al cambiar de diseño 3D sin reiniciar, la figura vieja no debe volver a dibujarse (visibilidad, tamaño).
    this.visible = false
    this.observador.disconnect()
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad)
    this.detener()
    this.escena.traverse((o) => {
      const m = o as Mesh
      if (!m.isMesh) return
      m.geometry.dispose()
      const materiales = Array.isArray(m.material) ? m.material : [m.material]
      for (const mat of materiales) {
        for (const valor of Object.values(mat)) if (valor && typeof valor === 'object' && 'isTexture' in valor) (valor as { dispose(): void }).dispose()
        mat.dispose()
      }
    })
    this.renderer.dispose()
    this.canvas.remove()
    this.capaAdornos.remove()
  }

  private escucharGestos(): void {
    let ultimo: { x: number; y: number } | null = null
    this.contenedor.addEventListener('pointerenter', () => this.director.reaccionar('encima'))
    this.contenedor.addEventListener('pointerleave', () => {
      ultimo = null
      this.director.reaccionar('fuera')
    })
    this.contenedor.addEventListener('pointermove', (e) => {
      if (e.buttons !== 0) return
      if (ultimo) this.director.moverEncima(Math.hypot(e.screenX - ultimo.x, e.screenY - ultimo.y))
      ultimo = { x: e.screenX, y: e.screenY }
    })
    this.contenedor.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.director.siguiente(e.deltaY > 0 ? 1 : -1)
      },
      { passive: false }
    )
  }

  // -------------------------------------------------------------------------------------------
  // Animación
  // -------------------------------------------------------------------------------------------

  private readonly bucle = (ahora: number): void => {
    this.idRaf = requestAnimationFrame(this.bucle)
    const quieto = this.director.obtenerEstado() === 'reposo' && this.pulsoEnergia < 0.01
    if (ahora - this.ultimoDibujo < 1000 / (quieto ? 30 : 60) - 2) return
    this.ultimoDibujo = ahora
    const dt = Math.min(0.1, (ahora - this.ultimoTick) / 1000)
    this.ultimoTick = ahora
    this.t += dt
    this.cuadros++
    if (ahora - this.marcaFps >= 1000) {
      this.fps = (this.cuadros * 1000) / (ahora - this.marcaFps)
      this.cuadros = 0
      this.marcaFps = ahora
    }
    this.actualizar(ahora, dt)
    this.renderer.render(this.escena, this.camara)
  }

  private actualizar(ahora: number, dt: number): void {
    const id = this.director.actual()
    if (id !== this.expresion) {
      this.expresion = id
      this.cambioForma = ahora
      this.contenedor.dataset['expresion'] = id
      // La emoción no interrumpe el vuelo.
      const an = this.animacion
      if (an?.emocion && an.base === an.reposo && this.calibracion.esqueleto?.animaciones?.emocion?.con.includes(id)) this.tocar(an.emocion)
    }
    const objetivo = EXPRESIONES[id]
    if (objetivo !== this.formaVisible && ahora - this.cambioForma > 70) this.formaVisible = objetivo
    const meta = caraNumerica(objetivo)
    for (const k of Object.keys(meta) as Array<keyof CaraNumerica>) this.cara[k] = suavizar(this.cara[k], meta[k], dt, 0.1)

    if (ahora > this.proximoParpadeo) {
      this.proximoParpadeo = ahora + 2200 + Math.random() * 4000
      this.parpadeo = 0
    }
    this.parpadeo = Math.min(1, this.parpadeo + dt * 8)
    if (ahora - this.cambioForma < 140) this.parpadeo = Math.min(this.parpadeo, Math.abs(ahora - this.cambioForma - 70) / 70)

    // Mirada: el cursor si se acaba de mover; leyendo, de lado a lado; la de la expresión; y si no, el cursor aunque
    // esté quieto, con algún vistazo suelto a otra parte (sin cursor, un paseo tranquilo).
    const estado = this.director.obtenerEstado()
    if (ahora > this.vistazo.proximo) {
      this.vistazo = {
        x: (Math.random() - 0.5) * 1.2,
        y: (Math.random() - 0.5) * 0.6,
        hasta: ahora + 400 + Math.random() * 900,
        proximo: ahora + 3000 + Math.random() * 6000
      }
    }
    let meta2 = { x: 0, y: 0 }
    const haciaCursor = (): { x: number; y: number } => {
      const r = this.contenedor.getBoundingClientRect()
      const dx = this.cursor!.x - (window.screenX + r.left + r.width / 2)
      const dy = this.cursor!.y - (window.screenY + r.top + r.height / 2)
      return { x: dx / (Math.abs(dx) + 160), y: dy / (Math.abs(dy) + 160) }
    }
    if (this.director.estaDormido()) {
      meta2 = { x: 0, y: 0.25 }
    } else if (this.cursor && ahora - this.cursor.cuando < 1200) {
      meta2 = haciaCursor()
    } else if (estado === 'leyendo') {
      meta2 = { x: Math.sin(this.t * 2.4) * 0.8, y: 0.2 }
    } else if (objetivo.mirada) {
      meta2 = objetivo.mirada
    } else if (ahora < this.vistazo.hasta) {
      meta2 = this.vistazo
    } else if (this.cursor) {
      meta2 = haciaCursor()
    } else {
      if (ahora > this.paseo.proximo) this.paseo = { x: (Math.random() - 0.5) * 0.6, y: (Math.random() - 0.5) * 0.3, proximo: ahora + 2000 + Math.random() * 3500 }
      meta2 = this.paseo
    }
    if (TRABAJANDO.has(estado)) this.ultimoTrabajo = ahora
    const volando = ahora - this.ultimoTrabajo < ATERRIZAR_MS
    this.vuelo = suavizar(this.vuelo, volando ? 1 : 0, dt, 0.35)
    this.variar(ahora, volando)
    this.mirada.x = suavizar(this.mirada.x, meta2.x, dt, 0.12)
    this.mirada.y = suavizar(this.mirada.y, meta2.y, dt, 0.12)
    this.pulsoEnergia = Math.max(0, this.pulsoEnergia - dt * 1.6)

    // Cuerpo: gira la cabeza hacia donde mira, respira, bota y se ladea según la expresión.
    const c = this.cara
    const bote = (c.bote * 0.5 + this.pulsoEnergia * 0.7) * Math.abs(Math.sin(this.t * 7))
    const respira = Math.sin(this.t * 1.7) * 0.012
    // Gestos (saludar, saltar, bailar…): el modelo es de una pieza, así que se mueve, gira y estira entero.
    const g = this.director.gestoActual()
    this.pose = g ? poseGesto(g.id, g.progreso) : POSE_NEUTRA
    const p = this.pose
    const alto = this.altoModelo
    // Con hueso de cabeza, la cabeza hace casi todo el giro y el cuerpo apenas acompaña.
    const cuerpo = this.huesos.cabeza ? 0.35 : 1
    // Un balanceo lento con periodos que no casan entre sí: nunca se repite igual.
    const t = this.t
    const deriva = Math.sin(t * 0.37) * 0.6 + Math.sin(t * 0.91 + 1.3) * 0.3 + Math.sin(t * 0.17 + 2.1) * 0.4
    this.pivote.rotation.set(
      this.mirada.y * 0.18 * cuerpo + p.rotX + Math.sin(t * 0.53 + 0.7) * 0.02,
      this.mirada.x * 0.42 * cuerpo + p.rotY + deriva * 0.05,
      (-(c.inclinacion + Math.sin(t * 0.9) * 1.2) * Math.PI) / 180 + p.rotZ
    )
    // Volando se eleva un poco y flota arriba y abajo.
    const flota = this.vuelo * (0.02 + Math.sin(t * 2.2) * 0.012)
    this.pivote.position.set(p.posX * alto, bote * 0.035 + p.posY * alto + flota * alto, 0)
    this.pivote.scale.set((1 + respira * 0.4) * p.escalaX, (1 + respira) * p.escalaY, (1 + respira * 0.4) * p.escalaX)

    this.colorLuz.lerp(this.colorObjetivo, Math.min(1, dt * 4))
    this.contraluz.color.copy(this.colorLuz)
    this.contraluz.intensity = 1.3 + this.pulsoEnergia * 1.2 + Math.sin(this.t * 2) * 0.1

    this.moverHuesos(dt)
    this.seguirSilueta(dt)
    this.dibujarLentes()
    this.dibujarAdornos()
  }

  /** Los ojos de luz de las gafas: solo se repintan si algo cambió (ahorra CPU en reposo). */
  private dibujarLentes(): void {
    const forma = this.formaVisible
    const c = this.cara
    const color = `#${this.colorLuz.getHexString()}`
    const firma = [forma.ojos, forma.guino, c.curva.toFixed(2), c.apertura.toFixed(2), c.pupila.toFixed(2), c.cejas.toFixed(1), c.alturaCejas.toFixed(1), c.cejaAsimetrica.toFixed(1), this.parpadeo.toFixed(2), this.mirada.x.toFixed(2), this.mirada.y.toFixed(2), color, forma.ojos === 'normal' ? '' : Math.floor(this.t * 12)].join('|')
    if (firma === this.ultimaFirmaLed) return
    this.ultimaFirmaLed = firma
    this.lentes.forEach((lente, i) => {
      const ctx = lente.lienzo.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, lente.lienzo.width, lente.lienzo.height)
      // i = 0 es el cristal de la izquierda en pantalla: el ojo derecho del personaje (el del guiño va a la izquierda).
      dibujarOjoLed(ctx, lente.lienzo.width, lente.lienzo.height, {
        forma: forma.guino && i === 0 ? 'feliz' : forma.ojos,
        apertura: c.apertura * (forma.ojos === 'normal' ? this.parpadeo : 1),
        pupila: c.pupila,
        cejas: i === 0 ? -c.cejas : c.cejas,
        alturaCejas: c.alturaCejas + (i === 1 ? c.cejaAsimetrica : 0),
        mirada: this.mirada,
        color,
        t: this.t,
        espejo: i === 1,
        curva: c.curva
      })
      lente.textura.needsUpdate = true
    })
  }

  private dibujarAdornos(): void {
    const ctx = this.capaAdornos.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, this.capaAdornos.width, this.capaAdornos.height)
    dibujarAdorno(ctx, this.formaVisible.adorno, this.t, this.capaAdornos.width)
  }
}
