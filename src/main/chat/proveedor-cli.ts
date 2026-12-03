import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type { MotivoFin } from '../../shared/tipos'
import type { EjecutorHerramientas } from '../agente/ejecutor'
import { ServidorMcp, type ManejadorMcp, type RespuestaHerramienta } from '../agente/servidor-mcp'
import { agenteActivo, crearEjecutor, hayBusquedaWeb, type OpcionesAgente } from '../agente/sesion'
import { recortar } from '../agente/validacion'
import { describirResultadoBusquedaCli } from './busqueda-nativa'
import { construirBloques, type TurnoEntrada } from './contenido'
import { ErrorChat, crearError, errorDesdeCli, type InfoErrorCli } from './errores'
import { LectorLineas, interpretarLinea, type EventoCli } from './parseador-stream'
import { indiceAgentes } from '../agentes/perfiles'
import { PROMPT_SISTEMA, construirPromptSistema } from './prompt-sistema'
import type { Esfuerzo, ManejadoresTurno, ProveedorChat, ResultadoTurno } from './proveedor'

/** Cómo se lanza el proceso; se puede sustituir en las pruebas por un CLI de mentira. */
export type Lanzador = (args: string[], opciones: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess

export interface OpcionesProveedorCli {
  modelo: string
  esfuerzo: Esfuerzo
  /** Carpeta de trabajo del CLI: debe estar vacía para que no cargue ningún CLAUDE.md. */
  directorioTrabajo: string
  /** Ruta de claude.exe; si falta se busca con `where claude`. */
  rutaCli?: string
  lanzador?: Lanzador
  /** Reintentos de conexión que se toleran antes de dar el turno por fallido. */
  reintentosMax?: number
  /** Silencio máximo (sin ninguna salida del CLI) durante un turno. */
  silencioMaxMs?: number
  /** Tiempo que se espera a que el CLI confirme una interrupción antes de matarlo. */
  esperaInterrupcionMs?: number
  /** Bloque de memoria del usuario; se consulta al lanzar cada proceso (es decir, al empezar cada conversación). */
  memoria?: () => string | undefined
  /** Quién habla: la presentación de la identidad para el prompt (por defecto, Orbe). */
  identidad?: string
  /** Reloj, para la fecha del prompt (las pruebas lo fijan). */
  ahora?: () => Date
  /** Herramientas para actuar (modo agente): el CLI las usa a través de un servidor MCP local de Orbe. */
  agente?: OpcionesAgente
}

const VARIABLES_QUE_CAMBIAN_DE_CUENTA = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']

/** Cómo se llama, para el CLI, el servidor MCP de Orbe: las herramientas le llegan como `mcp__orbe__<nombre>`. */
const SERVIDOR_MCP = 'orbe'
/** Variable de entorno con el secreto del servidor MCP: así no viaja en la línea de comandos. */
const VARIABLE_TOKEN = 'ORBE_MCP_TOKEN'
/** El tiempo máximo por defecto que documenta el CLI para una herramienta MCP (~28 h): en la práctica, sin tope. */
export const MCP_SIN_TOPE_MS = 100_000_000
const LIMITE_PASOS =
  'No se ejecutó: la tarea alcanzó su límite de pasos. Resume al usuario lo que lograste y lo que falta.'

/** Lo que el CLI necesita saber para usar las herramientas de Orbe. */
export interface ArgumentosAgente {
  /** El JSON de `--mcp-config`: la dirección del servidor MCP local y cómo se identifica el CLI ante él. */
  configMcp: string
  /** Las herramientas que el CLI puede usar sin preguntar (nada más está permitido). */
  permitidas: string[]
  /** Dejar activas la búsqueda web y la lectura de páginas (WebFetch) que trae el propio CLI. */
  busquedaCli: boolean
  /** El JSON de `--agents` (agentes con nombre del usuario), si hay alguno. */
  agentes?: string
}

/**
 * Argumentos del CLI: un chat sin herramientas propias, sin ajustes del usuario y sin persistencia. Con `agente`, además,
 * las herramientas de Orbe por MCP (y, si se pide, la búsqueda web del CLI); todo lo demás sigue apagado y lo que no
 * esté en `permitidas` se niega sin preguntar.
 */
export function argumentosCli(modelo: string, esfuerzo: Esfuerzo, prompt: string = PROMPT_SISTEMA, agente?: ArgumentosAgente): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--model', modelo,
    '--effort', esfuerzo,
    '--tools', [...(agente?.agentes ? ['Agent'] : []), ...(agente?.busquedaCli ? ['WebSearch', 'WebFetch'] : [])].join(','),
    '--system-prompt', prompt,
    '--setting-sources', '',
    '--strict-mcp-config',
    ...(agente
      ? [
          '--mcp-config', agente.configMcp, '--allowedTools', agente.permitidas.join(','), '--permission-mode', 'dontAsk',
          ...(agente.agentes ? ['--agents', agente.agentes] : [])
        ]
      : []),
    '--no-session-persistence',
    '--disable-slash-commands'
  ]
}

/**
 * Busca el CLI de Claude. En Windows, con npm, `where claude` devuelve un .cmd; el ejecutable real está en
 * node_modules/@anthropic-ai/claude-code/bin junto a él, y se lanza el .exe directamente para no depender de un shell.
 * En macOS, `which` ya da algo ejecutable: el binario del instalador nativo o el enlace de npm (con su `#!/usr/bin/env node`).
 */
export function buscarRutaCli(
  salidaWhere: string[],
  existe: (ruta: string) => boolean = existsSync,
  entorno: NodeJS.ProcessEnv = process.env,
  plataforma: NodeJS.Platform = process.platform
): string | null {
  if (plataforma !== 'win32') {
    const inicio = entorno['HOME']
    const candidatas = [
      ...salidaWhere,
      ...(inicio ? [posix.join(inicio, '.local', 'bin', 'claude'), posix.join(inicio, '.claude', 'local', 'claude')] : []),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude'
    ]
    return candidatas.find((c) => existe(c)) ?? null
  }
  for (const candidata of salidaWhere) {
    if (/\.exe$/i.test(candidata) && existe(candidata)) return candidata
    const junto = win32.join(win32.dirname(candidata), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
    if (existe(junto)) return junto
  }
  const inicio = entorno['USERPROFILE']
  if (inicio) {
    const nativa = win32.join(inicio, '.local', 'bin', 'claude.exe')
    if (existe(nativa)) return nativa
  }
  return null
}

export function resolverRutaCli(rutaConfigurada?: string): string | null {
  const windows = process.platform === 'win32'
  if (rutaConfigurada) {
    if (!windows || /\.exe$/i.test(rutaConfigurada)) return existsSync(rutaConfigurada) ? rutaConfigurada : null
    // Si apuntan al shim (.cmd/.ps1), buscamos el .exe que hay a su lado.
    return buscarRutaCli([rutaConfigurada])
  }
  let salida: string[] = []
  try {
    salida = execFileSync(windows ? 'where' : 'which', windows ? ['claude'] : ['-a', 'claude'], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  } catch {
    // `where` y `which` fallan si no hay ninguna coincidencia.
  }
  return buscarRutaCli(salida)
}

interface TurnoActivo {
  manejadores: ManejadoresTurno
  resolver: (r: ResultadoTurno) => void
  rechazar: (e: ErrorChat) => void
  huboDeltas: boolean
  hayTexto: boolean
  cancelando: boolean
  /** Error decidido por nosotros (sin conexión, silencio) que sustituye al resultado del CLI. */
  errorForzado: ErrorChat | null
  errorCli: { codigo: string; texto: string } | null
  temporizadorSilencio: NodeJS.Timeout | null
  temporizadorInterrupcion: NodeJS.Timeout | null
  /** Se activa al detener o terminar el turno: corta lo que una herramienta esté haciendo. */
  controlador: AbortController
  /** Ejecuta las herramientas de este turno (política, permisos y registro de acciones); solo en modo agente. */
  ejecutor: EjecutorHerramientas | null
  /** Rondas de herramientas ya ejecutadas en este turno. */
  pasos: number
  limitePasos: boolean
  /** Llamadas a herramientas que Orbe está ejecutando ahora: mientras haya alguna, el silencio del CLI es normal. */
  herramientasEnCurso: number
  /** Las búsquedas web del propio CLI que se están contando en el chat (por identificador de la herramienta). */
  busquedas: Map<string, { titulo: string; parametros: string; leer: boolean; delegar?: boolean }>
}

/**
 * Habla con Claude a través del CLI instalado (usa tu sesión de Claude, sin API key). Mantiene un
 * único proceso `claude -p` por conversación: el propio CLI guarda el contexto entre turnos.
 */
export class ProveedorCli implements ProveedorChat {
  readonly nombre = 'cli' as const
  readonly modelo: string
  /** El CLI recibe el esfuerzo al arrancar su proceso: un cambio se nota al empezar la conversación siguiente. */
  readonly aplicaEsfuerzo = 'proxima_conversacion' as const

  private esfuerzo: Esfuerzo
  private hijo: ChildProcess | null = null
  private readonly lector = new LectorLineas()
  private turno: TurnoActivo | null = null
  private stderrFinal = ''
  private turnosCompletados = 0
  private contextoPerdido = false
  private cierreEsperado = false
  private contadorControl = 0
  private limite: { estado: string; reinicioSeg: number | null } | null = null

  private readonly reintentosMax: number
  private readonly silencioMaxMs: number
  private readonly esperaInterrupcionMs: number

  /** Las herramientas para actuar; null si no hay o no se pudieron preparar (entonces solo se conversa). */
  private agente: OpcionesAgente | undefined
  /** El servidor MCP local por el que el CLI usa las herramientas (se crea con el primer turno que las necesita). */
  private mcp: ServidorMcp | null = null
  private preparando = false
  /** Las herramientas se ejecutan de una en una, aunque el CLI pida varias a la vez. */
  private cola: Promise<unknown> = Promise.resolve()
  private contadorLlamadas = 0

  constructor(private readonly opciones: OpcionesProveedorCli) {
    this.modelo = opciones.modelo
    this.esfuerzo = opciones.esfuerzo
    this.reintentosMax = opciones.reintentosMax ?? 3
    this.silencioMaxMs = opciones.silencioMaxMs ?? 120_000
    this.esperaInterrupcionMs = opciones.esperaInterrupcionMs ?? 4000
    this.agente = agenteActivo(opciones.agente) ? opciones.agente : undefined
  }

  establecerEsfuerzo(nivel: Esfuerzo): void {
    this.esfuerzo = nivel
  }

  precalentar(): void {
    if (this.hijo || this.turno || this.preparando) return
    const lanzar = (): void => {
      try {
        this.asegurarProceso()
      } catch {
        // Si falla, el error se mostrará al enviar el primer mensaje.
      }
    }
    if (this.agente && !this.mcp?.url) {
      this.preparando = true
      void this.prepararServidor().finally(() => {
        this.preparando = false
        if (!this.hijo && !this.turno) lanzar()
      })
      return
    }
    lanzar()
  }

  async enviar(entrada: TurnoEntrada, manejadores: ManejadoresTurno): Promise<ResultadoTurno> {
    if (this.turno || this.preparando) {
      throw new ErrorChat(crearError('solicitud_invalida', { mensaje: 'Todavía estoy respondiendo al mensaje anterior.' }))
    }
    // El servidor de herramientas tiene que estar escuchando antes de lanzar el CLI, que se conecta al arrancar.
    if (this.agente && !this.mcp?.url) {
      this.preparando = true
      try {
        await this.prepararServidor(manejadores)
      } finally {
        this.preparando = false
      }
    }
    return this.enviarPreparado(entrada, manejadores)
  }

  /** Arranca el servidor MCP local; si no puede, el chat sigue sin herramientas en vez de fallar. */
  private async prepararServidor(manejadores?: ManejadoresTurno): Promise<void> {
    try {
      this.mcp ??= new ServidorMcp(this.manejadorMcp())
      await this.mcp.iniciar()
    } catch (e) {
      this.agente = undefined
      this.mcp = null
      manejadores?.alAviso?.('No he podido preparar las herramientas: sigo solo conversando, sin buscar ni abrir nada.')
      console.warn('[orbe] No se pudo iniciar el servidor de herramientas del CLI:', e)
    }
  }

  private enviarPreparado(entrada: TurnoEntrada, manejadores: ManejadoresTurno): Promise<ResultadoTurno> {
    let hijo: ChildProcess
    try {
      hijo = this.asegurarProceso()
    } catch (e) {
      return Promise.reject(e)
    }

    return new Promise<ResultadoTurno>((resolver, rechazar) => {
      const controlador = new AbortController()
      const turno: TurnoActivo = {
        manejadores,
        resolver,
        rechazar,
        huboDeltas: false,
        hayTexto: false,
        cancelando: false,
        errorForzado: null,
        errorCli: null,
        temporizadorSilencio: null,
        temporizadorInterrupcion: null,
        controlador,
        ejecutor: this.agente ? crearEjecutor(this.agente, controlador.signal, manejadores, entrada.texto) : null,
        pasos: 0,
        limitePasos: false,
        herramientasEnCurso: 0,
        busquedas: new Map()
      }
      this.turno = turno
      this.limite = null
      this.armarSilencio(turno)

      if (this.contextoPerdido) {
        this.contextoPerdido = false
        manejadores.alAviso?.('La sesión con Claude se reinició y ha olvidado lo anterior de esta conversación.')
      }

      const linea = JSON.stringify({ type: 'user', message: { role: 'user', content: construirBloques(entrada) } })
      hijo.stdin?.write(linea + '\n', (error) => {
        if (error && this.turno === turno) {
          this.cerrarTurnoConError(
            turno,
            new ErrorChat(crearError('desconocido', { mensaje: 'No he podido enviar el mensaje al CLI de Claude.', detalle: error.message }))
          )
        }
      })
    })
  }

  cancelar(): void {
    const turno = this.turno
    if (!turno || turno.cancelando) return
    turno.cancelando = true
    // Lo que una herramienta esté haciendo (o esperando: una tarjeta de permiso) se corta al instante.
    turno.controlador.abort()
    this.interrumpir(turno)
  }

  reiniciar(): void {
    this.terminarProceso()
    this.turnosCompletados = 0
    this.contextoPerdido = false
  }

  cerrar(): void {
    this.terminarProceso()
    const mcp = this.mcp
    this.mcp = null
    if (mcp) void mcp.cerrar()
  }

  // -------------------------------------------------------------------------------------------
  // Herramientas: el CLI las pide por MCP y aquí se ejecutan con la política de Orbe
  // -------------------------------------------------------------------------------------------

  private manejadorMcp(): ManejadorMcp {
    return {
      listar: () =>
        (this.agente?.registro.paraAnthropic() ?? []).map((d) => ({ name: d.name, description: d.description, inputSchema: d.input_schema })),
      llamar: (nombre, argumentos) => this.llamarHerramienta(nombre, argumentos)
    }
  }

  private llamarHerramienta(nombre: string, argumentos: unknown): Promise<RespuestaHerramienta> {
    const turno = this.turno
    if (!turno?.ejecutor) {
      return Promise.resolve({ texto: 'No hay ninguna tarea en curso, así que no ejecuto nada.', esError: true })
    }
    const ejecucion = this.cola.then(() => this.ejecutarHerramienta(turno, nombre, argumentos))
    this.cola = ejecucion.catch(() => undefined)
    return ejecucion
  }

  private async ejecutarHerramienta(turno: TurnoActivo, nombre: string, argumentos: unknown): Promise<RespuestaHerramienta> {
    if (this.turno !== turno || turno.cancelando || !turno.ejecutor || !this.agente) {
      return { texto: 'Cancelado por el usuario.', esError: true }
    }
    if (turno.pasos >= this.agente.maxPasos) {
      // El CLI no deja fijar un tope de rondas: se le niegan las que sobran para que resuma lo hecho.
      turno.limitePasos = true
      return { texto: LIMITE_PASOS, esError: true }
    }
    turno.pasos++
    turno.herramientasEnCurso++
    try {
      const r = await turno.ejecutor.ejecutar({ id: `mcp-${++this.contadorLlamadas}`, nombre, entrada: argumentos ?? {} })
      return { texto: r.contenido, esError: r.esError, imagen: r.imagen }
    } finally {
      turno.herramientasEnCurso--
      if (this.turno === turno) this.armarSilencio(turno)
    }
  }

  /** La búsqueda web y la lectura de páginas del CLI las ejecuta él: aquí solo se cuentan en el chat («Buscando: …»). */
  private alPedirHerramienta(turno: TurnoActivo, e: Extract<EventoCli, { k: 'herramienta_pedida' }>): void {
    if (e.nombre === 'Agent' || e.nombre === 'Task') {
      const quien = typeof e.entrada['subagent_type'] === 'string' ? e.entrada['subagent_type'] : 'un agente'
      const que = typeof e.entrada['description'] === 'string' ? e.entrada['description'] : ''
      const previa = { titulo: `Encargo a ${quien}${que ? `: ${recortar(que, 100)}` : ''}`, parametros: recortar(String(e.entrada['prompt'] ?? ''), 300), leer: false, delegar: true }
      turno.busquedas.set(e.id, previa)
      turno.manejadores.alAccion?.({ accionId: `busqueda-${e.id}`, herramienta: 'delegar', estado: 'en_curso', titulo: previa.titulo, parametros: previa.parametros })
      return
    }
    if (e.nombre === 'WebFetch') {
      const url = typeof e.entrada['url'] === 'string' ? e.entrada['url'].trim() : ''
      const previa = { titulo: `Leyendo: ${recortar(url || '…', 120)}`, parametros: recortar(JSON.stringify({ url }), 300), leer: true }
      turno.busquedas.set(e.id, previa)
      turno.manejadores.alAccion?.({ accionId: `busqueda-${e.id}`, herramienta: 'leer_web', estado: 'en_curso', titulo: previa.titulo, parametros: previa.parametros })
      return
    }
    if (e.nombre !== 'WebSearch') return
    const consulta = typeof e.entrada['query'] === 'string' ? e.entrada['query'].trim() : ''
    const previa = { titulo: `Buscando: ${recortar(consulta || '…', 120)}`, parametros: recortar(JSON.stringify({ consulta }), 300), leer: false }
    turno.busquedas.set(e.id, previa)
    turno.manejadores.alAccion?.({ accionId: `busqueda-${e.id}`, herramienta: 'buscar_web', estado: 'en_curso', ...previa })
  }

  private alResultadoHerramienta(turno: TurnoActivo, e: Extract<EventoCli, { k: 'herramienta_resultado' }>): void {
    const previa = turno.busquedas.get(e.id)
    if (!previa) return
    turno.busquedas.delete(e.id)
    if (previa.delegar) {
      // El CLI envuelve la respuesta del subagente con marcas internas: se quitan para el resumen.
      const limpio = e.texto.replace(/<([a-z-]+)>[\s\S]*?<\/\1>/g, '').replace(/\[Subagent hand-back\][^\n]*/g, '').trim()
      turno.manejadores.alAccion?.({
        accionId: `busqueda-${e.id}`,
        herramienta: 'delegar',
        titulo: previa.titulo,
        parametros: previa.parametros,
        estado: e.error ? 'error' : 'ok',
        resultado: recortar(limpio || (e.error ? 'El agente no pudo terminar.' : 'Hecho.'), 300)
      })
      return
    }
    turno.manejadores.alAccion?.({
      accionId: `busqueda-${e.id}`,
      herramienta: previa.leer ? 'leer_web' : 'buscar_web',
      titulo: previa.titulo,
      parametros: previa.parametros,
      estado: e.error ? 'error' : 'ok',
      resultado: e.error
        ? recortar(e.texto || (previa.leer ? 'No pude leer la página.' : 'La búsqueda falló.'), 300)
        : previa.leer
          ? recortar(e.texto, 300)
          : describirResultadoBusquedaCli(e.texto)
    })
  }

  // -------------------------------------------------------------------------------------------

  private asegurarProceso(): ChildProcess {
    if (this.hijo) return this.hijo

    const lanzador = this.opciones.lanzador ?? this.lanzadorReal()
    mkdirSync(this.opciones.directorioTrabajo, { recursive: true })

    // El CLI usa la sesión de Claude; si hubiera una API key suelta en el entorno, cobraría por ahí.
    const env = { ...process.env }
    for (const variable of VARIABLES_QUE_CAMBIAN_DE_CUENTA) delete env[variable]
    // Ni plugins del usuario (si Orbe se lanzó desde una sesión de Claude Code, heredaría sus carpetas de plugins).
    delete env['CLAUDE_CODE_PLUGIN_DIRS']
    // Sin topes de duración (B5, decisión del usuario del 22-nov): solo corta Detener. Según la documentación del CLI
    // (code.claude.com/docs/en/env-vars, 22-nov-2026), MCP_TOOL_TIMEOUT vale por defecto 100 000 000 ms (~28 h) y, en un
    // servidor HTTP como el de Orbe, hay que ponerlo explícito por encima de 60 000 o cada petición se corta al minuto.
    // Su máximo no está documentado (no verificado): se usa ese valor documentado. El vigilante de inactividad (5 min
    // por defecto en servidores de red) se apaga con 0, también documentado.
    env['MCP_TOOL_TIMEOUT'] = String(MCP_SIN_TOPE_MS)
    env['CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT'] = '0'
    // Y que quepa un resultado largo (ecc_tarea devuelve hasta 60 000 caracteres).
    env['MAX_MCP_OUTPUT_TOKENS'] = '40000'

    // Con herramientas, el CLI se conecta al servidor MCP local; el secreto va por entorno y no por la línea de comandos.
    const agente = this.agente
    const url = this.mcp?.url
    let paraAgente: ArgumentosAgente | undefined
    let indice: string | undefined
    if (agente && this.mcp && url) {
      env[VARIABLE_TOKEN] = this.mcp.token
      paraAgente = {
        configMcp: JSON.stringify({
          mcpServers: { [SERVIDOR_MCP]: { type: 'http', url, headers: { Authorization: `Bearer \${${VARIABLE_TOKEN}}` } } }
        }),
        permitidas: [
          ...agente.registro.nombres.map((n) => `mcp__${SERVIDOR_MCP}__${n}`),
          // Leer páginas: con ORBE_DOMINIOS, solo esas webs (regla de permisos del CLI «WebFetch(domain:…)»).
          ...(agente.busquedaCli ? ['WebSearch', ...(agente.dominios?.length ? agente.dominios.map((d) => `WebFetch(domain:${d})`) : ['WebFetch'])] : [])
        ],
        busquedaCli: agente.busquedaCli === true
      }
      // Agentes con nombre (Etapa 10): subagentes nativos del CLI, cada uno solo con sus herramientas mcp__orbe__*.
      const defs = agente.agentes?.() ?? {}
      if (Object.keys(defs).length > 0) {
        paraAgente.agentes = JSON.stringify(defs)
        paraAgente.permitidas.push('Agent')
        indice = indiceAgentes(defs)
        // En segundo plano el CLI daría dos resultados por turno; así el subagente trabaja dentro del turno.
        env['CLAUDE_CODE_DISABLE_BACKGROUND_TASKS'] = '1'
      }
    }

    // El prompt (con la fecha y la memoria del usuario) se fija al lanzar el proceso y vale para toda la conversación.
    const prompt = construirPromptSistema({
      ahora: this.opciones.ahora?.(),
      memoria: this.opciones.memoria?.(),
      identidad: this.opciones.identidad,
      pasosAgente: paraAgente ? agente?.maxPasos : undefined,
      busquedaWeb: paraAgente && agente ? hayBusquedaWeb(agente) : undefined,
      // Con la búsqueda del CLI las fuentes no salen en la interfaz: las cita el propio modelo.
      fuentesEnApp: agente?.busquedaCli !== true
    })
    const hijo = lanzador(argumentosCli(this.opciones.modelo, this.esfuerzo, indice ? `${prompt}\n\n${indice}` : prompt, paraAgente), {
      cwd: this.opciones.directorioTrabajo,
      env
    })
    this.hijo = hijo
    this.cierreEsperado = false
    this.stderrFinal = ''
    this.lector.reiniciar()

    hijo.stdout?.setEncoding('utf8')
    hijo.stdout?.on('data', (trozo: string) => this.alRecibirDatos(hijo, trozo))
    hijo.stderr?.setEncoding('utf8')
    hijo.stderr?.on('data', (trozo: string) => {
      this.stderrFinal = (this.stderrFinal + trozo).slice(-4000)
    })
    hijo.stdin?.on('error', () => {
      // EPIPE si el proceso ya murió: lo gestiona el evento 'exit'.
    })
    hijo.on('error', (error: NodeJS.ErrnoException) => this.alFallarElLanzamiento(hijo, error))
    hijo.on('exit', (codigo, senal) => this.alSalir(hijo, codigo, senal))
    return hijo
  }

  private lanzadorReal(): Lanzador {
    const ruta = resolverRutaCli(this.opciones.rutaCli)
    if (!ruta) throw new ErrorChat(crearError('cli_no_encontrado'))
    return (args, { cwd, env }) =>
      spawn(ruta, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  }

  private alRecibirDatos(hijo: ChildProcess, trozo: string): void {
    if (hijo !== this.hijo) return
    if (this.turno) this.armarSilencio(this.turno)
    for (const linea of this.lector.alimentar(trozo)) {
      for (const evento of interpretarLinea(linea)) this.manejarEvento(evento)
    }
  }

  private manejarEvento(evento: EventoCli): void {
    if (evento.k === 'limite') {
      this.limite = { estado: evento.estado, reinicioSeg: evento.reinicioSeg }
      this.turno?.manejadores.alLimite?.({ estado: evento.estado, tipo: evento.tipo, reinicio: evento.reinicioSeg })
      return
    }
    const turno = this.turno
    if (!turno) return

    switch (evento.k) {
      case 'texto':
        turno.huboDeltas = true
        turno.hayTexto = true
        turno.manejadores.alTexto(evento.delta)
        break
      case 'mensaje_completo':
        // Respaldo: solo si no llegaron deltas durante el turno.
        if (!turno.huboDeltas) {
          turno.hayTexto = true
          turno.manejadores.alTexto(evento.texto)
        }
        break
      case 'herramienta_pedida':
        this.alPedirHerramienta(turno, evento)
        break
      case 'herramienta_resultado':
        this.alResultadoHerramienta(turno, evento)
        break
      case 'progreso_agente': {
        // Sin tool_use_id, el último encargo en curso.
        const id = turno.busquedas.get(evento.id)?.delegar ? evento.id : [...turno.busquedas].reverse().find(([, p]) => p.delegar)?.[0]
        const previa = id ? turno.busquedas.get(id) : undefined
        if (id && previa) {
          turno.manejadores.alAccion?.({
            accionId: `busqueda-${id}`,
            herramienta: 'delegar',
            estado: 'en_curso',
            titulo: previa.titulo,
            parametros: previa.parametros,
            resultado: `Usando ${evento.herramienta.replace(/^mcp__orbe__/, '')}…`
          })
        }
        break
      }
      case 'error_mensaje':
        turno.errorCli = { codigo: evento.codigo, texto: evento.texto }
        break
      case 'reintento':
        this.alReintentar(turno, evento)
        break
      case 'resultado':
        if (evento.uso) turno.manejadores.alUso?.(evento.uso)
        this.alTerminarTurno(turno, evento)
        break
      default:
        break
    }
  }

  /**
   * El CLI reintenta hasta 10 veces con esperas de hasta 40 s. Para un asistente de escritorio eso
   * es una eternidad: tras unos pocos intentos damos el turno por fallido y lo decimos claramente.
   */
  private alReintentar(turno: TurnoActivo, e: Extract<EventoCli, { k: 'reintento' }>): void {
    turno.manejadores.alReintento?.(e.intento, this.reintentosMax)
    if (e.intento < this.reintentosMax || turno.errorForzado || turno.cancelando) return

    // Sin estado HTTP no hubo respuesta del servidor: es un problema de conexión.
    const detalle = `${e.intento} intentos fallidos (${e.error})`
    turno.errorForzado = new ErrorChat(
      e.estadoHttp === null
        ? crearError('sin_conexion', { detalle })
        : errorDesdeCli({ estadoHttp: e.estadoHttp, reinicioSeg: this.limite?.reinicioSeg, texto: detalle })
    )
    this.interrumpir(turno)
  }

  private alTerminarTurno(turno: TurnoActivo, r: Extract<EventoCli, { k: 'resultado' }>): void {
    if (turno.errorForzado) {
      this.cerrarTurnoConError(turno, turno.errorForzado)
      return
    }
    if (r.error) {
      if (turno.cancelando) {
        this.cerrarTurnoOk(turno, 'cancelado')
        return
      }
      const info: InfoErrorCli = {
        codigoCli: turno.errorCli?.codigo,
        estadoHttp: r.estadoHttp,
        texto: turno.errorCli?.texto || r.texto,
        reinicioSeg: this.limite?.reinicioSeg,
        limiteRechazado: this.limite?.estado === 'rejected',
        stderr: this.stderrFinal
      }
      this.cerrarTurnoConError(turno, new ErrorChat(errorDesdeCli(info)))
      return
    }
    if (r.parada === 'refusal') {
      this.cerrarTurnoConError(turno, new ErrorChat(crearError('rechazo')))
      return
    }
    const motivo: MotivoFin = turno.cancelando
      ? 'cancelado'
      : r.parada === 'max_tokens'
        ? 'limite_tokens'
        : turno.limitePasos
          ? 'limite_pasos'
          : 'completo'
    this.cerrarTurnoOk(turno, motivo)
  }

  private cerrarTurnoOk(turno: TurnoActivo, motivo: MotivoFin): void {
    this.limpiarTurno(turno)
    if (motivo !== 'cancelado') this.turnosCompletados++
    turno.resolver({ motivo })
  }

  private cerrarTurnoConError(turno: TurnoActivo, error: ErrorChat): void {
    this.limpiarTurno(turno)
    turno.rechazar(error)
  }

  private limpiarTurno(turno: TurnoActivo): void {
    if (turno.temporizadorSilencio) clearTimeout(turno.temporizadorSilencio)
    if (turno.temporizadorInterrupcion) clearTimeout(turno.temporizadorInterrupcion)
    // Si quedara una herramienta a medias (el CLI se cerró, el turno terminó), se corta.
    turno.controlador.abort()
    if (this.turno === turno) this.turno = null
  }

  private armarSilencio(turno: TurnoActivo): void {
    if (turno.temporizadorSilencio) clearTimeout(turno.temporizadorSilencio)
    turno.temporizadorSilencio = setTimeout(() => {
      if (this.turno !== turno || turno.errorForzado) return
      // Mientras Orbe ejecuta una herramienta (o espera tu permiso) el CLI no dice nada, y eso no es un cuelgue.
      if (turno.herramientasEnCurso > 0) return this.armarSilencio(turno)
      turno.errorForzado = new ErrorChat(
        crearError('tiempo_agotado', { detalle: `Sin respuesta del CLI durante ${Math.round(this.silencioMaxMs / 1000)} s` })
      )
      this.interrumpir(turno)
    }, this.silencioMaxMs)
  }

  /** Pide al CLI que corte la generación; si no contesta a tiempo, se mata el proceso. */
  private interrumpir(turno: TurnoActivo): void {
    if (turno.temporizadorInterrupcion) return
    const solicitud = { type: 'control_request', request_id: `orbe-${++this.contadorControl}`, request: { subtype: 'interrupt' } }
    this.hijo?.stdin?.write(JSON.stringify(solicitud) + '\n')
    turno.temporizadorInterrupcion = setTimeout(() => {
      if (this.turno === turno) this.hijo?.kill()
    }, this.esperaInterrupcionMs)
  }

  private alFallarElLanzamiento(hijo: ChildProcess, error: NodeJS.ErrnoException): void {
    if (hijo !== this.hijo) return
    this.hijo = null
    const turno = this.turno
    if (!turno) return
    const codigo = error.code === 'ENOENT' ? 'cli_no_encontrado' : 'desconocido'
    this.cerrarTurnoConError(turno, new ErrorChat(crearError(codigo, { detalle: error.message })))
  }

  private alSalir(hijo: ChildProcess, codigo: number | null, senal: NodeJS.Signals | null): void {
    if (hijo !== this.hijo) return
    this.hijo = null
    this.lector.reiniciar()

    // Salir tras un fallo de sesión es normal: solo se pierde contexto si ya había conversación.
    if (!this.cierreEsperado && this.turnosCompletados > 0) this.contextoPerdido = true

    const turno = this.turno
    if (!turno) return
    if (turno.errorForzado) {
      this.cerrarTurnoConError(turno, turno.errorForzado)
    } else if (turno.cancelando) {
      this.cerrarTurnoOk(turno, 'cancelado')
    } else if (turno.errorCli) {
      this.cerrarTurnoConError(
        turno,
        new ErrorChat(errorDesdeCli({ codigoCli: turno.errorCli.codigo, texto: turno.errorCli.texto, stderr: this.stderrFinal }))
      )
    } else {
      const como = senal ? `señal ${senal}` : `código ${codigo}`
      this.cerrarTurnoConError(
        turno,
        new ErrorChat(
          crearError('desconocido', {
            mensaje: 'El CLI de Claude se ha cerrado de forma inesperada.',
            detalle: `${como}${this.stderrFinal ? ` · ${this.stderrFinal.trim().slice(-400)}` : ''}`
          })
        )
      )
    }
  }

  /** Cierra el proceso sin considerarlo un fallo (nueva conversación, salir de la app). */
  private terminarProceso(): void {
    const hijo = this.hijo
    this.cierreEsperado = true
    const turno = this.turno
    if (turno) this.cerrarTurnoOk(turno, 'cancelado')
    this.hijo = null
    if (hijo) {
      hijo.removeAllListeners('exit')
      try {
        hijo.stdin?.end()
      } catch {
        // ya cerrado
      }
      hijo.kill()
    }
  }
}
