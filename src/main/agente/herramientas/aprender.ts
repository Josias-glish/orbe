import { buscarSensible } from '../../memoria/secretos'
import type { RegistroCapacidades } from '../../../shared/capacidades'
import { MAX_SKILL, NOMBRE_SKILL, type AlmacenSkills } from '../../skills/almacen'
import { crearRegistroCapacidades, IDS_RESERVADOS, MAX_SKILL_ECC } from '../../skills/registro'
import { definirHerramienta, type Herramienta } from '../tipos'
import { crearEsquema, crearValidador } from '../validacion'

const camposUsar = {
  nombre: { tipo: 'texto', descripcion: 'Id de la skill, tal como sale en «Skills» o en buscar_skill (p. ej. «mi-voz» o «ecc:rust-patterns»).', max: 80 }
} as const

const camposBuscar = { texto: { tipo: 'texto', descripcion: 'Qué quieres hacer, en pocas palabras (p. ej. «revisar código Rust»).', max: 300 } } as const

const camposProponer = {
  tipo: { tipo: 'opcion', descripcion: '«recuerdo» para un dato o preferencia; «skill» para una forma de hacer una tarea.', valores: ['recuerdo', 'skill'] },
  nombre: { tipo: 'texto', descripcion: 'Solo para skill: nombre corto en minúsculas con guiones (p. ej. «reel-morfy»). Si existe, se mejora esa.', max: 40, opcional: true },
  descripcion: { tipo: 'texto', descripcion: 'Una línea: qué es o cuándo usar la skill.', max: 200 },
  contenido: { tipo: 'texto', descripcion: 'El recuerdo, o las instrucciones completas de la skill en Markdown (sin código para ejecutar).', max: MAX_SKILL }
} as const

type Propuesta = { tipo: 'recuerdo' | 'skill'; nombre?: string; descripcion: string; contenido: string }

/**
 * `usar_skill`, `proponer_aprendizaje` y `buscar_skill`. Usar y buscar leen del registro de capacidades (skills del
 * usuario, de Orbe, `mi-voz` y las de ECC); sin registro, solo ven las del usuario.
 */
export function crearHerramientasAprender(
  skills: AlmacenSkills,
  guardarRecuerdo: (texto: string) => { ok: boolean; error?: string },
  registro: RegistroCapacidades = crearRegistroCapacidades({ skills })
): Herramienta[] {
  const usar = definirHerramienta<{ nombre: string }>({
    nombre: 'usar_skill',
    descripcion:
      'Carga las instrucciones de una skill por su id (las de Orbe y del usuario están en «Skills»; las de ECC, «ecc:…», se encuentran con ' +
      'buscar_skill). Úsala antes de una tarea que encaje con una.',
    esquema: crearEsquema(camposUsar),
    nivel: 'libre',
    validar: crearValidador<{ nombre: string }>(camposUsar),
    // Las skills de ECC son largas: el texto entero cabe, con margen para la cabecera.
    maxResultado: MAX_SKILL_ECC + 2000,
    describir: (e) => `Leyendo la skill ${e.nombre}`,
    async ejecutar(e) {
      const id = e.nombre.trim().toLowerCase()
      const cuerpo = registro.leerSkill(id)
      if (cuerpo === null) {
        const propias = registro.skills().filter((s) => s.origen !== 'ecc').map((s) => s.id)
        return { texto: `No hay ninguna skill «${e.nombre}». Disponibles: ${propias.join(', ') || 'ninguna'}. Para las de ECC, usa buscar_skill.` }
      }
      const descripcion = registro.skills().find((s) => s.id === id)?.descripcion ?? ''
      // Solo las del usuario se pueden mejorar con proponer_aprendizaje; las de ECC, Orbe y Claude no son suyas aquí.
      const delUsuario = registro.skills().some((s) => s.id === id && s.origen === 'usuario')
      return {
        texto:
          `Skill «${id}»${descripcion ? ` (${descripcion})` : ''}:\n\n${cuerpo}` +
          (delUsuario
            ? '\n\nAl terminar, si viste algo que la haría mejor, propónselo al usuario con proponer_aprendizaje (misma skill, texto completo mejorado).'
            : '')
      }
    }
  })

  const buscar = definirHerramienta<{ texto: string }>({
    nombre: 'buscar_skill',
    descripcion:
      'Busca entre todas las skills y agentes (incluidos los cientos de ECC) los más afines a una tarea. Devuelve id y descripción; ' +
      'luego carga la skill con usar_skill o pasa el agente a ecc_tarea.',
    esquema: crearEsquema(camposBuscar),
    nivel: 'libre',
    validar: crearValidador<{ texto: string }>(camposBuscar),
    describir: (e) => `Buscando skills para: ${e.texto.slice(0, 60)}`,
    async ejecutar(e) {
      const c = registro.candidatos(e.texto, 8)
      if (c.skills.length === 0 && c.agentes.length === 0) return { texto: `No encuentro skills ni agentes para «${e.texto}». Prueba con otras palabras.` }
      return {
        texto: [
          c.skills.length ? 'Skills (cárgalas con usar_skill):' : '',
          ...c.skills.map((s) => `- ${s.id}: ${s.descripcion}`),
          c.agentes.length ? 'Agentes:' : '',
          ...c.agentes.map((a) => `- ${a.id}: ${a.descripcion}`)
        ]
          .filter(Boolean)
          .join('\n')
      }
    }
  })

  const proponer = definirHerramienta<Propuesta>({
    nombre: 'proponer_aprendizaje',
    descripcion:
      'Propone al usuario guardar algo aprendido: un recuerdo (dato o preferencia) o una skill (cómo hacer una tarea). Úsala cuando te ' +
      'corrija («no, así no…», «la próxima vez…») o cuando una skill pueda mejorar. Nada se guarda sin que el usuario lo apruebe en ese momento.',
    esquema: crearEsquema(camposProponer),
    nivel: 'libre',
    validar: crearValidador<Propuesta>(camposProponer),
    describir: (e) => (e.tipo === 'skill' ? `Proponiendo la skill ${e.nombre ?? ''}` : 'Proponiendo un recuerdo'),
    async ejecutar(e, ctx) {
      const sensible = buscarSensible(`${e.descripcion}\n${e.contenido}`)
      if (sensible) return { texto: `No se propone: parece contener ${sensible}, y eso no se guarda.` }
      const nombre = e.nombre?.trim().toLowerCase()
      if (e.tipo === 'skill' && (!nombre || !NOMBRE_SKILL.test(nombre))) return { texto: 'Falta un nombre válido para la skill (minúsculas, números y guiones).' }
      // mi-voz viene de Claude y asesoria-escritura de Orbe: una skill del usuario con ese nombre no se crea.
      if (e.tipo === 'skill' && IDS_RESERVADOS.has(nombre!)) return { texto: `«${nombre}» es una skill fija de Orbe: elige otro nombre.` }
      const existe = e.tipo === 'skill' && skills.leer(nombre!) !== null
      // Siempre se pregunta, también en modo auto: aprender es decisión del usuario.
      const ok = await ctx.preguntar({
        titulo: e.tipo === 'recuerdo' ? '¿Guardo esto en tu memoria?' : existe ? `¿Mejoro la skill «${nombre}»?` : `¿Creo la skill «${nombre}»?`,
        detalle: `${e.descripcion}\n\n${e.contenido}`,
        etiquetaPermitir: 'Sí, guárdalo',
        porTarea: false
      })
      if (!ok) return { texto: 'El usuario no quiso guardarlo. No insistas.' }
      if (e.tipo === 'recuerdo') {
        const r = guardarRecuerdo(e.contenido)
        return { texto: r.ok ? 'Guardado en la memoria del usuario.' : `No se guardó: ${r.error}` }
      }
      skills.guardar({ nombre: nombre!, descripcion: e.descripcion.replace(/\s+/g, ' ').trim(), cuerpo: e.contenido.trim() })
      return { texto: existe ? `Skill «${nombre}» mejorada (la versión anterior quedó guardada).` : `Skill «${nombre}» creada.` }
    }
  })

  return [usar, proponer, buscar]
}
