import { SKILL_MI_VOZ, type DecisionRouter, type DescripcionModo, type IdModo } from '../../shared/modos'

/**
 * Los 6 modos de Orbe (decisión del usuario del 22-nov). Las instrucciones viajan delante del turno, nunca en el prompt
 * de sistema: así la caché del prompt no se rompe al cambiar de modo.
 */
export const DESCRIPCIONES_MODOS: Record<IdModo, DescripcionModo> = {
  general: {
    id: 'general',
    nombre: 'General',
    descripcion: 'Charla, preguntas rápidas y dudas sobre lo que Orbe sabe hacer.',
    instrucciones: 'Responde directo y breve.',
    skills: []
  },
  productividad: {
    id: 'productividad',
    nombre: 'Productividad',
    descripcion: 'Recordatorios, tareas programadas, organizar el día, agenda y pendientes.',
    instrucciones: 'Si pide un recordatorio o algo que se repite, créalo como tarea y confirma día y hora. Si falta un dato clave, pregunta solo eso.',
    skills: []
  },
  escritura: {
    id: 'escritura',
    nombre: 'Escritura',
    descripcion: 'Redactar en nombre del usuario (correos, mensajes, publicaciones, respuestas) o aconsejarle cómo escribirle a alguien.',
    instrucciones: 'Escribe como el usuario, no como un asistente. Entrega el texto listo para copiar; nada se envía ni se publica sin su aprobación.',
    skills: [SKILL_MI_VOZ]
  },
  investigacion: {
    id: 'investigacion',
    nombre: 'Investigación',
    descripcion: 'Buscar, comparar y resumir información en internet con sus fuentes.',
    instrucciones: 'Busca antes de afirmar, cita las fuentes y marca «no verificado» lo que no puedas comprobar. Para un estudio con muchas fuentes, usa investigar_a_fondo.',
    skills: []
  },
  programacion: {
    id: 'programacion',
    nombre: 'Programación',
    descripcion: 'Código, scripts, errores y depuración (TypeScript, Rust, Python…).',
    instrucciones: 'Lee el error completo antes de proponer nada; da el cambio mínimo y cómo comprobarlo. Para escribir o revisar mucho código, usa ecc_tarea si la tienes.',
    skills: []
  },
  navegacion: {
    id: 'navegacion',
    nombre: 'Navegación',
    descripcion: 'Abrir webs y aplicaciones y moverse por ellas.',
    instrucciones: 'Abre lo pedido con tus herramientas y comprueba que se abrió. Ante un inicio de sesión, una contraseña, un código o un pago, para y devuélvele el control.',
    skills: []
  }
}

/**
 * El bloque breve que se antepone al turno del modelo principal (como nota de la app, no como texto del usuario: así
 * `Politica` sigue viendo solo lo que escribió él).
 */
export function bloqueModo(d: DecisionRouter): string {
  const m = DESCRIPCIONES_MODOS[d.modo]
  const lineas = [`Modo de este turno (lo eligió Orbe): ${m.nombre}. ${m.instrucciones}`]
  if (d.skill) lineas.push(`Antes de responder, carga la skill «${d.skill}» con usar_skill y síguela.`)
  if (d.agente) lineas.push(`Agente sugerido: «${d.agente}». Delega en él si encaja.`)
  return lineas.join('\n')
}
