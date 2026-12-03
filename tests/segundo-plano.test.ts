import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManejadoresTurno, ProveedorChat } from '../src/main/chat/proveedor'
import type { TurnoEntrada } from '../src/main/chat/contenido'
import { crearHerramientaSegundoPlano } from '../src/main/agente/herramientas/segundo-plano'
import { ServicioSegundoPlano, type DependenciasSegundoPlano } from '../src/main/segundo-plano/servicio'
import type { VistaSegundoPlano } from '../src/shared/tipos'

/** Un proveedor de mentira que trabaja hasta que se le suelta (o se le cancela), y puede pedir un permiso. */
class ProveedorFalso implements ProveedorChat {
  readonly nombre = 'api' as const
  readonly modelo = 'claude-haiku-5-5'
  texto = ''
  private soltar: (() => void) | null = null
  constructor(private readonly opciones: { respuesta?: string; permiso?: boolean; acciones?: string[] } = {}) {}
  async enviar(turno: TurnoEntrada, m: ManejadoresTurno) {
    this.texto = turno.texto
    m.alUso?.({ entrada: 10, salida: 5 })
    for (const titulo of this.opciones.acciones ?? []) m.alAccion?.({ accionId: titulo, herramienta: 'x', titulo, parametros: '', estado: 'en_curso' })
    if (this.opciones.permiso) {
      const ok = await m.confirmar!({ herramienta: 'abrir', titulo: 'Abrir la calculadora', detalle: 'calc.exe', peligrosa: false } as never)
      m.alTexto(ok ? 'Abierta.' : 'No me dejaste.')
      return { motivo: 'completo' as const }
    }
    const cancelado = await new Promise<boolean>((r) => (this.soltar = () => r(false), this.cancelar = () => r(true)))
    if (cancelado) return { motivo: 'cancelado' as const }
    m.alTexto(this.opciones.respuesta ?? 'Informe listo: tres hallazgos.')
    return { motivo: 'completo' as const }
  }
  terminar(): void {
    this.soltar?.()
  }
  cancelar(): void {}
  reiniciar() {}
  cerrar() {}
}

const esperar = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

function crear(proveedores: ProveedorFalso[], extra: Partial<DependenciasSegundoPlano> = {}) {
  const eventos: VistaSegundoPlano[] = []
  const avisos: Array<{ titulo: string; cuerpo: string }> = []
  const globos: string[] = []
  let ventanas = 0
  let n = 0
  const servicio = new ServicioSegundoPlano({
    crearProveedor: () => proveedores[n++]!,
    notificar: (titulo, cuerpo) => avisos.push({ titulo, cuerpo }),
    globo: (texto) => void globos.push(texto),
    abrirVentana: () => void ventanas++,
    alCambio: (t) => eventos.push(t),
    ...extra
  })
  return { servicio, eventos, avisos, globos, ventanas: () => ventanas }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('ServicioSegundoPlano', () => {
  it('lanza una tarea con un proveedor limpio, abre su ventana y al terminar avisa con notificación y globo', async () => {
    const p = new ProveedorFalso({ acciones: ['Buscando: precios', 'Leyendo: web'] })
    const { servicio, eventos, avisos, globos, ventanas } = crear([p])
    const r = servicio.iniciar('Investiga precios de cámaras\ncon detalle', 'Cámaras')
    expect(r.ok).toBe(true)
    expect(ventanas()).toBe(1)
    await esperar()
    expect(p.texto).toContain('Investiga precios de cámaras')
    expect(p.texto).toContain('segundo plano')
    expect(servicio.estado()).toMatchObject({ titulo: 'Cámaras', estado: 'trabajando', acciones: ['Buscando: precios', 'Leyendo: web'] })
    expect(servicio.ocupado).toBe(true)

    p.terminar()
    await esperar()
    const fin = servicio.estado()!
    expect(fin).toMatchObject({ estado: 'terminada', resultado: 'Informe listo: tres hallazgos.' })
    expect(fin.fin).toBeTypeOf('number')
    expect(servicio.ocupado).toBe(false)
    expect(eventos.map((e) => e.estado)).toContain('trabajando')
    expect(eventos[eventos.length - 1]!.estado).toBe('terminada')
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.cuerpo).toContain('tres hallazgos')
    expect(globos).toHaveLength(1)
    expect(globos[0]).toContain('Terminé «Cámaras»')
  })

  it('una a la vez: la segunda se rechaza con motivo mientras la primera sigue', async () => {
    const p = new ProveedorFalso()
    const { servicio } = crear([p, new ProveedorFalso()])
    expect(servicio.iniciar('Primera tarea').ok).toBe(true)
    await esperar()
    const segunda = servicio.iniciar('Segunda tarea')
    expect(segunda).toMatchObject({ ok: false })
    expect(!segunda.ok && segunda.motivo).toContain('«Primera tarea»')
    p.terminar()
    await esperar()
    // Terminada la primera, ya se puede lanzar otra (y la ventana empieza de cero).
    expect(servicio.iniciar('Segunda tarea').ok).toBe(true)
    expect(servicio.estado()).toMatchObject({ titulo: 'Segunda tarea', estado: 'trabajando', acciones: [] })
  })

  it('Detener la corta: queda «detenida», sin notificación ni globo', async () => {
    const p = new ProveedorFalso()
    const { servicio, avisos, globos } = crear([p])
    servicio.iniciar('Algo largo')
    await esperar()
    servicio.detener()
    await esperar()
    expect(servicio.estado()!.estado).toBe('detenida')
    expect(servicio.ocupado).toBe(false)
    expect(avisos).toHaveLength(0)
    expect(globos).toHaveLength(0)
  })

  it('sin tope de duración: tras horas trabajando sigue en marcha', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    const p = new ProveedorFalso()
    const { servicio } = crear([p])
    servicio.iniciar('Tarea de horas')
    await vi.advanceTimersByTimeAsync(5 * 3_600_000)
    expect(servicio.estado()!.estado).toBe('trabajando')
    p.terminar()
    await vi.advanceTimersByTimeAsync(0)
    expect(servicio.estado()!.estado).toBe('terminada')
  })

  it('el permiso que pide sale para la tarjeta del chat y se responde desde ahí o desde su ventana', async () => {
    const { servicio, avisos } = crear([new ProveedorFalso({ permiso: true })])
    const r = servicio.iniciar('Abre la calculadora')
    await esperar()
    const vista = servicio.estado()!
    expect(vista.estado).toBe('esperando_permiso')
    expect(vista.permiso?.titulo).toBe('Abrir la calculadora')
    const enTareas = servicio.tareaConPermiso()
    expect(enTareas?.ultima?.permiso?.confirmacionId).toBe(vista.permiso!.confirmacionId)
    expect(r.ok && servicio.esSuya(r.id)).toBe(true)
    expect(servicio.esSuya('otra')).toBe(false)
    expect(avisos[0]!.titulo).toMatch(/te necesita/)

    servicio.responder(vista.permiso!.confirmacionId, true)
    await esperar()
    expect(servicio.estado()).toMatchObject({ estado: 'terminada', resultado: 'Abierta.' })
    expect(servicio.tareaConPermiso()).toBeNull()
  })

  it('si el globo no cabe (panel abierto), sale en cuanto se puede', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    let cabe = false
    const globos: string[] = []
    const p = new ProveedorFalso()
    const { servicio } = crear([p], { globo: (texto) => (cabe ? (globos.push(texto), true) : false) })
    servicio.iniciar('Algo', 'Informe')
    await vi.advanceTimersByTimeAsync(0)
    p.terminar()
    await vi.advanceTimersByTimeAsync(3000)
    expect(globos).toHaveLength(0)
    cabe = true
    await vi.advanceTimersByTimeAsync(2000)
    expect(globos).toEqual([expect.stringContaining('Terminé «Informe»')])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(globos).toHaveLength(1)
  })

  it('sin modelo configurado, lo dice', () => {
    const { servicio } = crear([], { crearProveedor: null, motivoNoDisponible: 'Falta el CLI.' })
    expect(servicio.iniciar('x')).toEqual({ ok: false, motivo: 'Falta el CLI.' })
    expect(servicio.estado()).toBeNull()
  })
})

describe('segundo_plano_iniciar', () => {
  const ctx = { senal: new AbortController().signal, preguntar: async () => true, vigilar: () => {}, permitirLocal: false }

  it('valida la entrada y cuenta si se lanzó o por qué no', async () => {
    const llamadas: Array<[string, string | undefined]> = []
    let ok = true
    const h = crearHerramientaSegundoPlano((encargo, titulo) => {
      llamadas.push([encargo, titulo])
      return ok ? { ok: true, id: 'a' } : { ok: false, motivo: 'Ya hay una tarea en segundo plano: «X».' }
    })
    expect(h.nivel).toBe('libre')
    expect(h.validar({}).ok).toBe(false)
    const v = h.validar({ encargo: 'Prepara el resumen', titulo: 'Resumen' })
    expect(v.ok).toBe(true)
    expect((await h.ejecutar(v.ok ? v.valor : null, ctx)).texto).toMatch(/En marcha/)
    expect(llamadas).toEqual([['Prepara el resumen', 'Resumen']])
    ok = false
    expect((await h.ejecutar(v.ok ? v.valor : null, ctx)).texto).toMatch(/No se lanzó: Ya hay una tarea/)
  })
})
