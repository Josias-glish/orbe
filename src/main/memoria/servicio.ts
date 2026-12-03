import type {
  TipoMemoria,
  AvisoMemoria,
  CambiosRecuerdo,
  ConversacionArchivada,
  MensajeGuardado,
  PropuestaLimpieza,
  EstadoMemoria,
  InformeImportacion,
  InicioMemoria,
  ResultadoMemoria
} from '../../shared/tipos'
import { AlmacenMemoria, MAX_BORRADOS, MAX_CUERPO, MAX_DESCRIPCION, MAX_RECUERDOS, type Borrado, type Recuerdo } from './almacen'
import { construirBloqueMemoria } from './bloque'
import { detectarOrdenRecordar } from './captura'
import { AlmacenConversacion, construirHistorialPrevio, tituloDe } from './conversacion'
import { caducado, proponerLimpieza } from './consolidar'
import { carpetasClaudePorDefecto, importarDeClaude } from './importador'
import { buscarSensible } from './secretos'

export interface OpcionesServicioMemoria {
  /** Carpeta de los recuerdos (un .md por recuerdo). */
  carpeta: string
  /** Archivo donde se guarda la conversación en curso. */
  archivoConversacion: string
  /** Presupuesto de caracteres de recuerdos que viajan en cada conversación. */
  max: number
  /** Carpetas de memoria de Claude de donde importar; null = las de Claude Code por defecto. */
  origenesClaude: string[] | null
  ahora?: () => Date
  /** Cuándo se usó por última vez cada recuerdo (base de datos local); sin esto nada caduca. */
  ultimoUso?: (id: string) => string | null
  /** Un intercambio terminó: marca como usados los recuerdos que tienen que ver con lo que se habló. */
  alTurno?: (usuario: string) => void
}

/** Resultado de interpretar un mensaje como orden de memoria: qué se le dice al usuario y qué se le cuenta al modelo. */
export interface CapturaMemoria {
  aviso: AvisoMemoria
  nota: string
}

/** La primera línea del texto, recortada por palabras para que quepa como resumen. */
function resumir(texto: string, max: number): string {
  const linea = texto.split('\n').find((l) => l.trim())?.trim() ?? ''
  if (linea.length <= max) return linea
  const corte = linea.lastIndexOf(' ', max)
  return `${linea.slice(0, corte > max * 0.6 ? corte : max).trimEnd()}…`
}

const plural = (n: number, uno: string, varios: string): string => (n === 1 ? uno : varios)

/**
 * Lo que Orbe sabe del usuario entre sesiones: sus recuerdos (propios o traídos de la memoria de Claude)
 * y la conversación que dejó a medias. Todo vive en claro en la carpeta de datos de la aplicación.
 */
export class ServicioMemoria {
  private readonly almacen: AlmacenMemoria
  private readonly conversacion: AlmacenConversacion
  private historialPendiente: string | null = null

  constructor(private readonly opciones: OpcionesServicioMemoria) {
    this.almacen = new AlmacenMemoria(opciones.carpeta)
    this.conversacion = new AlmacenConversacion(opciones.archivoConversacion)
  }

  private ahora(): Date {
    return this.opciones.ahora?.() ?? new Date()
  }

  /** La carpeta donde viven los recuerdos (para abrirla en el Explorador). */
  get carpeta(): string {
    return this.opciones.carpeta
  }

  /** Al arrancar: la primera vez trae la memoria de Claude (y lo avisa una vez); después prepara la conversación guardada. */
  iniciar(): void {
    if (!this.almacen.config().importacionInicialHecha) {
      const informe = this.importar()
      const config = this.almacen.config()
      config.importacionInicialHecha = true
      config.bienvenida =
        informe.nuevas > 0
          ? `He cargado ${informe.nuevas} ${plural(informe.nuevas, 'nota', 'notas')} de la memoria de Claude (quién eres, tus gustos y tus proyectos). ` +
            'Puedes revisarlas, desactivar las que no quieras o borrarlas desde el botón de memoria.'
          : null
      this.almacen.guardarConfig(config)
    }
    this.prepararHistorial()
  }

  activa(): boolean {
    return this.almacen.config().activa
  }

  fijarActiva(activa: boolean): void {
    const config = this.almacen.config()
    config.activa = activa
    this.almacen.guardarConfig(config)
    if (activa) this.prepararHistorial()
    else this.historialPendiente = null
  }

  // -------------------------------------------------------------------------------------------
  // Recuerdos
  // -------------------------------------------------------------------------------------------

  /** El bloque «Memoria del usuario» para el prompt de una conversación nueva; undefined si no hay o está apagada. */
  bloquePrompt(): string | undefined {
    if (!this.activa()) return undefined
    const texto = construirBloqueMemoria(this.almacen.listar().map((r) => paraPrompt(r, this.caduco(r))), this.opciones.max).texto
    return texto || undefined
  }

  estado(): EstadoMemoria {
    const recuerdos = this.almacen.listar()
    const bloque = construirBloqueMemoria(recuerdos.map((r) => paraPrompt(r, this.caduco(r))), this.opciones.max)
    const ultimo = this.ultimoBorrado()
    return {
      activa: this.activa(),
      propuestas: this.propuestas(recuerdos),
      recuerdos: recuerdos.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        titulo: r.descripcion,
        cuerpo: r.cuerpo,
        origen: r.origen,
        fuente: r.fuente ?? (r.origen === 'claude' ? 'Memoria de Claude Code' : undefined),
        usar: r.usar,
        completo: r.completo,
        ...(this.caduco(r) ? { caducado: true } : {}),
        caracteres: bloque.porRecuerdo[r.id] ?? 0,
        modificado: r.modificado
      })),
      presupuesto: { usados: bloque.usados, max: this.opciones.max, omitidos: bloque.omitidos },
      carpeta: this.opciones.carpeta,
      hayConversacion: this.conversacion.hay(),
      // v2:memoria — lo último borrado, para el botón «Recuperar».
      ...(ultimo ? { recuperable: { id: ultimo.id, titulo: ultimo.titulo } } : {})
    }
  }

  /** Crea una nota del usuario. Con `forzar` se guarda aunque parezca contener un dato delicado. */
  guardarNota(texto: string, forzar = false, fuente = 'A mano, desde el gestor de memoria'): ResultadoMemoria {
    const creada = this.crearNota(texto, forzar, fuente)
    if (creada.ok) return { ok: true, id: creada.id, estado: this.estado() }
    return { ok: false, error: creada.error, ...(creada.sensible ? { sensible: true } : {}) }
  }

  /**
   * Crea una nota. Si no puede, devuelve el mensaje completo (`error`, para el gestor) y el `motivo` corto
   * (para completar «No se guardó: …» en el chat y para contárselo al modelo).
   */
  private crearNota(
    texto: string,
    forzar: boolean,
    fuente: string,
    extra: { tipo?: TipoMemoria; resumen?: string } = {}
  ): { ok: true; id: string; duplicado: boolean } | { ok: false; error: string; motivo: string; sensible?: boolean } {
    const cuerpo = texto.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    if (!cuerpo) return { ok: false, error: 'Escribe algo que Orbe deba recordar.', motivo: 'no hay nada que guardar' }
    if (cuerpo.length > MAX_CUERPO) {
      return {
        ok: false,
        error: `Es demasiado largo (máximo ${MAX_CUERPO} caracteres).`,
        motivo: `es demasiado largo (máximo ${MAX_CUERPO} caracteres)`
      }
    }

    const existentes = this.almacen.listar()
    const igual = existentes.find((r) => r.cuerpo.trim().toLowerCase() === cuerpo.toLowerCase())
    if (igual) return { ok: true, id: igual.id, duplicado: true }
    if (existentes.length >= MAX_RECUERDOS) {
      return {
        ok: false,
        error: `Ya hay ${MAX_RECUERDOS} recuerdos. Borra alguno antes de añadir más.`,
        motivo: `ya hay ${MAX_RECUERDOS} recuerdos guardados`
      }
    }
    const resumen = extra.resumen?.replace(/\s+/g, ' ').trim()
    if (resumen && resumen.length > MAX_DESCRIPCION) {
      return { ok: false, error: `El resumen es demasiado largo (máximo ${MAX_DESCRIPCION} caracteres).`, motivo: 'el resumen es demasiado largo' }
    }
    if (!forzar) {
      const sensible = buscarSensible(resumen ? `${resumen}\n${cuerpo}` : cuerpo)
      if (sensible) {
        return {
          ok: false,
          error: `Parece contener ${sensible}. No se guardó, por si es un dato que no debe quedar escrito.`,
          motivo: `parece contener ${sensible}`,
          sensible: true
        }
      }
    }

    const tipo = extra.tipo ?? 'nota'
    const id = this.almacen.idLibre(`${tipo}-${resumir(cuerpo, 40)}`)
    this.almacen.guardar({
      id,
      tipo,
      descripcion: resumen || resumir(cuerpo, 140),
      cuerpo,
      origen: 'usuario',
      fuente,
      usar: true,
      completo: true,
      modificado: this.ahora().toISOString()
    })
    return { ok: true, id, duplicado: false }
  }

  actualizar(id: string, cambios: CambiosRecuerdo, forzar = false): ResultadoMemoria {
    const actual = this.almacen.obtener(id)
    if (!actual) return { ok: false, error: 'Ese recuerdo ya no existe.' }

    const siguiente: Recuerdo = { ...actual }
    if (cambios.titulo !== undefined) {
      const titulo = cambios.titulo.replace(/\s+/g, ' ').trim()
      if (!titulo) return { ok: false, error: 'El resumen no puede estar vacío.' }
      if (titulo.length > MAX_DESCRIPCION) return { ok: false, error: `El resumen es demasiado largo (máximo ${MAX_DESCRIPCION} caracteres).` }
      siguiente.descripcion = titulo
    }
    if (cambios.cuerpo !== undefined) {
      const cuerpo = cambios.cuerpo.replace(/\r\n?/g, '\n').trim()
      if (cuerpo.length > MAX_CUERPO) return { ok: false, error: `Es demasiado largo (máximo ${MAX_CUERPO} caracteres).` }
      siguiente.cuerpo = cuerpo
      // Si el resumen se sacó del texto anterior (nadie lo escribió) y no llega uno nuevo, se rehace: si no, el resumen
      // (lo que se ve en la lista y viaja al prompt) seguiría diciendo lo de antes.
      if (cambios.titulo === undefined && cuerpo && actual.descripcion === resumir(actual.cuerpo, 140)) siguiente.descripcion = resumir(cuerpo, 140)
    }
    if (cambios.usar !== undefined) siguiente.usar = cambios.usar
    if (cambios.completo !== undefined) siguiente.completo = cambios.completo

    const cambioTexto = siguiente.descripcion !== actual.descripcion || siguiente.cuerpo !== actual.cuerpo
    if (cambioTexto) {
      if (!forzar) {
        const sensible = buscarSensible(`${siguiente.descripcion}\n${siguiente.cuerpo}`)
        if (sensible) {
          return { ok: false, error: `Parece contener ${sensible}. No se guardó, por si es un dato que no debe quedar escrito.`, sensible: true }
        }
      }
      siguiente.modificado = this.ahora().toISOString()
    }
    this.almacen.guardar(siguiente)
    return { ok: true, id, estado: this.estado() }
  }

  /** Borra un recuerdo. Si venía de Claude, se anota para que una nueva importación no lo resucite. */
  private caduco(r: Recuerdo): boolean {
    return !!this.opciones.ultimoUso && caducado(r, this.opciones.ultimoUso(r.id), this.ahora())
  }

  /** La consolidación: duplicados y recuerdos sin usar que se proponen archivar. */
  propuestas(recuerdos = this.almacen.listar()): PropuestaLimpieza[] {
    const uso = this.opciones.ultimoUso ?? (() => new Date().toISOString())
    return proponerLimpieza(recuerdos, uso, this.ahora(), new Set(this.almacen.config().descartadas ?? []))
  }

  /** Aceptar archiva el recuerdo (a `_archivo/`, sin borrarlo); descartar hace que no se vuelva a proponer. */
  resolverPropuesta(id: string, aceptar: boolean): ResultadoMemoria {
    const p = this.propuestas().find((x) => x.id === id)
    if (!p) return { ok: false, error: 'Esa propuesta ya no está.' }
    const config = this.almacen.config()
    if (aceptar) {
      // Como un borrado: a `_archivo/`, recuperable, y si venía de Claude no se vuelve a importar.
      const r = this.almacen.obtener(p.archivar)
      if (r) this.apartar(r)
    } else {
      config.descartadas = [...(config.descartadas ?? []), id].slice(-500)
      this.almacen.guardarConfig(config)
    }
    return { ok: true, estado: this.estado() }
  }

  /**
   * Borra un recuerdo: se aparta a `_archivo/` y queda anotado para poder recuperarlo (decisión del usuario del
   * 22-nov: lo borrado no se pierde). Si venía de Claude, se ignora para que una nueva importación no lo resucite.
   */
  borrar(id: string): ResultadoMemoria {
    const r = this.almacen.obtener(id)
    if (!r) return { ok: false, error: 'Ese recuerdo ya no existe.' }
    if (!this.apartar(r)) return { ok: false, error: 'No se pudo apartar el recuerdo.' }
    return { ok: true, id, estado: this.estado() }
  }

  /** Mueve un recuerdo a `_archivo/` y lo apunta en la lista de borrados (el más reciente, al final). */
  private apartar(r: Recuerdo): boolean {
    const config = this.almacen.config()
    const clave = Object.keys(config.importados).find((k) => config.importados[k].id === r.id)
    const archivo = this.almacen.archivar(r.id)
    if (!archivo) return false
    const borrado: Borrado = {
      id: r.id,
      archivo,
      titulo: r.descripcion,
      fecha: this.ahora().toISOString(),
      ...(clave ? { importado: { clave, registro: config.importados[clave] } } : {})
    }
    if (clave) {
      delete config.importados[clave]
      if (!config.ignorados.includes(clave)) config.ignorados.push(clave)
    }
    config.borrados = [...(config.borrados ?? []), borrado].slice(-MAX_BORRADOS)
    this.almacen.guardarConfig(config)
    return true
  }

  /** Lo último que se borró (y aún se puede recuperar). */
  ultimoBorrado(): Borrado | null {
    const lista = this.almacen.config().borrados ?? []
    return lista[lista.length - 1] ?? null
  }

  /**
   * Deshace un borrado: el último, o el de ese id. El recuerdo vuelve tal como estaba (si su id ya está ocupado, con
   * uno nuevo) y, si venía de Claude, recupera su registro de importación para que no se importe dos veces.
   */
  recuperar(id?: string): ResultadoMemoria {
    const config = this.almacen.config()
    const lista = config.borrados ?? []
    const indice = id === undefined ? lista.length - 1 : lista.map((b) => b.id).lastIndexOf(id)
    const b = lista[indice]
    if (!b) return { ok: false, error: id ? 'No hay ningún borrado reciente con ese id.' : 'No hay nada borrado que recuperar.' }
    if (this.almacen.listar().length >= MAX_RECUERDOS) return { ok: false, error: `Ya hay ${MAX_RECUERDOS} recuerdos. Borra alguno antes.` }
    const nuevoId = this.almacen.obtener(b.id) ? this.almacen.idLibre(b.id) : b.id
    config.borrados = lista.filter((_, i) => i !== indice)
    if (!this.almacen.restaurar(b.archivo, nuevoId)) {
      // El archivo ya no está en `_archivo/` (se movió a mano): se olvida la entrada.
      this.almacen.guardarConfig(config)
      return { ok: false, error: 'Ese recuerdo ya no está en el archivo: no se puede recuperar.' }
    }
    if (b.importado) {
      const clave = b.importado.clave
      config.importados[clave] = { ...b.importado.registro, id: nuevoId }
      config.ignorados = config.ignorados.filter((k) => k !== clave)
    }
    this.almacen.guardarConfig(config)
    return { ok: true, id: nuevoId, estado: this.estado() }
  }

  // v2:memoria — lo que usan las herramientas del agente (memoria_agregar, memoria_modificar, memoria_listar).

  /** Crea un recuerdo pedido por el modelo. Nunca se fuerza: lo que parece una clave no se guarda. */
  agregar(
    texto: string,
    extra: { tipo?: TipoMemoria; resumen?: string; fuente?: string } = {}
  ): { ok: true; id: string; duplicado: boolean; titulo: string } | { ok: false; motivo: string } {
    if (!this.activa()) return { ok: false, motivo: 'la memoria está desactivada (el usuario puede activarla desde el gestor de memoria)' }
    const r = this.crearNota(texto, false, extra.fuente ?? this.fuenteChat(), extra)
    if (!r.ok) return { ok: false, motivo: r.motivo }
    return { ...r, titulo: this.almacen.obtener(r.id)?.descripcion ?? '' }
  }

  /**
   * Cambia el texto de un recuerdo. Si su resumen se sacó del texto anterior (no lo escribió nadie), se rehace con el
   * nuevo para que no quede desfasado; si se da `resumen`, manda ese. Lo que parece una clave no se guarda.
   */
  modificar(id: string, texto: string, resumen?: string): ResultadoMemoria {
    const actual = this.almacen.obtener(id)
    if (!actual) return { ok: false, error: 'Ese recuerdo no existe (mira los id con memoria_listar).' }
    const cuerpo = texto.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    if (!cuerpo) return { ok: false, error: 'El texto nuevo está vacío. Para quitarlo, usa memoria_borrar.' }
    const titulo = resumen?.trim()
    return this.actualizar(id, { cuerpo, ...(titulo ? { titulo } : {}) })
  }

  /** Los recuerdos con su id, para que el modelo sepa cuál cambiar o borrar. Con `filtro`, solo los que lo contienen. */
  listarBreve(filtro?: string): Array<Pick<Recuerdo, 'id' | 'tipo' | 'descripcion' | 'usar'>> {
    const plano = (t: string): string =>
      t
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
    const f = filtro ? plano(filtro).trim() : ''
    return this.almacen
      .listar()
      .filter((r) => !f || plano(`${r.id} ${r.descripcion} ${r.cuerpo}`).includes(f))
      .map((r) => ({ id: r.id, tipo: r.tipo, descripcion: r.descripcion, usar: r.usar }))
  }

  /** Un recuerdo por su id (para enseñárselo al usuario antes de borrarlo). */
  obtener(id: string): Recuerdo | null {
    return this.almacen.obtener(id)
  }

  /** Borra todos los recuerdos (la conversación guardada se olvida con «Nueva conversación»). */
  vaciar(): ResultadoMemoria {
    this.almacen.vaciar()
    return { ok: true, estado: this.estado() }
  }

  importar(): InformeImportacion {
    return importarDeClaude(this.opciones.origenesClaude ?? carpetasClaudePorDefecto(), this.almacen, this.ahora())
  }

  // -------------------------------------------------------------------------------------------
  // Órdenes de memoria en el chat («Recuerda que…»)
  // -------------------------------------------------------------------------------------------

  /**
   * Si el mensaje es una orden de recordar un dato, la ejecuta y devuelve qué ha pasado, tanto para
   * mostrárselo al usuario como para que el modelo no afirme algo falso (él no puede guardar nada).
   */
  capturar(texto: string): CapturaMemoria | null {
    const orden = detectarOrdenRecordar(texto)
    if (!orden) return null
    const noGuardado = (motivo: string, pista: string): CapturaMemoria => ({
      aviso: { tipo: 'no_guardado', motivo },
      nota: `Orbe NO ha guardado la nota «${orden.hecho}» en la memoria del usuario. Motivo: ${motivo}. ${pista}`
    })

    if (!this.activa()) {
      return noGuardado('la memoria está desactivada', 'Díselo y explícale que puede activarla desde el botón de memoria del panel.')
    }
    const r = this.crearNota(orden.hecho, false, this.fuenteChat())
    if (!r.ok) {
      const pista = r.sensible
        ? 'Díselo con amabilidad y sugiérele no compartir datos así; si de verdad quiere guardarlo, puede hacerlo a mano desde el botón de memoria.'
        : 'Díselo con amabilidad.'
      return noGuardado(r.motivo, pista)
    }
    if (r.duplicado) {
      return {
        aviso: { tipo: 'guardado', id: r.id, texto: orden.hecho },
        nota: `El usuario ha pedido recordar «${orden.hecho}», pero Orbe ya lo tenía en su memoria. Díselo en una frase corta.`
      }
    }
    return {
      aviso: { tipo: 'guardado', id: r.id, texto: orden.hecho },
      nota: `Orbe ha guardado esta nota en la memoria del usuario: «${orden.hecho}». Confírmaselo en una frase corta y no la repitas entera.`
    }
  }

  // -------------------------------------------------------------------------------------------
  // Conversación guardada
  // -------------------------------------------------------------------------------------------

  /** Lo que el panel necesita al abrirse: la conversación anterior y, una sola vez, el aviso de la importación. */
  inicioPanel(): InicioMemoria {
    const config = this.almacen.config()
    const bienvenida = config.bienvenida
    if (bienvenida !== null) {
      config.bienvenida = null
      this.almacen.guardarConfig(config)
    }
    return { mensajes: config.activa ? this.conversacion.cargar() : [], bienvenida }
  }

  private prepararHistorial(): void {
    this.historialPendiente = this.activa() ? construirHistorialPrevio(this.conversacion.cargar()) : null
  }

  /** La conversación anterior, para el primer mensaje tras abrir Orbe. No se consume hasta confirmar el envío. */
  tomarHistorialPrevio(): string | null {
    return this.historialPendiente
  }

  confirmarHistorialUsado(): void {
    this.historialPendiente = null
  }

  /** Un intercambio terminó: se guarda para poder seguir mañana. */
  turnoCompletado(usuario: string, asistente: string): void {
    if (!this.activa() || !usuario.trim() || !asistente.trim()) return
    try {
      this.conversacion.anexar(usuario, asistente, this.ahora())
    } catch (error) {
      console.error('[orbe] No se pudo guardar la conversación:', error)
    }
    try {
      this.opciones.alTurno?.(usuario)
    } catch (error) {
      console.error('[orbe] No se pudo anotar el uso de los recuerdos:', error)
    }
  }

  /** «Chat del 12 nov: «tema»»: de qué conversación salió un recuerdo pedido con «Recuerda que…». */
  private fuenteChat(): string {
    const dia = this.ahora().toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
    const mensajes = this.conversacion.cargar()
    return mensajes.length > 0 ? `Chat del ${dia}: «${tituloDe(mensajes)}»` : `Chat del ${dia}`
  }

  /** El historial del chat. */
  historial(): ConversacionArchivada[] {
    return this.conversacion.listar()
  }

  /** Reabre una conversación del historial; el modelo recibe su contexto con el próximo mensaje. */
  abrirHistorial(id: string): MensajeGuardado[] | null {
    const mensajes = this.conversacion.abrir(id, this.ahora())
    if (mensajes) this.historialPendiente = construirHistorialPrevio(mensajes)
    return mensajes
  }

  /** «Nueva conversación»: la actual pasa al historial y se empieza de cero. */
  nuevaConversacion(): void {
    try {
      this.conversacion.archivar(this.ahora())
    } catch (error) {
      console.error('[orbe] No se pudo archivar la conversación:', error)
    }
    this.conversacion.vaciar()
    this.historialPendiente = null
  }
}

/** Lo que viaja de un recuerdo; si lleva meses sin usarse, pierde peso y solo va su resumen. */
function paraPrompt(r: Recuerdo, caducado = false): Parameters<typeof construirBloqueMemoria>[0][number] {
  return {
    id: r.id,
    tipo: r.tipo,
    descripcion: r.descripcion,
    cuerpo: r.cuerpo,
    usar: r.usar,
    completo: r.completo && !caducado,
    modificado: r.modificado
  }
}
