import { PROVEEDORES, type ProveedorVision } from './vision/proveedores'
import { existsSync, readFileSync } from 'node:fs'
import { DISENOS } from '../shared/disenos'
import { esIdIdentidad, type ConfigIdentidad } from '../shared/identidad'
import { NIVELES_ESFUERZO, TAMANOS_ORBE, type Apariencia } from '../shared/tipos'
import type { Esfuerzo } from './chat/proveedor'

/** Lee un archivo .env: líneas CLAVE=valor, comentarios con #, valores opcionalmente entre comillas. */
export function parsearEnv(texto: string): Record<string, string> {
  const valores: Record<string, string> = {}
  for (const bruta of texto.split(/\r?\n/)) {
    const linea = bruta.trim()
    if (!linea || linea.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linea)
    if (!m) continue
    let valor = m[2].trim()
    const comilla = valor[0]
    if ((comilla === '"' || comilla === "'") && valor.lastIndexOf(comilla) > 0) {
      valor = valor.slice(1, valor.lastIndexOf(comilla))
    } else {
      // Sin comillas, un « #» inicia un comentario al final de la línea.
      const almohadilla = valor.search(/\s#/)
      if (almohadilla >= 0) valor = valor.slice(0, almohadilla).trim()
    }
    valores[m[1]] = valor
  }
  return valores
}

export interface LecturaEnv {
  valores: Record<string, string>
  /** Archivos que existían y se leyeron, en orden de prioridad. */
  usados: string[]
}

/** ¿La URL es la API de Sol (buildsol.ai)? Aquí, sin dependencias, para que la usen la configuración y la voz. */
export function esSol(url: string): boolean {
  try {
    return /(^|\.)buildsol\.ai$/i.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Lee varios archivos .env; si una clave está en más de uno, gana el primero de la lista. */
export function leerArchivosEnv(rutas: string[]): LecturaEnv {
  const valores: Record<string, string> = {}
  const usados: string[] = []
  for (const ruta of rutas) {
    if (!existsSync(ruta)) continue
    try {
      const leidos = parsearEnv(readFileSync(ruta, 'utf8'))
      usados.push(ruta)
      for (const [clave, valor] of Object.entries(leidos)) {
        if (!(clave in valores)) valores[clave] = valor
      }
    } catch (error) {
      console.warn(`No se pudo leer ${ruta}:`, error)
    }
  }
  return { valores, usados }
}

/** La API necesita el id completo. */
export const MODELO_POR_DEFECTO = 'claude-sonnet-5-5'
/**
 * Con el CLI, el alias `sonnet`: según la documentación de Claude Code (code.claude.com/docs/en/model-config, consultada
 * el 22-nov-2026) «resolve to the newest version on the Anthropic API», hoy Sonnet 5.5. Así sigue al último sin tocar Orbe.
 */
export const MODELO_CLI_POR_DEFECTO = 'sonnet'
export const CONTEXTO_MAX_POR_DEFECTO = 8000
export const ATAJO_PANEL_POR_DEFECTO = 'CommandOrControl+Shift+Space'
export const ATAJO_LEER_POR_DEFECTO = 'CommandOrControl+Shift+Alt+Space'
// Sin Ctrl+Alt: en los teclados en español es AltGr y escribiría símbolos.
export const ATAJO_PAUSA_POR_DEFECTO = 'CommandOrControl+Shift+Backspace'
/** Modelo por defecto de cada proveedor de visión; los de pago no tienen: hay que elegirlo en VISION_MODEL. */
const MODELO_VISION: Record<ProveedorVision, string> = { ninguno: '', 'claude-cli': 'haiku', ollama: 'gemma3:4b', anthropic: '', openai: '', gemini: '', openrouter: '' }
export const MEMORIA_MAX_POR_DEFECTO = 6000
export const URL_OPENAI_POR_DEFECTO = 'https://api.openai.com/v1'
/** El estilo por defecto de la voz neuronal: un mayordomo digital sereno y elegante (sin imitar a nadie en concreto). */
export const INSTRUCCIONES_VOZ_POR_DEFECTO =
  'Habla en español con un tono sereno, elegante y ligeramente británico, como un mayordomo digital muy competente: ' +
  'voz grave y pausada, cortés, con un toque de ingenio discreto. Sin exagerar ni dramatizar.'
// Decisión del usuario (22-nov): Sonnet con esfuerzo alto; lo trivial lo responde Haiku por el router.
export const ESFUERZO_POR_DEFECTO: Esfuerzo = 'high'
export const ESFUERZOS: readonly Esfuerzo[] = NIVELES_ESFUERZO
/** Sin tope de pasos (B5, decisión del usuario del 22-nov): quedan Detener, los permisos y el vigilante de bucles. */
export const PASOS_AGENTE_POR_DEFECTO = Number.POSITIVE_INFINITY
export const BUSQUEDAS_MAX_POR_DEFECTO = 5

export interface ConfigCompanero {
  activo: boolean
  /** Quién decide los comentarios: Llama en Ollama (local, por defecto) o Haiku por el CLI de Claude (tu suscripción). */
  cerebro: 'ollama' | 'haiku'
  /** Ollama, solo en 127.0.0.1 (API nativa, sin /v1). */
  url: string
  modelo: string
  /** estricta = nada sale del PC · equilibrada = solo el título de la obra se consulta en Wikipedia. */
  privacidad: 'estricta' | 'equilibrada'
  intervalo: number
  maxHora: number
  /** «22:00-07:00» o vacío. */
  silencio: string
  /** Usar la capa de visión (VISION_PROVIDER) cuando cambia lo que haces. */
  ojos: boolean
  /** Con VISION_PROVIDER en la nube, los ojos además necesitan esto y un segundo permiso en pantalla. */
  ojosNube: boolean
  /** Decir los comentarios en voz alta (nunca en modo película). */
  voz: boolean
}

export interface Config {
  proveedor: 'cli' | 'api' | 'openai'
  modelo: string
  esfuerzo: Esfuerzo
  /** Solo se rellena si el proveedor es la API. Nunca debe salir del proceso principal. */
  apiKey: string
  rutaCli: string
  /** Solo para el proveedor `openai` (cualquier API compatible: OpenAI, Groq, OpenRouter, Ollama…). */
  openaiUrl: string
  /** Puede quedar vacía con servidores locales. Nunca debe salir del proceso principal. */
  openaiKey: string
  /** Dictado por micrófono: servicio de transcripción compatible con `/audio/transcriptions`. */
  dictado: { disponible: boolean; url: string; clave: string; modelo: string; idioma: string }
  /** Voz neuronal para leer las respuestas: servicio compatible con `/audio/speech` (OpenAI y similares). */
  voz: { disponible: boolean; url: string; clave: string; modelo: string; voz: string; instrucciones: string }
  /** Máximo de caracteres de contexto de pantalla que se envían (selección o contenido de la ventana). */
  contextoMax: number
  atajoPanel: string
  atajoLeer: string
  /** Detiene todo lo que esté haciendo el agente (el chat y las tareas de fondo). */
  atajoPausa: string
  /** Carpeta con las imágenes que se usan de fondo del chat; vacía si no hay. */
  fondosCarpeta: string
  /** Máximo de caracteres de recuerdos que viajan en cada conversación. */
  memoriaMax: number
  /** Carpetas de memoria de Claude de donde importar; null = las de Claude Code (`~/.claude/projects/*\/memory`). */
  memoriaOrigenes: string[] | null
  /** Modo agente: Claude (u otro modelo con herramientas) puede buscar, abrir y navegar. Solo con los proveedores `api` y `openai`. */
  agente: {
    /** ORBE_AGENTE: encendido salvo que se apague con 0/no/off. */
    activo: boolean
    /** Máximo de rondas de herramientas por tarea; `Infinity` (por defecto) = sin tope. */
    pasos: number
    /** Máximo de búsquedas web por petición (búsqueda nativa de la API de Claude); 0 la apaga. */
    busquedaMax: number
    /** Dejar que el agente llegue a localhost y a redes privadas (apagado por defecto). */
    permitirLocal: boolean
    /** ORBE_DOMINIOS: si hay alguno, el agente solo abre esas webs (y sus subdominios). */
    dominios: string[]
    /** ORBE_PROACTIVO_MIN: cada cuántos minutos se lee PROACTIVO.md (0 = apagado). */
    proactivoMin: number
    /** ORBE_ECC: ofrecer la herramienta `ecc_tarea` (ECC en una sesión aparte, solo para tareas concretas). Decisión del usuario, 13-nov. */
    ecc: boolean
  }
  /**
   * Buscador para el proveedor `openai` (herramienta `buscar_web`). Con la API de Claude manda su búsqueda nativa.
   * `proveedor` es null si no hay ninguno bien configurado. La clave nunca debe salir del proceso principal.
   */
  busqueda: { proveedor: ProveedorBusquedaConfig | null; clave: string; url: string }
  /** La figura de la esquina (ORBE_APARIENCIA) y, para Rive, el archivo .riv y su máquina de estados. */
  apariencia: Apariencia
  /** Lado del personaje de la esquina (ORBE_TAMANO, uno de TAMANOS_ORBE). */
  tamano: number
  /** Con la figura 3D, usar el diseño cargado en Ajustes (ORBE_MODELO_PROPIO, sí por defecto) o el conejo. */
  modeloPropio: boolean
  /** Diseño del personaje dibujado (ORBE_DISENO): orbi, nimbo, pico… */
  diseno: string
  rive: { archivo: string; maquina: string }
  /** Un modelo 3D propio (ORBE_MODELO_3D, .glb); vacío = el conejo que trae Orbe. */
  modelo3d: string
  /** El receptor local de avisos de otras herramientas (Claude Code, n8n, scripts). Apagado por defecto. */
  eventos: { activo: boolean; puerto: number }
  /** Quién habla: Orbe (por defecto) o una identidad propia (ORBE_IDENTIDAD=atlas), con nombre y trato opcionales. */
  identidad: ConfigIdentidad
  /** Los «ojos» del Compañero (VISION_*). La clave nunca sale del proceso principal; la del cofre manda. */
  vision: { proveedor: ProveedorVision; modelo: string; baseUrl: string; maxDia: number; clave: string }
  /** Compañero (Etapa 14): comenta solo lo que haces, con un modelo local de Ollama y sin herramientas. */
  companero: ConfigCompanero
  avisos: string[]
}

export type ProveedorBusquedaConfig = 'tavily' | 'searxng'

/** Lee un valor tipo sí/no del .env; devuelve `undefined` si no es ninguno de los reconocidos. */
export function leerBooleano(valor: string): boolean | undefined {
  const v = valor.trim().toLowerCase()
  if (/^(1|true|si|sí|yes|on|auto)$/.test(v)) return true
  if (/^(0|false|no|off)$/.test(v)) return false
  return undefined
}

/**
 * Decide la configuración a partir de los valores del .env y del entorno del proceso.
 * Con ORBE_PROVEEDOR=auto (por defecto) se usa la API solo si hay una ANTHROPIC_API_KEY en el .env;
 * una variable de entorno global no cambia de proveedor por sorpresa.
 */
export function resolverConfig(delEnv: Record<string, string>, proceso: NodeJS.ProcessEnv = process.env): Config {
  const leer = (clave: string): string => (delEnv[clave] ?? proceso[clave] ?? '').trim()
  const avisos: string[] = []

  let esfuerzo = ESFUERZO_POR_DEFECTO
  const esfuerzoLeido = leer('ORBE_ESFUERZO').toLowerCase()
  if (esfuerzoLeido) {
    if ((ESFUERZOS as readonly string[]).includes(esfuerzoLeido)) esfuerzo = esfuerzoLeido as Esfuerzo
    else avisos.push(`ORBE_ESFUERZO="${esfuerzoLeido}" no es válido (${ESFUERZOS.join(', ')}); uso ${esfuerzo}.`)
  }

  let contextoMax = CONTEXTO_MAX_POR_DEFECTO
  const maxLeido = leer('ORBE_CONTEXTO_MAX')
  if (maxLeido) {
    const n = Number(maxLeido)
    if (Number.isInteger(n) && n >= 500 && n <= 60_000) contextoMax = n
    else avisos.push(`ORBE_CONTEXTO_MAX="${maxLeido}" no es válido (un entero entre 500 y 60000); uso ${contextoMax}.`)
  }

  let memoriaMax = MEMORIA_MAX_POR_DEFECTO
  const memoriaLeida = leer('ORBE_MEMORIA_MAX')
  if (memoriaLeida) {
    const n = Number(memoriaLeida)
    if (Number.isInteger(n) && n >= 1000 && n <= 12_000) memoriaMax = n
    else avisos.push(`ORBE_MEMORIA_MAX="${memoriaLeida}" no es válido (un entero entre 1000 y 12000); uso ${memoriaMax}.`)
  }

  let pasosAgente = PASOS_AGENTE_POR_DEFECTO
  const pasosLeidos = leer('ORBE_AGENTE_PASOS')
  if (pasosLeidos) {
    const n = Number(pasosLeidos)
    if (Number.isInteger(n) && n >= 1) pasosAgente = n
    else if (!/^(0|no|ninguno|sin tope)$/i.test(pasosLeidos)) avisos.push(`ORBE_AGENTE_PASOS="${pasosLeidos}" no es válido (un entero desde 1, o 0 para sin tope); queda sin tope.`)
  }

  let visionProveedor: ProveedorVision = 'ninguno'
  const visionLeido = leer('VISION_PROVIDER').toLowerCase()
  if (visionLeido) {
    if ((PROVEEDORES as readonly string[]).includes(visionLeido)) visionProveedor = visionLeido as ProveedorVision
    else avisos.push(`VISION_PROVIDER="${visionLeido}" no es válido (${PROVEEDORES.join(', ')}); la visión queda apagada.`)
  }
  const entero = (nombre: string, def: number, min: number, max: number): number => {
    const v = leer(nombre)
    if (!v) return def
    const n = Number(v)
    if (Number.isInteger(n) && n >= min && n <= max) return n
    avisos.push(`${nombre}="${v}" no es válido (de ${min} a ${max}); uso ${def}.`)
    return def
  }
  const privacidad = leer('ORBE_COMPANERO_PRIVACIDAD').toLowerCase()
  const silencio = leer('ORBE_COMPANERO_SILENCIO') || '22:00-07:00'
  if (privacidad && privacidad !== 'estricta' && privacidad !== 'equilibrada') avisos.push(`ORBE_COMPANERO_PRIVACIDAD="${privacidad}" no es válido (estricta o equilibrada); uso estricta.`)
  if (silencio !== 'no' && !/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(silencio)) avisos.push(`ORBE_COMPANERO_SILENCIO="${silencio}" no es válido (como 22:00-07:00, o «no»).`)
  // Ollama solo en este PC (nunca OLLAMA_HOST=0.0.0.0 ni otra máquina): lo que ve el Compañero no sale de aquí.
  let urlLocal = (leer('ORBE_LOCAL_URL') || 'http://127.0.0.1:11434').replace(/\/+$/, '').replace(/\/v1$/, '')
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(urlLocal)) {
    avisos.push(`ORBE_LOCAL_URL="${urlLocal}" no es local (solo http://127.0.0.1:<puerto>); uso http://127.0.0.1:11434.`)
    urlLocal = 'http://127.0.0.1:11434'
  }
  const cerebro = leer('ORBE_COMPANERO_CEREBRO').toLowerCase()
  if (cerebro && cerebro !== 'ollama' && cerebro !== 'haiku') avisos.push(`ORBE_COMPANERO_CEREBRO="${cerebro}" no es válido (ollama o haiku); uso ollama.`)
  const companero: ConfigCompanero = {
    activo: leer('ORBE_COMPANERO') === '1',
    cerebro: cerebro === 'haiku' ? 'haiku' : 'ollama',
    url: urlLocal,
    modelo: leer('ORBE_LOCAL_MODELO') || 'llama3.2',
    privacidad: privacidad === 'equilibrada' ? 'equilibrada' : 'estricta',
    intervalo: entero('ORBE_COMPANERO_INTERVALO', 20, 10, 120),
    maxHora: entero('ORBE_COMPANERO_MAX_HORA', 4, 0, 12),
    silencio: /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(silencio) ? silencio : '',
    ojos: leer('ORBE_COMPANERO_OJOS') === '1',
    ojosNube: leer('ORBE_COMPANERO_OJOS_NUBE') === '1',
    voz: leer('ORBE_COMPANERO_VOZ') === '1'
  }
  let visionMax = 50
  const visionMaxLeido = leer('VISION_MAX_DIA')
  if (visionMaxLeido) {
    const n = Number(visionMaxLeido)
    if (Number.isInteger(n) && n >= 1 && n <= 1000) visionMax = n
    else avisos.push(`VISION_MAX_DIA="${visionMaxLeido}" no es válido (de 1 a 1000); uso ${visionMax}.`)
  }

  let proactivoMin = 0
  const proactivoLeido = leer('ORBE_PROACTIVO_MIN')
  if (proactivoLeido) {
    const n = Number(proactivoLeido)
    if (Number.isInteger(n) && (n === 0 || (n >= 15 && n <= 1440))) proactivoMin = n
    else avisos.push(`ORBE_PROACTIVO_MIN="${proactivoLeido}" no es válido (0, o de 15 a 1440 minutos); queda apagado.`)
  }

  let busquedaMax = BUSQUEDAS_MAX_POR_DEFECTO
  const busquedaLeida = leer('ORBE_BUSQUEDA_MAX')
  if (busquedaLeida) {
    const n = Number(busquedaLeida)
    if (Number.isInteger(n) && n >= 0 && n <= 10) busquedaMax = n
    else avisos.push(`ORBE_BUSQUEDA_MAX="${busquedaLeida}" no es válido (un entero entre 0 y 10); uso ${busquedaMax}.`)
  }

  // Búsqueda web para los servicios compatibles con OpenAI, que no tienen la de Claude: Tavily o un SearXNG propio.
  const busquedaProveedorLeido = leer('ORBE_BUSQUEDA_PROVEEDOR').toLowerCase()
  const busquedaClave = leer('ORBE_BUSQUEDA_KEY')
  const busquedaUrl = leer('ORBE_BUSQUEDA_URL')
  let busquedaProveedor: ProveedorBusquedaConfig | null = null
  if (/^(ningun[ao]|none|off|0)$/.test(busquedaProveedorLeido)) busquedaProveedor = null
  else if (busquedaProveedorLeido === 'tavily' || busquedaProveedorLeido === 'searxng') busquedaProveedor = busquedaProveedorLeido
  else {
    if (busquedaProveedorLeido && busquedaProveedorLeido !== 'auto') {
      avisos.push(`ORBE_BUSQUEDA_PROVEEDOR="${busquedaProveedorLeido}" no es válido (auto, tavily, searxng o ninguno); uso auto.`)
    }
    // Sin elegir, se deduce: una clave es de Tavily; una dirección sin clave, de un SearXNG.
    busquedaProveedor = busquedaClave ? 'tavily' : busquedaUrl ? 'searxng' : null
  }
  if (busquedaProveedor === 'tavily' && !busquedaClave) {
    avisos.push('ORBE_BUSQUEDA_PROVEEDOR=tavily necesita ORBE_BUSQUEDA_KEY; la búsqueda web queda apagada.')
    busquedaProveedor = null
  }
  if (busquedaProveedor === 'searxng' && !/^https?:\/\//i.test(busquedaUrl)) {
    avisos.push('ORBE_BUSQUEDA_PROVEEDOR=searxng necesita ORBE_BUSQUEDA_URL con la dirección de tu SearXNG (http o https); la búsqueda web queda apagada.')
    busquedaProveedor = null
  }

  const agenteLeido = leer('ORBE_AGENTE')
  let agenteActivo = true
  if (agenteLeido) {
    const b = leerBooleano(agenteLeido)
    if (b === undefined) avisos.push(`ORBE_AGENTE="${agenteLeido}" no es válido (auto, 1 o 0); lo dejo activo.`)
    else agenteActivo = b
  }

  // Apariencia: el personaje dibujado por defecto; el orbe clásico o un personaje de Rive si se pide.
  const aparienciaLeida = leer('ORBE_APARIENCIA').toLowerCase()
  let apariencia: Apariencia = '3d'
  if (aparienciaLeida === 'orbe' || aparienciaLeida === 'rive' || aparienciaLeida === 'personaje' || aparienciaLeida === '3d') apariencia = aparienciaLeida
  else if (aparienciaLeida) avisos.push(`ORBE_APARIENCIA="${aparienciaLeida}" no es válida (3d, personaje, orbe o rive); uso el personaje 3D.`)
  let tamano = 150
  const tamanoLeido = leer('ORBE_TAMANO')
  if (tamanoLeido) {
    if (TAMANOS_ORBE.some((t) => String(t.lado) === tamanoLeido)) tamano = Number(tamanoLeido)
    else avisos.push(`ORBE_TAMANO="${tamanoLeido}" no es válido (${TAMANOS_ORBE.map((t) => t.lado).join(', ')}); uso 150.`)
  }
  const modeloPropio = leer('ORBE_MODELO_PROPIO').toLowerCase() !== 'no'
  let diseno = DISENOS[0].id
  const disenoLeido = leer('ORBE_DISENO').toLowerCase()
  if (disenoLeido) {
    if (DISENOS.some((d) => d.id === disenoLeido)) diseno = disenoLeido
    else avisos.push(`ORBE_DISENO="${disenoLeido}" no existe (${DISENOS.map((d) => d.id).join(', ')}); uso ${diseno}.`)
  }
  const riveArchivo = leer('ORBE_RIVE_ARCHIVO')
  if (apariencia === 'rive' && !riveArchivo) {
    avisos.push('ORBE_APARIENCIA=rive necesita ORBE_RIVE_ARCHIVO con la ruta del .riv; uso el personaje.')
    apariencia = 'personaje'
  }
  const eventosActivo = leerBooleano(leer('ORBE_EVENTOS')) ?? false
  let puertoEventos = 47821
  const puertoLeido = leer('ORBE_EVENTOS_PUERTO')
  if (puertoLeido) {
    const n = Number(puertoLeido)
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) puertoEventos = n
    else avisos.push(`ORBE_EVENTOS_PUERTO="${puertoLeido}" no es válido (1024–65535); uso ${puertoEventos}.`)
  }

  const identidadLeida = leer('ORBE_IDENTIDAD').toLowerCase()
  let identidadId: ConfigIdentidad['id'] = 'orbe'
  if (esIdIdentidad(identidadLeida)) identidadId = identidadLeida
  else if (identidadLeida) avisos.push(`ORBE_IDENTIDAD="${identidadLeida}" no existe (orbe o atlas); uso orbe.`)

  const permitirLocalLeido = leer('ORBE_PERMITIR_LOCAL')
  let permitirLocal = false
  if (permitirLocalLeido) {
    const b = leerBooleano(permitirLocalLeido)
    if (b === undefined) avisos.push(`ORBE_PERMITIR_LOCAL="${permitirLocalLeido}" no es válido (1 o 0); queda apagado.`)
    else permitirLocal = b
  }

  const eccLeido = leer('ORBE_ECC')
  // B6 (22-nov): ECC activo por defecto; ORBE_ECC=0 lo apaga.
  let ecc = true
  if (eccLeido) {
    const b = leerBooleano(eccLeido)
    if (b === undefined) avisos.push(`ORBE_ECC="${eccLeido}" no es válido (1 o 0); queda activo.`)
    else ecc = b
  }

  // ORBE_DOMINIOS: «wikipedia.org, gob.es» (sin esquema ni ruta); vacío, todas las webs públicas.
  const dominios = leer('ORBE_DOMINIOS')
    .split(/[,;\s]+/)
    .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^\*\./, '').replace(/[/:].*$/, '').replace(/\.$/, ''))
    .filter(Boolean)

  // ORBE_MEMORIA_CLAUDE: carpetas separadas por «;», o «ninguna» para no importar nada.
  let memoriaOrigenes: string[] | null = null
  const origenesLeidos = leer('ORBE_MEMORIA_CLAUDE')
  if (origenesLeidos) {
    memoriaOrigenes = /^(ningun[ao]|none|off)$/i.test(origenesLeidos)
      ? []
      : origenesLeidos
          .split(';')
          .map((c) => c.trim())
          .filter(Boolean)
  }

  const claveEnArchivo = (delEnv['ANTHROPIC_API_KEY'] ?? '').trim()
  const eleccion = leer('ORBE_PROVEEDOR').toLowerCase() || 'auto'
  let proveedor: 'cli' | 'api' | 'openai'
  if (eleccion === 'cli') proveedor = 'cli'
  else if (eleccion === 'api') proveedor = 'api'
  else if (eleccion === 'openai') proveedor = 'openai'
  else {
    if (eleccion !== 'auto') avisos.push(`ORBE_PROVEEDOR="${eleccion}" no es válido (auto, cli, api, openai); uso auto.`)
    proveedor = claveEnArchivo ? 'api' : 'cli'
  }

  // Con `openai` el modelo hay que elegirlo: el de Claude por defecto no existiría en ese servicio.
  const modelo = leer('ORBE_MODELO') || (proveedor === 'openai' ? '' : proveedor === 'cli' ? MODELO_CLI_POR_DEFECTO : MODELO_POR_DEFECTO)
  if (proveedor === 'openai' && !modelo) avisos.push('ORBE_PROVEEDOR=openai necesita ORBE_MODELO (por ejemplo gpt-4o-mini).')

  const openaiUrl = leer('ORBE_OPENAI_URL') || URL_OPENAI_POR_DEFECTO
  const openaiKey = leer('ORBE_OPENAI_KEY') || leer('OPENAI_API_KEY')
  const urlDictado = leer('ORBE_STT_URL')
  // La clave del chat solo sirve de respaldo para el mismo servicio: nunca se manda a otra dirección distinta.
  const sinBarra = (url: string): string => url.replace(/\/+$/, '')
  const mismoServicio = (url: string): boolean => !url || sinBarra(url) === sinBarra(openaiUrl)
  const claveDictado = leer('ORBE_STT_KEY') || (mismoServicio(urlDictado) ? openaiKey : '')
  const urlVoz = leer('ORBE_TTS_URL')
  const claveVoz = leer('ORBE_TTS_KEY') || (mismoServicio(urlVoz) ? openaiKey : '')

  return {
    proveedor,
    modelo,
    esfuerzo,
    apiKey: proveedor === 'api' ? claveEnArchivo || leer('ANTHROPIC_API_KEY') : '',
    rutaCli: leer('CLAUDE_CLI_PATH'),
    openaiUrl,
    openaiKey: proveedor === 'openai' ? openaiKey : '',
    dictado: {
      // Con clave (la de OpenAI sirve) o con un servidor propio (ORBE_STT_URL, p. ej. un Whisper local).
      disponible: Boolean(claveDictado) || Boolean(urlDictado),
      url: urlDictado || openaiUrl,
      clave: claveDictado,
      modelo: leer('ORBE_STT_MODELO') || 'whisper-1',
      idioma: leer('ORBE_STT_IDIOMA') || 'es'
    },
    voz: {
      // La clave de otro servicio (p. ej. Groq en ORBE_OPENAI_KEY) no vale para la voz de OpenAI: sin ORBE_TTS_*, solo cuenta con el OpenAI de verdad.
      disponible: Boolean(urlVoz) || (Boolean(claveVoz) && (Boolean(leer('ORBE_TTS_KEY')) || openaiUrl === URL_OPENAI_POR_DEFECTO)),
      url: urlVoz || openaiUrl,
      clave: claveVoz,
      modelo: leer('ORBE_TTS_MODELO') || 'gpt-4o-mini-tts',
      // «onyx» es una voz de OpenAI: a Sol le da 404 («Voice not found»). Sin voz elegida, Sol usa la suya por defecto.
      voz: leer('ORBE_TTS_VOZ') || (esSol(urlVoz) ? '' : 'onyx'),
      instrucciones: leer('ORBE_TTS_INSTRUCCIONES') || INSTRUCCIONES_VOZ_POR_DEFECTO
    },
    contextoMax,
    atajoPanel: leer('ORBE_ATAJO_PANEL') || ATAJO_PANEL_POR_DEFECTO,
    atajoLeer: leer('ORBE_ATAJO_LEER') || ATAJO_LEER_POR_DEFECTO,
    atajoPausa: leer('ORBE_ATAJO_PAUSA') || ATAJO_PAUSA_POR_DEFECTO,
    fondosCarpeta: leer('ORBE_FONDOS'),
    memoriaMax,
    memoriaOrigenes,
    agente: { activo: agenteActivo, pasos: pasosAgente, busquedaMax, permitirLocal, dominios, ecc, proactivoMin },
    busqueda: { proveedor: busquedaProveedor, clave: busquedaClave, url: busquedaUrl },
    apariencia,
    tamano,
    modeloPropio,
    diseno,
    rive: { archivo: riveArchivo, maquina: leer('ORBE_RIVE_MAQUINA') },
    modelo3d: leer('ORBE_MODELO_3D'),
    eventos: { activo: eventosActivo, puerto: puertoEventos },
    vision: { proveedor: visionProveedor, modelo: leer('VISION_MODEL') || MODELO_VISION[visionProveedor], baseUrl: leer('VISION_BASE_URL'), maxDia: visionMax, clave: leer('VISION_API_KEY') },
    companero,
    identidad: { id: identidadId, nombre: leer('ORBE_IDENTIDAD_NOMBRE'), trato: leer('ORBE_TRATO') },
    avisos
  }
}

/** «claude-sonnet-5-5» → «Sonnet 5.5». Si no reconoce el formato, devuelve el id tal cual. */
export function nombreLegibleModelo(modelo: string): string {
  // Los alias del CLI (`sonnet`, `haiku`, `opus`): la familia, sin versión (la decide el CLI).
  if (/^(sonnet|haiku|opus|fable)$/.test(modelo)) return modelo[0].toUpperCase() + modelo.slice(1)
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(modelo)
  if (!m) return modelo
  const familia = m[1][0].toUpperCase() + m[1].slice(1)
  return `${familia} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}
