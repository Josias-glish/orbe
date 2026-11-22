import { INSTRUCCION_MAX, TITULO_MAX } from '../../tareas/programa'
import type { InicioSegundoPlano } from '../../segundo-plano/servicio'
import { definirHerramienta, type Herramienta } from '../tipos'
import { crearEsquema, crearValidador, recortar } from '../validacion'

const campos = {
  encargo: {
    tipo: 'texto',
    descripcion: 'Qué tiene que hacer, completo y autosuficiente (no verá esta conversación): objetivo, datos y cómo entregar el resultado.',
    max: INSTRUCCION_MAX
  },
  titulo: { tipo: 'texto', descripcion: 'Nombre corto para su ventana (opcional).', max: TITULO_MAX, opcional: true }
} as const

/**
 * `segundo_plano_iniciar` (B10): lanza una tarea larga en su propia ventana mientras el usuario sigue usando Orbe.
 * Es libre: no hace nada por sí misma; cada acción de la tarea pide su permiso como siempre.
 */
export function crearHerramientaSegundoPlano(iniciar: (encargo: string, titulo?: string) => InicioSegundoPlano): Herramienta {
  return definirHerramienta<{ encargo: string; titulo?: string }>({
    nombre: 'segundo_plano_iniciar',
    descripcion:
      'Lanza una tarea larga en segundo plano (investigar, preparar un documento, revisar algo con calma): se hace en su propia ventana ' +
      'mientras el usuario sigue usando Orbe, y al terminar se le avisa. Solo una a la vez. Úsala cuando el trabajo vaya a llevar ' +
      'muchos pasos o el usuario lo pida «en segundo plano»; después dile en una frase que ya está en marcha.',
    esquema: crearEsquema(campos),
    nivel: 'libre',
    validar: crearValidador<{ encargo: string; titulo?: string }>(campos),
    describir: (e) => `En segundo plano: ${recortar(e.titulo ?? e.encargo, 60)}`,
    async ejecutar(e) {
      const r = iniciar(e.encargo, e.titulo)
      if (!r.ok) return { texto: `No se lanzó: ${r.motivo}` }
      return { texto: 'En marcha en segundo plano, en su propia ventana. Avisaré al usuario cuando termine; no esperes al resultado.' }
    }
  })
}
