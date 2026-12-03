import type { Herramienta } from '../agente/tipos'
import { tacharPatrones } from '../cofre/patrones'

export type Tachador = (texto: string) => string

/** Secretos más cortos que esto no se tachan: tacharían palabras normales (igual que en el cofre). */
const LARGO_MIN = 8

/**
 * La última red antes de enseñar o guardar un texto (D15): quita los valores del cofre, las claves del `.env` que
 * se pasen en `extras` y todo lo que tenga forma de clave aunque no esté guardado en ningún sitio.
 */
export function crearTachador(cofre: { tachar(texto: string): string }, extras: () => readonly string[] = () => []): Tachador {
  return (texto) => {
    let salida = cofre.tachar(texto)
    for (const v of [...extras()].sort((a, b) => b.length - a.length)) {
      if (v && v.length >= LARGO_MIN) salida = salida.split(v).join('[secreto]')
    }
    return tacharPatrones(salida)
  }
}

/**
 * Envuelve una herramienta de conector para que ni su resultado ni sus errores lleven un secreto al chat, a
 * Actividad o al modelo (un servicio que devuelve la URL con el token, un error que repite la cabecera…).
 */
export function conTachado(h: Herramienta, tachar: Tachador): Herramienta {
  return {
    ...h,
    describir: (e) => tachar(h.describir(e)),
    async ejecutar(entrada, ctx) {
      try {
        const r = await h.ejecutar(entrada, ctx)
        return { ...r, texto: tachar(r.texto) }
      } catch (e) {
        // Se conserva la clase del error (AccionProhibida cuenta como «no permitida»): solo cambia el mensaje.
        if (e instanceof Error) {
          e.message = tachar(e.message)
          // La pila copia el mensaje de cuando se creó el error.
          if (e.stack) e.stack = tachar(e.stack)
          throw e
        }
        throw new Error(tachar(String(e)))
      }
    }
  }
}

export function conTachadoTodas(herramientas: readonly Herramienta[], tachar: Tachador): Herramienta[] {
  return herramientas.map((h) => conTachado(h, tachar))
}
