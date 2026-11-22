import { definicionSecreto, type ConectorVista, type ResultadoGuia, type SecretoVista, type VistaConectores } from '../../shared/cofre'
import { estadoSecretoVisible } from '../cofre/mascara'
import { esVisible, estaConfigurado, fichaConector, fichasConectores } from './catalogo'

/** Lo que el controlador necesita: lectura del cofre (solo aquí, en el proceso principal), el ajuste y el navegador. */
export interface DepsVistaConectores {
  cofre: { leer(clave: string): unknown; estado(): Record<string, boolean> }
  desarrollador(): boolean
  fijarDesarrollador(activo: boolean): void
  /** Abre una dirección en el navegador del usuario (`shell.openExternal`). */
  abrir(url: string): Promise<void>
}

const CLAVE_VISION = 'vision.clave'

/**
 * Lo que hay detrás de los canales de Ajustes → Conectores. Todo lo que devuelve pasa por `estadoSecretoVisible`:
 * nunca un valor, como mucho `••••1234`.
 */
export class ControladorConectores {
  constructor(private readonly deps: DepsVistaConectores) {}

  private secreto(clave: string, leer: (c: string) => unknown): SecretoVista {
    const def = definicionSecreto(clave)
    return {
      ...estadoSecretoVisible(clave, leer(clave)),
      nombre: def?.nombre ?? clave,
      ayuda: def?.ayuda ?? '',
      manual: def?.manual ?? true
    }
  }

  vista(): VistaConectores {
    const desarrollador = this.deps.desarrollador()
    let leer: (c: string) => unknown
    let error: string | undefined
    try {
      this.deps.cofre.estado()
      leer = (c) => this.deps.cofre.leer(c)
    } catch (e) {
      // Sin cofre se pinta igual la lista (con todo «sin guardar») y el motivo.
      error = e instanceof Error ? e.message : 'El cofre no está disponible.'
      leer = () => undefined
    }
    const conectores: ConectorVista[] = fichasConectores()
      .filter((f) => esVisible(f, desarrollador))
      .map((f) => ({
        id: f.id,
        nombre: f.nombre,
        descripcion: f.descripcion,
        visibilidad: f.visibilidad,
        guia: f.guia,
        configurado: estaConfigurado(f.id, (c) => leer(c) !== undefined),
        secretos: f.secretos.map((c) => this.secreto(c, leer))
      }))
    return { disponible: error === undefined, ...(error ? { error } : {}), desarrollador, conectores, vision: this.secreto(CLAVE_VISION, leer) }
  }

  fijarDesarrollador(activo: unknown): VistaConectores {
    if (typeof activo === 'boolean') this.deps.fijarDesarrollador(activo)
    return this.vista()
  }

  /** «Cómo configurarlo»: la dirección sale del catálogo, nunca de la interfaz. */
  async guia(id: unknown): Promise<ResultadoGuia> {
    const ficha = fichaConector(id)
    if (!ficha) return { ok: false, error: 'Ese conector no existe.' }
    let abierta = true
    try {
      await this.deps.abrir(ficha.guia.url)
    } catch {
      abierta = false
    }
    return { ok: true, url: ficha.guia.url, pasos: ficha.guia.pasos, abierta }
  }
}
