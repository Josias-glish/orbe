import { contextBridge, ipcRenderer } from 'electron'
import {
  CANALES,
  CANALES_CHROME, // v2:chrome
  type ApiOrbe,
  type BocadilloCompanero,
  type EstadoActualizacion,
  type EstadoVentana,
  type EventoChat,
  type ConfigVista,
  type EventoActividad,
  type EventoEntorno,
  type EventoPantalla,
  type OrdenApp,
  type PeticionConfig,
  type ResultadoConfig,
  type VistaSegundoPlano // v2:memoria
} from '../shared/tipos'
import { CANALES_SEGUNDO_PLANO } from '../shared/segundo-plano' // v2:memoria
import { CANAL_MODO_TURNO, type AvisoModo } from '../shared/modos' // v2:interfaz

/** Suscripción a un canal que devuelve la función para cancelarla. */
function suscribir<T>(canal: string, cb: (valor: T) => void): () => void {
  const escucha = (_: unknown, valor: T): void => cb(valor)
  ipcRenderer.on(canal, escucha)
  return () => ipcRenderer.removeListener(canal, escucha)
}

const api: ApiOrbe = {
  plataforma: process.platform,
  alternar: () => ipcRenderer.send(CANALES.alternar),
  ratonInteractivo: (dentro) => ipcRenderer.send(CANALES.ratonInteractivo, dentro === true),
  arrastreInicio: (x, y) => ipcRenderer.send(CANALES.arrastreInicio, x, y),
  arrastreMover: (x, y) => ipcRenderer.send(CANALES.arrastreMover, x, y),
  arrastreFin: () => ipcRenderer.send(CANALES.arrastreFin),
  redimensionarInicio: (x, y, modo) => ipcRenderer.send(CANALES.redimensionarInicio, x, y, modo),
  redimensionarMover: (x, y) => ipcRenderer.send(CANALES.redimensionarMover, x, y),
  redimensionarFin: () => ipcRenderer.send(CANALES.redimensionarFin),
  alCambiarExpandido: (cb) => suscribir<EstadoVentana>(CANALES.expandidoCambio, cb),
  alCambiarVisibilidad: (cb) => suscribir<boolean>(CANALES.visibilidad, cb),
  abrirEnlace: (url) => ipcRenderer.send(CANALES.abrirEnlace, url),

  chatInfo: () => ipcRenderer.invoke(CANALES.chatInfo),
  chatEnviar: (peticion) => ipcRenderer.invoke(CANALES.chatEnviar, peticion),
  chatCancelar: (id) => ipcRenderer.send(CANALES.chatCancelar, id),
  chatConfirmar: (id, confirmacionId, permitir) => ipcRenderer.send(CANALES.chatConfirmar, id, confirmacionId, permitir),
  chatNueva: () => ipcRenderer.invoke(CANALES.chatNueva),
  potenciaInfo: () => ipcRenderer.invoke(CANALES.potenciaInfo),
  potenciaFijar: (nivel) => ipcRenderer.invoke(CANALES.potenciaFijar, nivel),
  autoInfo: () => ipcRenderer.invoke(CANALES.autoInfo),
  autoFijar: (activo) => ipcRenderer.invoke(CANALES.autoFijar, activo),
  privadoInfo: () => ipcRenderer.invoke(CANALES.privadoInfo),
  privadoFijar: (activo) => ipcRenderer.invoke(CANALES.privadoFijar, activo),
  actualizacionEstado: () => ipcRenderer.invoke(CANALES.actualizacionEstado),
  alActualizacion: (cb) => suscribir<EstadoActualizacion>(CANALES.actualizacionEvento, cb),
  actualizacionInstalar: () => ipcRenderer.send(CANALES.actualizacionInstalar),
  chatPrecalentar: () => ipcRenderer.send(CANALES.chatPrecalentar),
  alEventoChat: (cb) => suscribir<EventoChat>(CANALES.chatEvento, cb),

  pantallaLeer: () => ipcRenderer.invoke(CANALES.pantallaLeer),
  pantallaQuitar: (clave) => ipcRenderer.invoke(CANALES.pantallaQuitar, clave),
  pantallaDescartar: () => ipcRenderer.send(CANALES.pantallaDescartar),
  pantallaCapturar: () => ipcRenderer.invoke(CANALES.pantallaCapturar),
  pantallaTextoImagen: (origen) => ipcRenderer.invoke(CANALES.pantallaTextoImagen, origen),
  pantallaFormula: (origen) => ipcRenderer.invoke(CANALES.pantallaFormula, origen),
  alEventoPantalla: (cb) => suscribir<EventoPantalla>(CANALES.pantallaEvento, cb),
  alOrdenApp: (cb) => suscribir<OrdenApp>(CANALES.appOrden, cb),
  salirDeOrbe: () => ipcRenderer.invoke(CANALES.appSalir),
  configLeer: (): Promise<ConfigVista> => ipcRenderer.invoke(CANALES.configLeer),
  configGuardar: (peticion: PeticionConfig): Promise<ResultadoConfig> => ipcRenderer.invoke(CANALES.configGuardar, peticion),
  configElegirRive: () => ipcRenderer.invoke(CANALES.configElegirRive),
  personajeRecursos: () => ipcRenderer.invoke(CANALES.personajeRecursos),
  alCursor: (cb) => suscribir<{ x: number; y: number }>(CANALES.personajeCursor, cb),
  alEntorno: (cb) => suscribir<EventoEntorno>(CANALES.personajeEntorno, cb),
  alActividad: (cb) => suscribir<EventoActividad>(CANALES.actividadEvento, cb),
  actividadHistorial: () => ipcRenderer.invoke(CANALES.actividadHistorial),
  tareasEstado: () => ipcRenderer.invoke(CANALES.tareasEstado),
  tareasGuardar: (tarea) => ipcRenderer.invoke(CANALES.tareasGuardar, tarea),
  tareasBorrar: (id) => ipcRenderer.invoke(CANALES.tareasBorrar, id),
  tareasEjecutar: (id) => ipcRenderer.invoke(CANALES.tareasEjecutar, id),
  tareasCancelar: (id) => ipcRenderer.invoke(CANALES.tareasCancelar, id),
  tareasResponder: (id, confirmacionId, permitir) => ipcRenderer.invoke(CANALES.tareasResponder, id, confirmacionId, permitir),
  alTareas: (cb) => suscribir<null>(CANALES.tareasCambio, () => cb()),
  usoResumen: () => ipcRenderer.invoke(CANALES.usoResumen),
  usoBorrar: () => ipcRenderer.invoke(CANALES.usoBorrar),
  alUso: (cb) => suscribir<null>(CANALES.usoCambio, () => cb()),

  vozInfo: () => ipcRenderer.invoke(CANALES.vozInfo),
  vozTranscribir: (audio, mime) => ipcRenderer.invoke(CANALES.vozTranscribir, audio, mime),
  vozSintetizar: (texto) => ipcRenderer.invoke(CANALES.vozSintetizar, texto),

  fondoEstado: () => ipcRenderer.invoke(CANALES.fondoEstado),
  fondoSiguiente: () => ipcRenderer.invoke(CANALES.fondoSiguiente),
  fondoAjustar: (cambios) => ipcRenderer.invoke(CANALES.fondoAjustar, cambios),
  fondoElegir: () => ipcRenderer.invoke(CANALES.fondoElegir),

  memoriaInicio: () => ipcRenderer.invoke(CANALES.memoriaInicio),
  historialListar: () => ipcRenderer.invoke(CANALES.historialListar),
  historialAbrir: (id) => ipcRenderer.invoke(CANALES.historialAbrir, id),
  historialBuscar: (texto) => ipcRenderer.invoke(CANALES.historialBuscar, texto),
  pdfVista: (ruta) => ipcRenderer.invoke(CANALES.pdfVista, ruta),
  pdfAbrir: (ruta, modo) => ipcRenderer.invoke(CANALES.pdfAbrir, ruta, modo),
  visionEstado: () => ipcRenderer.invoke(CANALES.visionEstado),
  visionConsentir: () => ipcRenderer.invoke(CANALES.visionConsentir),
  visionConsentirCompanero: () => ipcRenderer.invoke(CANALES.visionConsentirCompanero),
  visionProbar: () => ipcRenderer.invoke(CANALES.visionProbar),
  alCompanero: (cb) => suscribir<BocadilloCompanero>(CANALES.companeroComentario, cb),
  companeroResponder: (id, accion) => ipcRenderer.send(CANALES.companeroResponder, id, accion),
  memoriaEstado: () => ipcRenderer.invoke(CANALES.memoriaEstado),
  memoriaGuardar: (texto, forzar) => ipcRenderer.invoke(CANALES.memoriaGuardar, texto, forzar),
  memoriaActualizar: (id, cambios, forzar) => ipcRenderer.invoke(CANALES.memoriaActualizar, id, cambios, forzar),
  memoriaBorrar: (id) => ipcRenderer.invoke(CANALES.memoriaBorrar, id),
  memoriaImportar: () => ipcRenderer.invoke(CANALES.memoriaImportar),
  memoriaActivar: (activa) => ipcRenderer.invoke(CANALES.memoriaActivar, activa),
  memoriaPropuesta: (id, aceptar) => ipcRenderer.invoke(CANALES.memoriaPropuesta, id, aceptar),
  memoriaCarpeta: () => ipcRenderer.send(CANALES.memoriaCarpeta),
  memoriaVaciar: () => ipcRenderer.invoke(CANALES.memoriaVaciar),

  cofreEstado: () => ipcRenderer.invoke(CANALES.cofreEstado),
  cofreGuardar: (clave, valor) => ipcRenderer.invoke(CANALES.cofreGuardar, clave, valor),
  cofreBorrar: (clave) => ipcRenderer.invoke(CANALES.cofreBorrar, clave),
  gmailConectar: () => ipcRenderer.invoke(CANALES.gmailConectar),
  gmailCancelar: () => ipcRenderer.send(CANALES.gmailCancelar),
  // v2:conectores
  conectoresVista: () => ipcRenderer.invoke(CANALES.conectoresVista),
  conectoresDesarrollador: (activo) => ipcRenderer.invoke(CANALES.conectoresDesarrollador, activo),
  conectorGuia: (id) => ipcRenderer.invoke(CANALES.conectoresGuia, id),

  metricasLeer: (cuenta, actualizar) => ipcRenderer.invoke(CANALES.metricasLeer, cuenta, actualizar),

  // v2:memoria
  memoriaRecuperar: () => ipcRenderer.invoke(CANALES.memoriaRecuperar),
  segundoPlanoEstado: () => ipcRenderer.invoke(CANALES_SEGUNDO_PLANO.estado),
  segundoPlanoIniciar: (encargo, titulo) => ipcRenderer.invoke(CANALES_SEGUNDO_PLANO.iniciar, encargo, titulo),
  segundoPlanoDetener: () => ipcRenderer.invoke(CANALES_SEGUNDO_PLANO.detener),
  segundoPlanoVentana: (mostrar) => ipcRenderer.invoke(CANALES_SEGUNDO_PLANO.ventana, mostrar === true),
  segundoPlanoResponder: (confirmacionId, permitir) => ipcRenderer.invoke(CANALES.segundoPlanoResponder, confirmacionId, permitir),
  alSegundoPlano: (cb) => suscribir<VistaSegundoPlano>(CANALES_SEGUNDO_PLANO.evento, cb),
  // v2:chrome
  chromeEstado: () => ipcRenderer.invoke(CANALES_CHROME.estado),
  chromeEmparejar: () => ipcRenderer.invoke(CANALES_CHROME.emparejar),
  chromeOlvidar: () => ipcRenderer.invoke(CANALES_CHROME.olvidar),
  chromeCarpeta: () => ipcRenderer.send(CANALES_CHROME.carpeta),
  alPreguntaChrome: (cb) => suscribir<string>(CANALES_CHROME.pregunta, cb),
  // fin v2:chrome
  // v2:interfaz
  disenoEstado: () => ipcRenderer.invoke(CANALES.disenoEstado),
  disenoCargar: () => ipcRenderer.invoke(CANALES.disenoCargar),
  disenoQuitar: () => ipcRenderer.invoke(CANALES.disenoQuitar),
  disenoElegir: (id) => ipcRenderer.invoke(CANALES.disenoElegir, id),
  alModo: (cb) => suscribir<AvisoModo>(CANAL_MODO_TURNO, cb)
}

contextBridge.exposeInMainWorld('orbe', api)
