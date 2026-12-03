/**
 * Apoyo de las pruebas E2E del borrador v2 (parte 7 · QA). Solo lógica pura, sin Electron ni DOM: la usan la prueba
 * de humo (`src/main/humo.ts`, sección «E2E v2») y las pruebas de vitest de `tests/e2e/`. Todo se compara contra la
 * superficie de los contratos (`router.log`, `inventario.json`, colores calculados, el manifiesto de la extensión),
 * nunca contra módulos internos de otras partes.
 */
import type { Inventario } from '../../src/shared/capacidades'
import { MODOS, type IdModo } from '../../src/shared/modos'

// ---------------------------------------------------------------------------------------------------------------
// Secretos: se informa solo de DÓNDE aparece algo con forma de clave, nunca de su valor.
// ---------------------------------------------------------------------------------------------------------------

export interface PatronSecreto {
  nombre: string
  re: RegExp
}

/**
 * Formas de clave que no deben verse en la interfaz, los registros ni el repositorio. Los cuantificadores mínimos
 * dejan fuera los prefijos sueltos (p. ej. el texto «sk-ant-» de una explicación) y los fragmentos de las pruebas.
 */
export const PATRONES_SECRETOS: readonly PatronSecreto[] = [
  { nombre: 'clave de Anthropic (sk-ant-…)', re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { nombre: 'clave de OpenAI (sk-…)', re: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/g },
  { nombre: 'token de Meta (EAA…)', re: /\bEAA[A-Za-z0-9]{40,}/g },
  { nombre: 'token de GitHub (ghp_…)', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { nombre: 'clave de Google (AIza…)', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { nombre: 'token JWT (eyJ….eyJ…)', re: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/g },
  { nombre: 'segmento JWT largo (eyJ…)', re: /\beyJ[A-Za-z0-9_-]{60,}/g },
  { nombre: 'clave privada (-----BEGIN …)', re: /-----BEGIN (?!CERTIFICATE|PUBLIC KEY)[A-Z0-9 ]*-----\s*[A-Za-z0-9+/=]{40,}/g },
  { nombre: 'secreto de Supabase (sb_secret_…)', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g },
  { nombre: 'clave de Groq (gsk_…)', re: /\bgsk_[A-Za-z0-9]{40,}/g }
]

export interface HallazgoSecreto {
  /** Archivo, «DOM», «consola»… */
  origen: string
  /** Línea (1-based) dentro del origen. */
  linea: number
  patron: string
  /** El valor es claramente de prueba (lleva «prueba», «demo», el JWT de ejemplo de jwt.io…): no cuenta como fuga. */
  dePrueba: boolean
}

const MARCAS_DE_PRUEBA = /prueba|demo|test|fake|falso|ejemplo|example|x{6,}|0{8,}|1234567890|abcdef|John Doe/i

function decodificarBase64Url(segmento: string): string {
  try {
    return Buffer.from(segmento.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
  } catch {
    return ''
  }
}

/** Un valor de prueba se reconoce por sus marcas o, si es un JWT, por lo que dice por dentro. */
export function pareceDePrueba(valor: string): boolean {
  if (MARCAS_DE_PRUEBA.test(valor)) return true
  const segmentos = valor.match(/eyJ[A-Za-z0-9_-]+/g) ?? []
  return segmentos.some((s) => MARCAS_DE_PRUEBA.test(decodificarBase64Url(s)))
}

/** Busca formas de clave en un texto. Devuelve dónde (línea y tipo), nunca el valor. */
export function buscarSecretos(texto: string, origen: string): HallazgoSecreto[] {
  const hallazgos: HallazgoSecreto[] = []
  const tramos: Array<[number, number]> = []
  for (const p of PATRONES_SECRETOS) {
    for (const m of texto.matchAll(new RegExp(p.re.source, p.re.flags))) {
      const inicio = m.index ?? 0
      const fin = inicio + m[0].length
      // Un mismo valor puede casar con dos patrones (el JWT completo y su segmento largo): se cuenta una vez.
      if (tramos.some(([a, b]) => inicio < b && fin > a)) continue
      tramos.push([inicio, fin])
      const linea = texto.slice(0, inicio).split('\n').length
      hallazgos.push({ origen, linea, patron: p.nombre, dePrueba: pareceDePrueba(m[0]) })
    }
  }
  return hallazgos
}

/** «archivo:12 (clave de Anthropic)», para los informes: sin el valor. */
export function describirHallazgo(h: HallazgoSecreto): string {
  return `${h.origen}:${h.linea} (${h.patron}${h.dePrueba ? ', de prueba' : ''})`
}

// ---------------------------------------------------------------------------------------------------------------
// Registro del router: líneas `lineaRegistroRouter` de `router.log` y de la consola.
// ---------------------------------------------------------------------------------------------------------------

export interface DecisionLeida {
  modo: string
  skill: string | null
  agente: string | null
  delegar: boolean
  origen: string
  motivo: string
  linea: string
}

const LINEA_ROUTER = /\[router\] modo=(\S+) skill=(\S+) agente=(\S+) delegar=(true|false) origen=(\S+) motivo=(.*)$/

/** Lee las decisiones del router de un texto (líneas que no son del router se ignoran). */
export function leerRegistroRouter(texto: string): DecisionLeida[] {
  const decisiones: DecisionLeida[] = []
  for (const linea of texto.split(/\r?\n/)) {
    const m = LINEA_ROUTER.exec(linea)
    if (!m) continue
    let motivo = m[6]!
    try {
      motivo = JSON.parse(motivo) as string
    } catch {
      // el motivo va con JSON.stringify; si no, se deja tal cual
    }
    decisiones.push({
      modo: m[1]!,
      skill: m[2] === '-' ? null : m[2]!,
      agente: m[3] === '-' ? null : m[3]!,
      delegar: m[4] === 'true',
      origen: m[5]!,
      motivo,
      linea: linea.slice(linea.indexOf('[router]'))
    })
  }
  return decisiones
}

export const esModo = (m: string): m is IdModo => (MODOS as readonly string[]).includes(m)

/**
 * E2E 4: tres peticiones que deben caer en tres modos distintos (ninguna actúa sobre el PC: en la prueba real, con
 * Haiku, no se abre nada). Las usan el humo y `tests/e2e/router-real.test.ts`.
 */
export const PETICIONES_MODOS: ReadonlyArray<{ texto: string; modo: IdModo }> = [
  { texto: 'Investiga a fondo qué dicen los estudios sobre el sueño en adolescentes y dame fuentes', modo: 'investigacion' },
  { texto: 'Tengo un error en mi código TypeScript: «Cannot find name foo». ¿Cómo lo arreglo?', modo: 'programacion' },
  { texto: 'Organiza mi semana: examen el martes, entrega el jueves y entreno lunes y miércoles', modo: 'productividad' }
]
/** E2E 5: debe cargar la skill `asesoria-escritura`. */
export const PETICION_ASESORIA = '¿Cómo le escribo a mi profesor para pedirle una prórroga?'
/** E2E 3: debe contestar con el inventario real. */
export const PREGUNTA_INVENTARIO = '¿Qué puedes hacer?'
/** E2E 3: herramientas de los puntos de unión con nombre fijo (CONTRATOS.md) que el inventario debe listar. */
export const HERRAMIENTAS_CONTRATO = ['inventario_orbe', 'memoria_agregar', 'memoria_modificar', 'memoria_borrar', 'segundo_plano_iniciar', 'guia_conector']
/** E2E 11: herramientas de siempre que no deben perderse (abrir apps y webs, memoria). La búsqueda web se mira aparte:
 * con el CLI y la API es nativa (capacidad «Buscar en internet») y `buscar_web` solo existe con proveedores OpenAI. */
export const HERRAMIENTAS_REGRESION = ['abrir_aplicacion', 'abrir_url', 'buscar_memoria']

// ---------------------------------------------------------------------------------------------------------------
// «¿Qué puedes hacer?»: ¿la respuesta enumera el inventario real?
// ---------------------------------------------------------------------------------------------------------------

const normalizar = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

const VACIAS = new Set(['para', 'como', 'esto', 'esta', 'este', 'todo', 'todos', 'cosas', 'puedo', 'puedes', 'tiene', 'tienes', 'sobre', 'entre', 'desde', 'cuando', 'donde', 'hacer', 'mucho', 'tambien', 'pidas', 'quieras'])

/** Raíces (5 letras) de las palabras con contenido: así «pantalla» y «pantallas» cuentan igual. */
function raices(t: string): string[] {
  const palabras = (normalizar(t).match(/[a-z0-9]{4,}/g) ?? []).filter((p) => !VACIAS.has(p))
  return [...new Set(palabras.map((p) => p.slice(0, 5)))]
}

/** Una frase del inventario cuenta como mencionada si aparece tal cual o si la respuesta usa al menos la mitad de sus raíces. */
export function mencionaFrase(respuesta: string, frase: string): boolean {
  const r = normalizar(respuesta)
  if (r.includes(normalizar(frase))) return true
  const propias = raices(frase)
  if (propias.length === 0) return false
  const usadas = propias.filter((raiz) => r.includes(raiz)).length
  return usadas / propias.length >= 0.5
}

export interface CoberturaInventario {
  capacidades: { mencionadas: string[]; faltan: string[] }
  conectoresVisibles: { mencionados: string[]; faltan: string[] }
  /** Fracción de capacidades mencionadas (0–1). */
  fraccion: number
}

export function coberturaInventario(respuesta: string, inventario: Pick<Inventario, 'capacidades' | 'conectores'>): CoberturaInventario {
  const mencionadas = inventario.capacidades.filter((c) => mencionaFrase(respuesta, c))
  const visibles = inventario.conectores.filter((c) => c.visible)
  const conectados = visibles.filter((c) => normalizar(respuesta).includes(normalizar(c.nombre)))
  return {
    capacidades: { mencionadas, faltan: inventario.capacidades.filter((c) => !mencionadas.includes(c)) },
    conectoresVisibles: { mencionados: conectados.map((c) => c.nombre), faltan: visibles.filter((c) => !conectados.includes(c)).map((c) => c.nombre) },
    fraccion: inventario.capacidades.length === 0 ? 0 : mencionadas.length / inventario.capacidades.length
  }
}

/** Errores de forma del `inventario.json` frente al tipo `Inventario` del contrato (lista vacía = bien formado). */
export function erroresInventario(dato: unknown): string[] {
  const e: string[] = []
  if (typeof dato !== 'object' || dato === null) return ['no es un objeto']
  const inv = dato as Record<string, unknown>
  if (typeof inv['generado'] !== 'string' || Number.isNaN(Date.parse(inv['generado']))) e.push('«generado» no es una fecha ISO')
  if (typeof inv['version'] !== 'string') e.push('falta «version»')
  for (const lista of ['capacidades', 'modos', 'herramientas', 'skills', 'agentes', 'conectores']) {
    if (!Array.isArray(inv[lista])) e.push(`«${lista}» no es una lista`)
  }
  if (Array.isArray(inv['modos'])) {
    const ids = (inv['modos'] as Array<{ id?: unknown }>).map((m) => m.id)
    const faltan = MODOS.filter((m) => !ids.includes(m))
    if (faltan.length > 0) e.push(`faltan modos: ${faltan.join(', ')}`)
  }
  return e
}

// ---------------------------------------------------------------------------------------------------------------
// Contraste (WCAG 2.x) con colores ya pasados a sRGB por el renderer.
// ---------------------------------------------------------------------------------------------------------------

/** [r, g, b, a] con r/g/b en 0–255 y a en 0–1. */
export type Rgba = [number, number, number, number]

/** Lee `rgb(…)`, `rgba(…)` y `#rrggbb(aa)`, que es como el renderer devuelve los colores normalizados. */
export function parsearColor(css: string): Rgba | null {
  const t = css.trim()
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(t)
  if (hex) {
    const n = parseInt(hex[1]!, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, hex[2] ? parseInt(hex[2], 16) / 255 : 1]
  }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(t)
  if (!m) return null
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])
  return [Number(m[1]), Number(m[2]), Number(m[3]), a]
}

/** Pone `arriba` (con su transparencia) sobre `abajo` (opaco). */
export function componer(arriba: Rgba, abajo: Rgba): Rgba {
  const a = arriba[3]
  return [arriba[0] * a + abajo[0] * (1 - a), arriba[1] * a + abajo[1] * (1 - a), arriba[2] * a + abajo[2] * (1 - a), 1]
}

function canal(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function luminancia(c: Rgba): number {
  return 0.2126 * canal(c[0]) + 0.7152 * canal(c[1]) + 0.0722 * canal(c[2])
}

export function razonContraste(a: Rgba, b: Rgba): number {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number]
  return (l1 + 0.05) / (l2 + 0.05)
}

/**
 * Contraste de un texto sobre la pila de fondos de sus antepasados (del más cercano al más lejano). La ventana de
 * Orbe es transparente: lo que quede debajo es el escritorio, así que se calcula sobre negro y sobre blanco y se
 * devuelve el peor de los dos.
 */
export function contrasteSobrePila(texto: Rgba, fondos: Rgba[]): number {
  const peor = [[0, 0, 0, 1] as Rgba, [255, 255, 255, 1] as Rgba].map((base) => {
    const fondo = [...fondos].reverse().reduce<Rgba>((abajo, capa) => componer(capa, abajo), base)
    return razonContraste(componer(texto, fondo), fondo)
  })
  return Math.min(...peor)
}

// ---------------------------------------------------------------------------------------------------------------
// Manifiesto de la extensión de Chrome (MV3).
// ---------------------------------------------------------------------------------------------------------------

/**
 * Errores del `manifest.json` de `extension-chrome/` (lista vacía = válido). `existe` dice si un archivo relativo a la
 * carpeta de la extensión existe (inyectable para las pruebas).
 */
export function erroresManifiesto(manifiesto: unknown, existe: (ruta: string) => boolean): string[] {
  const e: string[] = []
  if (typeof manifiesto !== 'object' || manifiesto === null) return ['no es un objeto JSON']
  const m = manifiesto as Record<string, unknown>
  if (m['manifest_version'] !== 3) e.push('manifest_version no es 3')
  if (typeof m['name'] !== 'string' || !m['name']) e.push('falta «name»')
  if (typeof m['version'] !== 'string' || !/^\d+(\.\d+){0,3}$/.test(m['version'] as string)) e.push('«version» no tiene la forma 1.2.3')
  const fondo = m['background'] as Record<string, unknown> | undefined
  const sw = fondo?.['service_worker']
  if (typeof sw !== 'string') e.push('falta background.service_worker (MV3 no admite páginas de fondo)')
  else if (!existe(sw)) e.push(`no existe el service worker «${sw}»`)
  if (fondo && ('scripts' in fondo || 'page' in fondo)) e.push('background.scripts/page son de MV2')
  if ('browser_action' in m || 'page_action' in m) e.push('browser_action/page_action son de MV2 (en MV3 es «action»)')
  const hosts = Array.isArray(m['host_permissions']) ? (m['host_permissions'] as unknown[]).map(String) : []
  if (!hosts.some((h) => /^(https?|\*):\/\/(127\.0\.0\.1|localhost)(:\d+|:\*)?\//.test(h) || h === '<all_urls>')) {
    e.push('host_permissions no incluye 127.0.0.1 (la extensión no podría hablar con Orbe)')
  }
  const permisos = Array.isArray(m['permissions']) ? (m['permissions'] as unknown[]).map(String) : []
  for (const p of permisos) if (/^(https?|\*):\/\//.test(p) || p === '<all_urls>') e.push(`el permiso de sitio «${p}» va en host_permissions en MV3`)
  const csp = m['content_security_policy']
  const textoCsp = typeof csp === 'string' ? csp : JSON.stringify(csp ?? '')
  // Solo cuentan las directivas que cargan código (script-src, object-src; default-src si falta script-src):
  // `connect-src http://127.0.0.1:47822 ws://…` es justo cómo habla con Orbe, no código remoto.
  const directivas = new Map(
    textoCsp
      .replace(/^"|"$/g, '')
      .split(/[;"]/)
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map((d) => [d[0]!.toLowerCase(), d.slice(1).join(' ')] as const)
  )
  const deCodigo = ['script-src', 'object-src', ...(directivas.has('script-src') ? [] : ['default-src'])]
  if (deCodigo.some((d) => /(?<!wasm-)unsafe-eval|https?:\/\/|\*/.test(directivas.get(d) ?? ''))) e.push('la CSP permite eval o código remoto')
  // Todos los archivos que nombra el manifiesto deben estar en la carpeta.
  const archivos: string[] = []
  for (const cs of (Array.isArray(m['content_scripts']) ? m['content_scripts'] : []) as Array<Record<string, unknown>>) {
    for (const clave of ['js', 'css']) for (const a of (Array.isArray(cs[clave]) ? cs[clave] : []) as unknown[]) archivos.push(String(a))
  }
  const accion = m['action'] as Record<string, unknown> | undefined
  if (typeof accion?.['default_popup'] === 'string') archivos.push(accion['default_popup'] as string)
  for (const grupo of [m['icons'], accion?.['default_icon']]) {
    if (grupo && typeof grupo === 'object') archivos.push(...Object.values(grupo as Record<string, unknown>).map(String))
    else if (typeof grupo === 'string') archivos.push(grupo)
  }
  if (typeof m['options_page'] === 'string') archivos.push(m['options_page'] as string)
  const opciones = m['options_ui'] as Record<string, unknown> | undefined
  if (typeof opciones?.['page'] === 'string') archivos.push(opciones['page'] as string)
  for (const a of new Set(archivos)) if (!existe(a)) e.push(`el manifiesto nombra «${a}», que no existe`)
  return e
}
