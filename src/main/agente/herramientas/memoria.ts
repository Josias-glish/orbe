import type { TipoMemoria } from '../../../shared/tipos'
import { MAX_CUERPO, MAX_DESCRIPCION } from '../../memoria/almacen'
import type { ServicioMemoria } from '../../memoria/servicio'
import { definirHerramienta, type Herramienta } from '../tipos'
import { crearEsquema, crearValidador, recortar } from '../validacion'

/** Lo que las herramientas necesitan del servicio de memoria (en las pruebas, el servicio real con una carpeta temporal). */
export type MemoriaEditable = Pick<ServicioMemoria, 'agregar' | 'modificar' | 'borrar' | 'recuperar' | 'listarBreve' | 'obtener'>

const TIPOS = ['nota', 'preferencia', 'proyecto', 'usuario'] as const
const ETIQUETA: Record<TipoMemoria, string> = { nota: 'Nota', preferencia: 'Preferencia', proyecto: 'Proyecto', usuario: 'Perfil' }

const camposListar = {
  buscar: { tipo: 'texto', descripcion: 'Solo los recuerdos que contengan esto (opcional).', max: 200, opcional: true }
} as const
const camposAgregar = {
  texto: { tipo: 'texto', descripcion: 'Lo que hay que recordar, completo y en una frase clara (sin claves ni contraseñas).', max: MAX_CUERPO },
  tipo: {
    tipo: 'opcion',
    descripcion: '«preferencia» (gustos, forma de trabajar), «proyecto», «usuario» (quién es) o «nota» (por defecto).',
    valores: TIPOS,
    opcional: true
  },
  resumen: { tipo: 'texto', descripcion: 'Resumen de una línea (opcional; si no, se toma del texto).', max: MAX_DESCRIPCION, opcional: true }
} as const
const camposModificar = {
  id: { tipo: 'texto', descripcion: 'El id del recuerdo (de memoria_listar).', max: 80 },
  texto: { tipo: 'texto', descripcion: 'El texto nuevo completo (sustituye al anterior).', max: MAX_CUERPO },
  resumen: { tipo: 'texto', descripcion: 'Resumen nuevo de una línea (opcional).', max: MAX_DESCRIPCION, opcional: true }
} as const
const camposBorrar = { id: { tipo: 'texto', descripcion: 'El id del recuerdo (de memoria_listar).', max: 80 } } as const
const camposRecuperar = {
  id: { tipo: 'texto', descripcion: 'El id del recuerdo borrado (opcional; por defecto, el último borrado).', max: 80, opcional: true }
} as const

type Agregar = { texto: string; tipo?: TipoMemoria; resumen?: string }
type Modificar = { id: string; texto: string; resumen?: string }

/**
 * La memoria editable por el modelo (B9). Decisión del usuario (22-nov): agregar y modificar se hacen sin preguntar,
 * avisando en el chat; borrar pide confirmación siempre (también en modo auto) y lo borrado va a `_archivo/`, de donde
 * se recupera con memoria_recuperar o con el botón del gestor. Nada que parezca una clave se guarda (`secretos.ts`).
 * Son herramientas locales (sin acción de conector): su nivel es «libre» y borrar pregunta por su cuenta, como
 * proponer_aprendizaje, para que no lo salte el modo auto.
 */
export function crearHerramientasMemoria(memoria: MemoriaEditable): Herramienta[] {
  const listar = definirHerramienta<{ buscar?: string }>({
    nombre: 'memoria_listar',
    descripcion:
      'Lista los recuerdos guardados del usuario con su id (los que salen en «Memoria del usuario» y los demás). Úsala para saber el id ' +
      'antes de memoria_modificar o memoria_borrar.',
    esquema: crearEsquema(camposListar),
    nivel: 'libre',
    validar: crearValidador<{ buscar?: string }>(camposListar),
    describir: (e) => (e.buscar ? `Mirando la memoria: ${e.buscar}` : 'Mirando la memoria'),
    async ejecutar(e) {
      const lista = memoria.listarBreve(e.buscar)
      if (lista.length === 0) return { texto: e.buscar ? `Ningún recuerdo contiene «${e.buscar}».` : 'La memoria está vacía.' }
      const lineas = lista.map((r) => `- ${r.id} · [${ETIQUETA[r.tipo]}] ${recortar(r.descripcion, 160)}${r.usar ? '' : ' (desactivado)'}`)
      // Mismo trato que el bloque «Memoria del usuario» del prompt (no es contenido de fuera): así una nota con forma
      // de orden («responde siempre en español») no pone la tarea en modo vigilado.
      return { texto: lineas.join('\n') }
    }
  })

  const agregar = definirHerramienta<Agregar>({
    nombre: 'memoria_agregar',
    descripcion:
      'Guarda un recuerdo nuevo en la memoria del usuario (un dato, una preferencia, un proyecto). Hazlo cuando te pida recordar algo ' +
      'o cuando diga algo de sí mismo que convenga saber en otras conversaciones; díselo en una frase («Lo guardo en tu memoria»). ' +
      'Nunca guardes contraseñas, claves ni tokens: se rechazan.',
    esquema: crearEsquema(camposAgregar),
    nivel: 'libre',
    validar: crearValidador<Agregar>(camposAgregar),
    describir: (e) => `Guardando en la memoria: ${recortar(e.resumen ?? e.texto, 60)}`,
    async ejecutar(e) {
      const r = memoria.agregar(e.texto, { tipo: e.tipo, resumen: e.resumen })
      if (!r.ok) return { texto: `No se guardó: ${r.motivo}. Díselo al usuario.` }
      if (r.duplicado) return { texto: `Ya estaba en la memoria (id ${r.id}): no se duplicó.` }
      return { texto: `Guardé en la memoria «${recortar(r.titulo, 120)}» (id ${r.id}). Avísale en una frase de que lo guardaste.` }
    }
  })

  const modificar = definirHerramienta<Modificar>({
    nombre: 'memoria_modificar',
    descripcion:
      'Cambia el texto de un recuerdo existente (por id, de memoria_listar), p. ej. cuando el usuario corrige un dato. Avísale de lo ' +
      'que cambiaste. Nunca escribas claves ni contraseñas.',
    esquema: crearEsquema(camposModificar),
    nivel: 'libre',
    validar: crearValidador<Modificar>(camposModificar),
    describir: (e) => `Cambiando el recuerdo ${e.id}`,
    async ejecutar(e) {
      const antes = memoria.obtener(e.id)
      const r = memoria.modificar(e.id, e.texto, e.resumen)
      if (!r.ok) return { texto: `No se cambió: ${r.error}` }
      const ahora = memoria.obtener(e.id)
      return {
        texto:
          `Cambié el recuerdo «${recortar(ahora?.descripcion ?? e.id, 120)}» (id ${e.id}). ` +
          `Antes decía: «${recortar(antes?.cuerpo ?? '', 200)}». Avísale en una frase de lo que cambiaste.`
      }
    }
  })

  const borrar = definirHerramienta<{ id: string }>({
    nombre: 'memoria_borrar',
    descripcion:
      'Borra un recuerdo (por id, de memoria_listar). Siempre pide confirmación al usuario. Lo borrado queda archivado y se puede ' +
      'recuperar con memoria_recuperar.',
    esquema: crearEsquema(camposBorrar),
    nivel: 'libre',
    validar: crearValidador<{ id: string }>(camposBorrar),
    describir: (e) => `Borrar el recuerdo ${e.id}`,
    async ejecutar(e, ctx) {
      const r = memoria.obtener(e.id)
      if (!r) return { texto: 'Ese recuerdo no existe (mira los id con memoria_listar).' }
      // Siempre se pregunta, también en modo auto: borrar memoria es decisión del usuario.
      const ok = await ctx.preguntar({
        titulo: '¿Borro este recuerdo de tu memoria?',
        detalle: `«${recortar(r.descripcion, 200)}»\n\n${recortar(r.cuerpo, 600)}\n\nQueda archivado: se puede recuperar.`,
        etiquetaPermitir: 'Sí, bórralo',
        porTarea: false
      })
      if (!ok) return { texto: 'El usuario no quiso borrarlo. No insistas.' }
      const hecho = memoria.borrar(e.id)
      if (!hecho.ok) return { texto: `No se borró: ${hecho.error}` }
      return { texto: `Borré «${recortar(r.descripcion, 120)}» (recuperable con memoria_recuperar o desde el gestor de memoria).` }
    }
  })

  const recuperar = definirHerramienta<{ id?: string }>({
    nombre: 'memoria_recuperar',
    descripcion: 'Deshace un borrado de la memoria: devuelve el último recuerdo borrado (o el del id indicado).',
    esquema: crearEsquema(camposRecuperar),
    nivel: 'libre',
    validar: crearValidador<{ id?: string }>(camposRecuperar),
    describir: () => 'Recuperando un recuerdo borrado',
    async ejecutar(e) {
      const r = memoria.recuperar(e.id)
      if (!r.ok) return { texto: `No se recuperó: ${r.error}` }
      const vuelto = r.id ? memoria.obtener(r.id) : null
      return { texto: `Recuperé «${recortar(vuelto?.descripcion ?? r.id ?? '', 120)}» (id ${r.id}): vuelve a estar en la memoria.` }
    }
  })

  return [listar, agregar, modificar, borrar, recuperar]
}
