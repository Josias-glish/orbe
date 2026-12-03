import { frases, perfilDe, type PerfilIdentidad } from '../../shared/identidad'
import type { EstadoSegundoPlano } from '../../shared/segundo-plano'
import type { EjecucionTarea, RespuestaPermiso, TareaVista, VistaSegundoPlano } from '../../shared/tipos'
import type { ProveedorChat } from '../chat/proveedor'
import type { ContadorUso } from '../chat/servicio'
import type { BusActividad } from '../conectores/actividad'
import { INSTRUCCION_MAX, TITULO_MAX } from '../tareas/programa'
import { ServicioTareas } from '../tareas/servicio'

/** Cuántas acciones recientes se enseñan en la ventana. */
export const MAX_ACCIONES = 40
/** Si el globo no cabe ahora (panel abierto u Orbe oculto), se reintenta cada tanto hasta este plazo. */
export const GLOBO_REINTENTO_MS = 1500
export const GLOBO_PLAZO_MS = 10 * 60_000

export type InicioSegundoPlano = { ok: true; id: string } | { ok: false; motivo: string }

export interface DependenciasSegundoPlano {
  /** Un proveedor nuevo y limpio para cada tarea (la misma fábrica que las tareas de fondo); null si no hay modelo. */
  crearProveedor: (() => ProveedorChat) | null
  motivoNoDisponible?: string
  contador?: ContadorUso
  /** El personaje reacciona a lo que empieza y termina (como con las tareas de fondo). */
  bus?: BusActividad
  identidad?: PerfilIdentidad
  /** Notificación de Windows. */
  notificar?: (titulo: string, cuerpo: string) => void
  /** El globo del conejo (el bocadillo del Compañero). Devuelve false si ahora no se puede (panel abierto, oculto). */
  globo?: (texto: string) => boolean | void
  /** La tarea cambió: se manda a la ventana principal y a la propia. */
  alCambio?: (t: VistaSegundoPlano) => void
  /** Al empezar una tarea: abre su ventana sin robar el foco. */
  abrirVentana?: () => void
  ahora?: () => number
}

/** El texto que recibe el modelo: el encargo y que el usuario sigue a lo suyo mientras tanto. */
export function promptSegundoPlano(t: Pick<TareaVista, 'titulo' | 'instruccion'>, cuando: number): string {
  const fecha = new Date(cuando).toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' })
  return [
    `Tarea en segundo plano «${t.titulo}» (${fecha}). El usuario te la encargó y sigue usando Orbe mientras tanto: no está ` +
      'mirando esta conversación. Trabaja hasta terminarla; si algo necesita su permiso, se le pedirá.',
    'No lances otra tarea en segundo plano desde aquí.',
    '',
    t.instruccion,
    '',
    'Cuando acabes, escribe el resultado completo y claro: lo que el usuario necesita saber o decidir. Sin saludos.'
  ].join('\n')
}

const ESTADOS: Record<EjecucionTarea['estado'], EstadoSegundoPlano> = {
  'en-curso': 'trabajando',
  esperando: 'esperando_permiso',
  completada: 'terminada',
  'nada-nuevo': 'terminada',
  error: 'fallida',
  cancelada: 'detenida'
}
const FINALES: ReadonlySet<EstadoSegundoPlano> = new Set(['terminada', 'fallida', 'detenida'])

/** El título por defecto: la primera línea del encargo, recortada por palabras. */
function tituloDe(encargo: string): string {
  const linea = encargo.split('\n').find((l) => l.trim())?.trim().replace(/\s+/g, ' ') ?? 'Tarea'
  if (linea.length <= 60) return linea
  const corte = linea.lastIndexOf(' ', 60)
  return `${linea.slice(0, corte > 30 ? corte : 60).trimEnd()}…`
}

/**
 * Tareas en segundo plano (B10). Decisión del usuario (22-nov): una a la vez, en una ventana propia que se puede mirar
 * y cerrar sin cortarla; al terminar, notificación de Windows y globo del conejo. Mientras tanto el chat sigue libre.
 *
 * No duplica la maquinaria de las tareas de fondo: usa un `ServicioTareas` propio (sin archivo y sin programa), que ya
 * crea un proveedor limpio por ejecución, pide los permisos (con su caducidad de seguridad), cuenta el consumo y sabe
 * cancelar. Va aparte del de las tareas programadas para que una tarea larga aquí no retrase las que tocan a su hora.
 */
export class ServicioSegundoPlano {
  private readonly tareas: ServicioTareas
  private id: string | null = null
  private acciones: string[] = []
  /** Detenida antes de que llegara a empezar (no hay ejecución que lo diga). */
  private detenidaSinEmpezar = false
  /** El último estado que se avisó, para notificar una sola vez cada cambio. */
  private avisado: EstadoSegundoPlano | null = null
  /** Globo pendiente de mostrar (el panel estaba abierto al terminar). */
  private relojGlobo: ReturnType<typeof setInterval> | null = null
  private readonly frases: ReturnType<typeof frases>
  private readonly nombre: string

  constructor(private readonly d: DependenciasSegundoPlano) {
    const perfil = d.identidad ?? perfilDe({ id: 'orbe', nombre: '', trato: '' })
    this.frases = frases(perfil)
    this.nombre = perfil.nombre
    this.tareas = new ServicioTareas({
      archivo: null,
      crearProveedor: d.crearProveedor,
      motivoNoDisponible: d.motivoNoDisponible,
      bus: d.bus,
      contador: d.contador,
      identidad: d.identidad,
      ahora: d.ahora,
      prompt: promptSegundoPlano,
      alAccion: (id, titulo) => {
        if (id !== this.id || this.acciones[this.acciones.length - 1] === titulo) return
        this.acciones = [...this.acciones, titulo].slice(-MAX_ACCIONES)
      },
      // Sin `notificar`: los avisos del segundo plano son los suyos (ventana, notificación y globo), en `cambio`.
      alCambio: () => this.cambio()
    })
  }

  /** Hay una tarea trabajando o esperando un permiso. */
  get ocupado(): boolean {
    return this.tareas.ocupado
  }

  /** Lanza una tarea. Si ya hay una en curso, no la encola: lo dice (una a la vez). */
  iniciar(encargo: string, titulo?: string): InicioSegundoPlano {
    const texto = encargo.replace(/\r\n?/g, '\n').trim()
    if (!texto) return { ok: false, motivo: 'Falta el encargo: qué tiene que hacer.' }
    if (texto.length > INSTRUCCION_MAX) return { ok: false, motivo: `El encargo es demasiado largo (máximo ${INSTRUCCION_MAX} caracteres).` }
    const actual = this.estado()
    if (this.ocupado && actual) {
      return { ok: false, motivo: `Ya hay una tarea en segundo plano: «${actual.titulo}». Espera a que termine o detenla.` }
    }
    if (!this.d.crearProveedor) return { ok: false, motivo: this.d.motivoNoDisponible ?? 'No hay ningún modelo configurado.' }
    // Solo se guarda la última: la anterior (ya terminada) se olvida.
    if (this.id) this.tareas.borrar(this.id)
    this.id = null
    this.acciones = []
    this.detenidaSinEmpezar = false
    this.avisado = null
    this.pararGlobo()
    const nombre = (titulo?.replace(/\s+/g, ' ').trim() || tituloDe(texto)).slice(0, TITULO_MAX)
    const r = this.tareas.guardar({ titulo: nombre, instruccion: texto, programa: { tipo: 'ahora' }, activa: true, soloSiHayAlgo: false })
    if ('error' in r) return { ok: false, motivo: r.error }
    // `guardar` pone la nueva la primera; como se borró la anterior, es la única.
    const id = r.tareas[0]?.id
    if (!id) return { ok: false, motivo: 'No se pudo crear la tarea.' }
    this.id = id
    this.d.abrirVentana?.()
    this.cambio()
    return { ok: true, id }
  }

  /** Detiene la tarea en curso (también «Detener todo»). La ventana se queda con el estado «detenida». */
  detener(): void {
    if (!this.id || !this.ocupado) return
    const e = this.ejecucion()
    if (!e) this.detenidaSinEmpezar = true
    this.tareas.cancelar(this.id)
    this.cambio()
  }

  /** La respuesta a un permiso que pidió la tarea (desde la tarjeta del chat o desde su ventana). */
  responder(confirmacionId: string, permitir: RespuestaPermiso): void {
    if (this.id) this.tareas.responder(this.id, confirmacionId, permitir)
  }

  /** Es la tarea en segundo plano (para encaminar las respuestas de la tarjeta del chat). */
  esSuya(tareaId: string): boolean {
    return tareaId !== '' && tareaId === this.id
  }

  /** La tarea en curso, o la última; null si nunca hubo ninguna. */
  estado(): VistaSegundoPlano | null {
    const tarea = this.tarea()
    if (!tarea) return null
    const e = tarea.ultima
    const estado: EstadoSegundoPlano = this.detenidaSinEmpezar ? 'detenida' : e ? ESTADOS[e.estado] : 'trabajando'
    const final = FINALES.has(estado)
    return {
      id: tarea.id,
      titulo: tarea.titulo,
      encargo: tarea.instruccion,
      estado,
      inicio: e?.inicio ?? tarea.creada,
      ...(e?.fin ? { fin: e.fin } : {}),
      ...(e?.paso && !final ? { progreso: e.paso } : {}),
      ...(final && e?.resultado ? { resultado: e.resultado } : {}),
      ...(e?.permiso ? { permiso: { ...e.permiso } } : {}),
      acciones: [...this.acciones]
    }
  }

  /** La tarea tal como la ven las tareas de fondo, solo mientras espera un permiso (para la tarjeta del chat). */
  tareaConPermiso(): TareaVista | null {
    const t = this.tarea()
    return t?.ultima?.permiso ? t : null
  }

  /** Al salir de Orbe. */
  cerrar(): void {
    this.pararGlobo()
    this.tareas.detener()
  }

  private pararGlobo(): void {
    if (this.relojGlobo) clearInterval(this.relojGlobo)
    this.relojGlobo = null
  }

  private tarea(): TareaVista | null {
    return this.id ? (this.tareas.estado().tareas.find((t) => t.id === this.id) ?? null) : null
  }

  private ejecucion(): EjecucionTarea | null {
    return this.tarea()?.ultima ?? null
  }

  private cambio(): void {
    const vista = this.estado()
    if (!vista) return
    if (vista.estado !== this.avisado) {
      this.avisado = vista.estado
      this.avisar(vista)
    }
    this.d.alCambio?.(vista)
  }

  /** Avisos fuera de la ventana: al pedir permiso y al terminar (notificación de Windows y globo del conejo). */
  private avisar(t: VistaSegundoPlano): void {
    const resumen = (t.resultado ?? '').replace(/\s+/g, ' ').slice(0, 180)
    const globo = (texto: string): void => {
      const intentar = (): boolean => {
        try {
          return this.d.globo?.(texto) !== false
        } catch {
          return true // falló de verdad: queda la notificación, no se insiste
        }
      }
      this.pararGlobo()
      if (intentar()) return
      // El globo solo cabe con el conejo plegado y a la vista (como los del Compañero): sale en cuanto se pliegue.
      const hasta = (this.d.ahora ?? Date.now)() + GLOBO_PLAZO_MS
      this.relojGlobo = setInterval(() => {
        if (intentar() || (this.d.ahora ?? Date.now)() > hasta) this.pararGlobo()
      }, GLOBO_REINTENTO_MS)
      this.relojGlobo.unref?.()
    }
    switch (t.estado) {
      case 'esperando_permiso':
        this.d.notificar?.(this.frases.tareaPermiso(t.titulo), `${t.permiso?.titulo ?? 'Necesita tu permiso'}. Respóndelo en el chat de ${this.nombre} o en la ventana de la tarea.`)
        break
      case 'terminada':
        this.d.notificar?.(this.frases.tareaTerminada(t.titulo), resumen || 'Hecha.')
        globo(`Terminé «${t.titulo}». ${resumen ? `${resumen.slice(0, 120)}${resumen.length > 120 ? '…' : ''}` : ''}`.trim())
        break
      case 'fallida':
        this.d.notificar?.(this.frases.tareaFallida(t.titulo), resumen || 'No se pudo terminar.')
        globo(`No pude terminar «${t.titulo}». Mira su ventana para ver qué pasó.`)
        break
      default:
        // «trabajando» y «detenida» (la detuvo el usuario: ya lo sabe) no avisan.
        break
    }
  }
}
