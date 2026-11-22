import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { EntradaAgente, EntradaSkill, RegistroCapacidades } from '../../shared/capacidades'
import { SKILL_ASESORIA, SKILL_MI_VOZ } from '../../shared/modos'
import { NOMBRES_PLANTILLAS, type AlmacenAgentes } from '../agentes/perfiles'
import { parsearNota } from '../memoria/formato'
import { MAX_SKILL, type AlmacenSkills } from './almacen'

/** Ids que solo pueden venir de Orbe o de Claude: una skill del usuario con ese nombre no las tapa. */
export const IDS_RESERVADOS: ReadonlySet<string> = new Set([SKILL_MI_VOZ, SKILL_ASESORIA])
/** Nombres de ECC (carpeta de la skill o archivo del agente). El id es `ecc:<nombre>`. */
const NOMBRE_ECC = /^[a-z0-9][a-z0-9-]{0,63}$/
const PREFIJO_ECC = 'ecc:'
/** Las skills de ECC son más largas que las del usuario; se cortan aquí para no inundar el contexto. */
export const MAX_SKILL_ECC = 40_000
const MAX_DESCRIPCION = 300

export interface OpcionesRegistro {
  /** Skills del usuario (carpeta de datos `skills/`). Ahí vive también la copia de respaldo de `mi-voz`. */
  skills: AlmacenSkills
  /** Skills incluidas en Orbe (`resources/skills`, dentro o fuera del instalador). */
  carpetaIncluidas?: string | null
  /** Carpeta de skills sincronizadas de Claude (`~/.claude/skills/synced`), de donde se lee `mi-voz` en vivo. */
  carpetaClaude?: string | null
  /** Carpeta del plugin ECC instalado (la de `rutaPluginInstalado('ecc@ecc')`), o null si no está. */
  pluginEcc?: string | null
  /** Agentes con nombre de Orbe (plantillas y los que cree el usuario). */
  agentes?: AlmacenAgentes | null
}

/** El contrato más `precargar`: la primera lectura de ECC en segundo plano, para llamarla al arrancar. */
export interface RegistroSkills extends RegistroCapacidades {
  precargar(): Promise<void>
}

interface Cabecera {
  nombre: string
  descripcion: string
  cuerpo: string
}

const CABECERA = /^﻿?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

/**
 * Lee la cabecera `name`/`description` de un SKILL.md o de un agente. Usa el formato de la memoria (`parsearNota`) y
 * además entiende las descripciones en bloque de YAML (`description: >-` y líneas sangradas), que ECC usa en algunas.
 * Sin cabecera, o sin descripción, devuelve null: algo así no se ofrece al router.
 */
export function leerCabecera(texto: string, archivo: string): Cabecera | null {
  if (!CABECERA.test(texto)) return null
  const nota = parsearNota(texto, archivo)
  let descripcion = nota.descripcion
  if (/^[>|][-+]?$/.test(descripcion.trim())) {
    const lineas = texto.replace(/\r\n?/g, '\n').split('\n')
    const i = lineas.findIndex((l) => /^description[ \t]*:/.test(l))
    const bloque: string[] = []
    for (const l of lineas.slice(i + 1)) {
      if (!/^[ \t]+\S/.test(l)) break
      bloque.push(l.trim())
    }
    descripcion = bloque.join(' ')
  }
  descripcion = descripcion.replace(/\s+/g, ' ').trim()
  if (!descripcion || descripcion === '---') return null
  if (descripcion.length > MAX_DESCRIPCION) descripcion = `${descripcion.slice(0, MAX_DESCRIPCION - 1).trimEnd()}…`
  return { nombre: nota.nombre, descripcion, cuerpo: nota.cuerpo }
}

function mtime(ruta: string): number | null {
  try {
    return statSync(ruta).mtimeMs
  } catch {
    return null
  }
}

function leerTexto(ruta: string): string | null {
  try {
    return readFileSync(ruta, 'utf8')
  } catch {
    return null
  }
}

/**
 * Solo el principio del archivo: para listar basta la cabecera, y leer enteros los ~3 MB de ECC bloqueaba el proceso
 * principal unos segundos. El texto completo se lee al usar la skill.
 */
function leerInicio(ruta: string, bytes = 8192): string | null {
  let fd: number | null = null
  try {
    fd = openSync(ruta, 'r')
    const b = Buffer.alloc(bytes)
    return b.toString('utf8', 0, readSync(fd, b, 0, bytes, 0))
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

async function leerInicioAsync(ruta: string, bytes = 8192): Promise<string | null> {
  let f: Awaited<ReturnType<typeof open>> | null = null
  try {
    f = await open(ruta, 'r')
    const b = Buffer.alloc(bytes)
    const { bytesRead } = await f.read(b, 0, bytes, 0)
    return b.toString('utf8', 0, bytesRead)
  } catch {
    return null
  } finally {
    await f?.close()
  }
}

function subcarpetas(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    return []
  }
}

/** Una capacidad leída de disco: lo que se lista y el archivo del que sale su texto. */
interface Leida<T> {
  entrada: T
  ruta: string
  max: number
}

/** Un archivo candidato de una carpeta (aún sin leer): su id y de dónde se lee. */
interface Candidato {
  id: string
  ruta: string
}

/**
 * Lee la cabecera de los archivos de una carpeta de solo lectura, con caché: solo se vuelve a leer si cambia la fecha
 * de la carpeta (se añade o quita algo) o se reinstala el plugin en otra ruta. `precargar` hace la primera lectura sin
 * bloquear el proceso principal (con ECC son ~385 archivos y en este PC tardaba 2–4 s); mientras dura, la lista sale
 * vacía en vez de esperar.
 */
class CacheCarpeta<T extends EntradaSkill | EntradaAgente> {
  private clave: string | null = null
  private datos: Array<Leida<T>> = []
  private cargando: string | null = null

  constructor(
    private readonly listar: (dir: string) => Candidato[],
    private readonly crear: (c: Candidato, cab: Cabecera) => Leida<T>,
    private readonly ruta: () => string | null | undefined
  ) {}

  private claveActual(): { dir: string; clave: string } | null {
    const dir = this.ruta()
    const fecha = dir ? mtime(dir) : null
    return dir && fecha !== null ? { dir, clave: `${dir}|${fecha}` } : null
  }

  private leer(candidatos: Candidato[], textos: Array<string | null>): Array<Leida<T>> {
    return candidatos.flatMap((c, i) => {
      const t = textos[i]
      const cab = t == null ? null : leerCabecera(t, basename(c.ruta))
      return cab ? [this.crear(c, cab)] : []
    })
  }

  lista(): Array<Leida<T>> {
    const actual = this.claveActual()
    if ((actual?.clave ?? null) === this.clave) return this.datos
    if (actual && this.cargando === actual.clave) return this.datos
    this.clave = actual?.clave ?? null
    const candidatos = actual ? this.listar(actual.dir) : []
    this.datos = this.leer(candidatos, candidatos.map((c) => leerInicio(c.ruta)))
    return this.datos
  }

  async precargar(): Promise<void> {
    const actual = this.claveActual()
    if (!actual || actual.clave === this.clave || this.cargando === actual.clave) return
    this.cargando = actual.clave
    try {
      const candidatos = this.listar(actual.dir)
      const textos = await Promise.all(candidatos.map((c) => leerInicioAsync(c.ruta)))
      if (this.cargando === actual.clave) {
        this.datos = this.leer(candidatos, textos)
        this.clave = actual.clave
      }
    } finally {
      if (this.cargando === actual.clave) this.cargando = null
    }
  }
}

/** `<dir>/<nombre>/SKILL.md`, solo carpetas con nombre válido. */
function candidatosSkills(dir: string, prefijo: string, valido: RegExp): Candidato[] {
  return subcarpetas(dir)
    .sort()
    .filter((n) => valido.test(n))
    .map((n) => ({ id: `${prefijo}${n}`, ruta: join(dir, n, 'SKILL.md') }))
}

/** `<dir>/<nombre>.md` de ECC. */
function candidatosAgentes(dir: string): Candidato[] {
  try {
    return readdirSync(dir)
      .filter((a) => a.toLowerCase().endsWith('.md') && NOMBRE_ECC.test(a.replace(/\.md$/i, '')))
      .sort()
      .map((a) => ({ id: `${PREFIJO_ECC}${a.replace(/\.md$/i, '')}`, ruta: join(dir, a) }))
  } catch {
    return []
  }
}

/** La copia más reciente de `mi-voz` entre `<carpetaClaude>/*\/mi-voz/SKILL.md` (hoy hay una carpeta con id). */
export function rutaMiVozEnVivo(carpetaClaude: string): string | null {
  let mejor: { ruta: string; fecha: number } | null = null
  for (const sub of subcarpetas(carpetaClaude)) {
    const ruta = join(carpetaClaude, sub, SKILL_MI_VOZ, 'SKILL.md')
    const fecha = mtime(ruta)
    if (fecha !== null && (!mejor || fecha > mejor.fecha)) mejor = { ruta, fecha }
  }
  return mejor?.ruta ?? null
}

// ---------------------------------------------------------------------------------------------
// Prefiltro local de candidatos (sin modelo)
// ---------------------------------------------------------------------------------------------

/** Minúsculas y sin tildes: «Escríbele» y «escribele» cuentan igual. */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

const VACIAS = new Set(
  (
    'que para por con una uno unos unas los las del les como mas pero sus este esta esto ese esa eso hay muy sin sobre ' +
    'cuando donde quien cual tambien porque todo toda todos todas otro otra ser tiene hace hacer mis tus nos ' +
    'the and for with use when this that from your you are using code into not any all can'
  ).split(' ')
)

export function palabras(texto: string): string[] {
  return normalizar(texto)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 3 && !VACIAS.has(p))
}

/** Igualdad tolerante: misma palabra, o las dos largas y con la misma raíz de 5 letras (escribir/escribe, correo/correos). */
function casan(a: string, b: string): boolean {
  return a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5))
}

/** Palabras con las que el usuario pide escribirle a alguien: las dos skills fijas de escritura puntúan alto con ellas. */
const ESCRIBIR = palabras('escribir escribe escribele escribirle escribo redactar redacta redactame mensaje correo email mail decirle digale responderle respondele responder contestar contestale carta whatsapp')
const ASESORIA = palabras('consejo aconseja aconsejame asesora ayudame como tono deberia recomiendas enfoque')
const MI_VOZ = palabras('voz suene sonar guion pitch exposicion')
const EXTRA_FIJAS: Record<string, string[]> = {
  [SKILL_MI_VOZ]: [...ESCRIBIR, ...MI_VOZ],
  [SKILL_ASESORIA]: [...ESCRIBIR, ...ASESORIA]
}

interface Indexada<T> {
  entrada: T
  id: string[]
  descripcion: string[]
  extra: string[]
}

function indexar<T extends EntradaSkill | EntradaAgente>(e: T): Indexada<T> {
  const idSinPrefijo = e.id.startsWith(PREFIJO_ECC) ? e.id.slice(PREFIJO_ECC.length) : e.id
  return { entrada: e, id: palabras(idSinPrefijo.replace(/-/g, ' ')), descripcion: palabras(e.descripcion), extra: EXTRA_FIJAS[e.id] ?? [] }
}

/** Puntuación simple: 3 por palabra del id, 1 por palabra de la descripción, 4 por palabra de escritura en las fijas. */
function puntuar<T extends EntradaSkill | EntradaAgente>(consulta: string[], x: Indexada<T>): number {
  let total = 0
  for (const p of consulta) {
    if (x.id.some((q) => casan(p, q))) total += 3
    else if (x.descripcion.some((q) => casan(p, q))) total += 1
    if (x.extra.some((q) => casan(p, q))) total += 4
  }
  // A igualdad, lo propio de Orbe y del usuario va antes que ECC.
  return total > 0 && x.entrada.origen !== 'ecc' ? total + 0.5 : total
}

function mejores<T extends EntradaSkill | EntradaAgente>(consulta: string[], lista: T[], n: number): T[] {
  if (n <= 0 || consulta.length === 0) return []
  return lista
    .map((e, i) => ({ e, i, p: puntuar(consulta, indexar(e)) }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .slice(0, n)
    .map((x) => x.e)
}

// ---------------------------------------------------------------------------------------------
// El registro
// ---------------------------------------------------------------------------------------------

/**
 * Todas las skills y agentes que Orbe conoce (B6–B8): las del usuario, las incluidas en Orbe, `mi-voz` en vivo desde
 * Claude, y los agentes y skills de ECC (`ecc:<nombre>`, todos, por decisión del usuario). Solo lee texto de esas
 * carpetas: nunca ejecuta scripts ni hooks. Las rutas llegan por parámetro para poder probarlo con carpetas falsas.
 */
export function crearRegistroCapacidades(o: OpcionesRegistro): RegistroSkills {
  const incluidas = new CacheCarpeta<EntradaSkill>(
    (dir) => candidatosSkills(dir, '', /^[a-z0-9][a-z0-9-]{0,39}$/),
    (c, cab) => ({ entrada: { id: c.id, descripcion: cab.descripcion, origen: 'orbe' }, ruta: c.ruta, max: MAX_SKILL }),
    () => o.carpetaIncluidas
  )
  const skillsEcc = new CacheCarpeta<EntradaSkill>(
    (dir) => candidatosSkills(dir, PREFIJO_ECC, NOMBRE_ECC),
    (c, cab) => ({ entrada: { id: c.id, descripcion: cab.descripcion, origen: 'ecc' }, ruta: c.ruta, max: MAX_SKILL_ECC }),
    () => (o.pluginEcc ? join(o.pluginEcc, 'skills') : null)
  )
  const agentesEcc = new CacheCarpeta<EntradaAgente>(
    candidatosAgentes,
    (c, cab) => ({ entrada: { id: c.id, descripcion: cab.descripcion, origen: 'ecc' }, ruta: c.ruta, max: MAX_SKILL_ECC }),
    () => (o.pluginEcc ? join(o.pluginEcc, 'agents') : null)
  )
  const respaldoMiVoz = join(o.skills.carpeta, SKILL_MI_VOZ, 'SKILL.md')

  /**
   * `mi-voz`: la de Claude si está (y refresca el respaldo de la carpeta de datos), si no, el respaldo. Es personal
   * del usuario: nunca va al repositorio ni al instalador.
   */
  function leerMiVoz(): { texto: string; ruta: string } | null {
    const enVivo = o.carpetaClaude ? rutaMiVozEnVivo(o.carpetaClaude) : null
    const texto = enVivo ? leerTexto(enVivo) : null
    if (enVivo && texto !== null && leerCabecera(texto, 'SKILL.md')) {
      if (leerTexto(respaldoMiVoz) !== texto) {
        try {
          mkdirSync(join(o.skills.carpeta, SKILL_MI_VOZ), { recursive: true })
          writeFileSync(`${respaldoMiVoz}.tmp`, texto, 'utf8')
          renameSync(`${respaldoMiVoz}.tmp`, respaldoMiVoz)
        } catch {
          console.warn('[orbe] No he podido guardar la copia de respaldo de mi-voz.')
        }
      }
      return { texto, ruta: enVivo }
    }
    const copia = leerTexto(respaldoMiVoz)
    return copia !== null && leerCabecera(copia, 'SKILL.md') ? { texto: copia, ruta: respaldoMiVoz } : null
  }

  /** Se lee en cada consulta (un archivo pequeño): así un cambio en Claude se nota sin reiniciar Orbe. */
  function entradaMiVoz(): EntradaSkill | null {
    const leida = leerMiVoz()
    const cab = leida ? leerCabecera(leida.texto, 'SKILL.md') : null
    return cab ? { id: SKILL_MI_VOZ, descripcion: cab.descripcion, origen: 'claude' } : null
  }

  function delUsuario(): EntradaSkill[] {
    return o.skills
      .listar()
      .filter((s) => !IDS_RESERVADOS.has(s.nombre))
      .map((s) => ({ id: s.nombre, descripcion: s.descripcion.replace(/\s+/g, ' ').trim(), origen: 'usuario' as const }))
  }

  function skills(): EntradaSkill[] {
    const vistas = new Set<string>()
    const salida: EntradaSkill[] = []
    const poner = (e: EntradaSkill | null): void => {
      if (!e || vistas.has(e.id)) return
      vistas.add(e.id)
      salida.push(e)
    }
    // Orden de prioridad ante ids repetidos: fijas de Orbe y Claude, luego el usuario y al final ECC (que lleva prefijo).
    poner(entradaMiVoz())
    for (const x of incluidas.lista()) poner(x.entrada)
    for (const e of delUsuario()) poner(e)
    for (const x of skillsEcc.lista()) poner(x.entrada)
    return salida
  }

  function agentes(): EntradaAgente[] {
    const propios: EntradaAgente[] = (o.agentes?.listar() ?? []).map((p) => ({
      id: p.nombre,
      descripcion: p.descripcion.replace(/\s+/g, ' ').trim(),
      origen: NOMBRES_PLANTILLAS.has(p.nombre) ? 'orbe' : 'usuario'
    }))
    return [...propios, ...agentesEcc.lista().map((x) => x.entrada)]
  }

  function cuerpoDe(ruta: string, max: number): string | null {
    const texto = leerTexto(ruta)
    const cab = texto === null ? null : leerCabecera(texto, 'SKILL.md')
    return cab ? cab.cuerpo.slice(0, max) : null
  }

  function leerSkill(idCrudo: string): string | null {
    const id = idCrudo.trim().toLowerCase()
    if (id === SKILL_MI_VOZ) {
      const leida = leerMiVoz()
      const cab = leida ? leerCabecera(leida.texto, 'SKILL.md') : null
      return cab ? cab.cuerpo.slice(0, MAX_SKILL_ECC) : null
    }
    // Solo se abre un archivo que salió en la lista: un id nunca se convierte en una ruta arbitraria.
    if (id.startsWith(PREFIJO_ECC)) {
      const x = skillsEcc.lista().find((s) => s.entrada.id === id)
      return x ? cuerpoDe(x.ruta, x.max) : null
    }
    const incluida = incluidas.lista().find((s) => s.entrada.id === id)
    if (incluida) return cuerpoDe(incluida.ruta, incluida.max)
    if (IDS_RESERVADOS.has(id)) return null
    return o.skills.leer(id)?.cuerpo ?? null
  }

  function candidatos(texto: string, n: number): { skills: EntradaSkill[]; agentes: EntradaAgente[] } {
    const consulta = [...new Set(palabras(texto))]
    return { skills: mejores(consulta, skills(), n), agentes: mejores(consulta, agentes(), n) }
  }

  // Las tres carpetas a la vez; las de Orbe y del usuario son pocas y se leen al momento.
  const precargar = async (): Promise<void> => void (await Promise.all([incluidas.precargar(), skillsEcc.precargar(), agentesEcc.precargar()]))

  return { skills, agentes, leerSkill, candidatos, precargar }
}

/**
 * Lo que va en el prompt de sistema: las skills de Orbe, de Claude y del usuario con su descripción, y de ECC solo una
 * línea con cuántas hay (son cientos; el modelo las encuentra con buscar_skill).
 */
export function indiceCapacidades(registro: RegistroCapacidades, o: { eccTarea: boolean } = { eccTarea: false }): string | undefined {
  const todas = registro.skills()
  const propias = todas.filter((s) => s.origen !== 'ecc')
  const nSkillsEcc = todas.length - propias.length
  const nAgentesEcc = registro.agentes().filter((a) => a.origen === 'ecc').length
  if (propias.length === 0 && nSkillsEcc + nAgentesEcc === 0) return undefined
  const lineas = [
    '## Skills',
    'Instrucciones para tareas concretas. Si la tarea encaja con una, cárgala con usar_skill (su id) antes de empezar y síguela.',
    ...propias.map((s) => `- ${s.id}: ${s.descripcion}`)
  ]
  if (nSkillsEcc + nAgentesEcc > 0) {
    lineas.push(
      `Hay ${nSkillsEcc} skills y ${nAgentesEcc} agentes de ECC: búscalos con buscar_skill. Las skills se cargan con usar_skill (id «ecc:…»)` +
        (o.eccTarea ? '; los agentes, con ecc_tarea indicando el agente.' : '.')
    )
  }
  return lineas.join('\n')
}
