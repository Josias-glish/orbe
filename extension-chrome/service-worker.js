// Service worker de «Orbe para Chrome» (Manifest V3). Habla solo con Orbe en 127.0.0.1:47822.
//
// Transporte: un WebSocket con Orbe. Desde Chrome 116 un WebSocket activo alarga la vida del service worker mientras
// se intercambien mensajes dentro de la ventana de 30 s; por eso hay un latido cada 20 s (como en el ejemplo oficial:
// https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets). Si Orbe está cerrado no hay conexión
// y Chrome duerme el service worker; una alarma cada 30 s (mínimo desde Chrome 120) lo despierta para reintentar.
//
// Permisos (manifest.json): tabs (dirección y título de las pestañas, para listar y para comprobar sitios bloqueados),
// scripting (leer y actuar en la página solo cuando Orbe lo pide, sin script de contenido fijo), contextMenus
// («Preguntar a Orbe sobre esto»), storage (el token del emparejamiento), alarms (reconectar). Hosts: 127.0.0.1 (Orbe)
// y http/https (Orbe actúa sin pedir permiso en las webs que le pidas, decisión del usuario). La CSP limita las
// conexiones a 127.0.0.1:47822. Lo bloqueado (Meta, cuentas de Google, bancos, contraseñas, pagos) se rechaza aquí y en Orbe.

import { esPaginaWeb, sitioBloqueado, sitioDe } from './bloqueados.js'
import { actuarEnPagina, leerPagina } from './paginas.js'

const PUERTO = 47822
const BASE = `http://127.0.0.1:${PUERTO}`
const LATIDO_MS = 20_000
const ALARMA = 'orbe-reconectar'
const MENU = 'orbe-preguntar'
const MAX_TEXTO = 60_000
const MAX_ENLACES = 80
const ESPERA_CARGA_MS = 15_000

let ws = null
let autenticada = false
let latido = null

async function leerToken() {
  const { token } = await chrome.storage.local.get('token')
  return typeof token === 'string' && token.length >= 32 ? token : null
}

function marcar(texto, color) {
  chrome.action.setBadgeText({ text: texto }).catch(() => {})
  if (color) chrome.action.setBadgeBackgroundColor({ color }).catch(() => {})
}

async function conectar() {
  if (ws) return
  const token = await leerToken()
  if (!token || ws) return
  const s = new WebSocket(`ws://127.0.0.1:${PUERTO}/conexion`)
  ws = s
  autenticada = false
  s.onopen = () => {
    s.send(JSON.stringify({ tipo: 'hola', token, version: chrome.runtime.getManifest().version }))
    latido = setInterval(() => {
      if (s.readyState === WebSocket.OPEN) s.send('{"tipo":"latido"}')
    }, LATIDO_MS)
  }
  s.onmessage = (e) => void atender(s, e.data)
  s.onerror = () => {}
  s.onclose = (e) => {
    if (ws === s) {
      ws = null
      autenticada = false
    }
    clearInterval(latido)
    marcar('', null)
    // 4001: Orbe ya no reconoce el token (otro emparejamiento o «Olvidar»): hay que emparejar de nuevo.
    if (e.code === 4001) void chrome.storage.local.remove('token')
  }
}

async function atender(s, datos) {
  let m
  try {
    m = JSON.parse(String(datos))
  } catch {
    return
  }
  if (m.tipo === 'bienvenida') {
    autenticada = true
    marcar('', null)
    return
  }
  if (m.tipo !== 'orden' || !m.orden || typeof m.orden.id !== 'string') return
  const respuesta = await ejecutar(m.orden)
  if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ tipo: 'respuesta', respuesta }))
}

const bloqueada = (id, url) => ({ id, ok: false, error: `${sitioDe(url)} está bloqueado para Orbe: ni se lee ni se toca.`, datos: { bloqueado: true } })

async function pestanaDe(id) {
  if (typeof id === 'number') return chrome.tabs.get(id)
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  if (!t) throw new Error('No hay ninguna pestaña activa.')
  return t
}

async function inyectar(tabId, func, args) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args })
  return r ? r.result : undefined
}

function esperarCarga(tabId) {
  return new Promise((resolver) => {
    const fin = () => {
      clearTimeout(reloj)
      chrome.tabs.onUpdated.removeListener(escucha)
      resolver()
    }
    const escucha = (id, cambio) => {
      if (id === tabId && cambio.status === 'complete') fin()
    }
    const reloj = setTimeout(fin, ESPERA_CARGA_MS)
    chrome.tabs.onUpdated.addListener(escucha)
  })
}

async function ejecutar(orden) {
  const { id } = orden
  try {
    switch (orden.tipo) {
      case 'listar_pestanas': {
        const [pestanas, enfocada] = await Promise.all([chrome.tabs.query({}), chrome.windows.getLastFocused().catch(() => null)])
        const datos = pestanas.map((t) => {
          const base = { id: t.id, ventana: t.windowId, activa: t.active, enfocada: t.active && !!enfocada && t.windowId === enfocada.id }
          const url = t.url || t.pendingUrl || ''
          return url && sitioBloqueado(url) ? { ...base, bloqueada: true, sitio: sitioDe(url) } : { ...base, titulo: t.title || '', url }
        })
        return { id, ok: true, datos }
      }
      case 'abrir': {
        if (typeof orden.url !== 'string' || !esPaginaWeb(orden.url)) return { id, ok: false, error: 'Solo abro direcciones http o https.' }
        if (sitioBloqueado(orden.url)) return bloqueada(id, orden.url)
        const t = await chrome.tabs.create({ url: orden.url, active: true })
        await esperarCarga(t.id)
        const final = await chrome.tabs.get(t.id)
        const url = final.url || final.pendingUrl || orden.url
        if (sitioBloqueado(url)) return { id, ok: true, datos: { id: t.id, bloqueada: true, sitio: sitioDe(url) } }
        return { id, ok: true, datos: { id: t.id, url, titulo: final.title || '' } }
      }
      case 'leer_pestana':
      case 'activar':
      case 'cerrar':
      case 'clic':
      case 'escribir': {
        const t = await pestanaDe(orden.pestana)
        const url = t.url || t.pendingUrl || ''
        if (sitioBloqueado(url)) return bloqueada(id, url)
        if (orden.tipo === 'activar') {
          await chrome.tabs.update(t.id, { active: true })
          await chrome.windows.update(t.windowId, { focused: true })
          return { id, ok: true, datos: { id: t.id, url } }
        }
        if (orden.tipo === 'cerrar') {
          await chrome.tabs.remove(t.id)
          return { id, ok: true, datos: { id: t.id } }
        }
        if (!esPaginaWeb(url)) return { id, ok: false, error: 'Esa pestaña no es una página web (chrome://, archivos…): no la leo ni la toco.' }
        if (orden.tipo === 'leer_pestana') {
          const datos = await inyectar(t.id, leerPagina, [MAX_TEXTO, MAX_ENLACES])
          // La página pudo cambiar de sitio mientras tanto.
          if (!datos || sitioBloqueado(datos.url)) return bloqueada(id, datos ? datos.url : url)
          return { id, ok: true, datos: { id: t.id, ...datos } }
        }
        if (typeof orden.selector !== 'string' || orden.selector.length > 500) return { id, ok: false, error: 'Falta el selector.' }
        const texto = orden.tipo === 'escribir' ? String(orden.texto ?? '').slice(0, 5000) : ''
        const r = await inyectar(t.id, actuarEnPagina, [orden.tipo, orden.selector, texto])
        if (!r) return { id, ok: false, error: 'La página no respondió.' }
        if (r.bloqueado) return { id, ok: false, error: r.error, datos: { bloqueado: true } }
        if (!r.ok) return { id, ok: false, error: r.error }
        const despues = await chrome.tabs.get(t.id).catch(() => t)
        return { id, ok: true, datos: { id: t.id, hecho: r.hecho, elemento: r.elemento, url: despues.url || url, titulo: despues.title || '' } }
      }
      default:
        return { id, ok: false, error: 'Orden desconocida.' }
    }
  } catch (e) {
    return { id, ok: false, error: String((e && e.message) || e).slice(0, 300) }
  }
}

// --- Emparejar (desde la ventanita) ------------------------------------------------------------

async function emparejar(codigo) {
  if (!/^\d{6}$/.test(String(codigo))) return { ok: false, error: 'El código son 6 cifras.' }
  let r
  try {
    r = await fetch(`${BASE}/emparejar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: String(codigo) }) })
  } catch {
    return { ok: false, error: 'No encuentro a Orbe. ¿Está abierto?' }
  }
  const cuerpo = await r.json().catch(() => ({}))
  if (!r.ok || typeof cuerpo.token !== 'string') return { ok: false, error: cuerpo.error || 'Orbe no aceptó el código.' }
  if (ws) ws.close()
  ws = null
  await chrome.storage.local.set({ token: cuerpo.token })
  await conectar()
  return { ok: true }
}

async function estado() {
  return { emparejada: (await leerToken()) !== null, conectada: autenticada && !!ws && ws.readyState === WebSocket.OPEN }
}

chrome.runtime.onMessage.addListener((m, remitente, responder) => {
  // Solo la ventanita de la propia extensión.
  if (remitente.id !== chrome.runtime.id || remitente.tab) return false
  const trabajo =
    m && m.tipo === 'emparejar'
      ? emparejar(m.codigo)
      : m && m.tipo === 'olvidar'
        ? chrome.storage.local.remove('token').then(() => {
            if (ws) ws.close()
            ws = null
            return { ok: true }
          })
        : estado()
  trabajo.then(responder, () => responder({ ok: false, error: 'Error interno.' }))
  return true
})

// --- «Preguntar a Orbe sobre esto» ------------------------------------------------------------

function crearMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU, title: 'Preguntar a Orbe sobre esto', contexts: ['selection', 'page', 'link'] })
  })
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU || !tab) return
  void preguntar(info, tab)
})

async function preguntar(info, tab) {
  const url = tab.url || ''
  if (!esPaginaWeb(url) || sitioBloqueado(url)) {
    marcar('✕', '#b3261e')
    setTimeout(() => marcar('', null), 4000)
    return
  }
  const token = await leerToken()
  if (!token) {
    marcar('?', '#8a6d00')
    return
  }
  let pagina = null
  try {
    pagina = await inyectar(tab.id, leerPagina, [MAX_TEXTO, 0])
  } catch {
    // sin permiso de lectura en esa página: se manda solo lo seleccionado
  }
  if (pagina && sitioBloqueado(pagina.url)) return
  const cuerpo = {
    url,
    titulo: tab.title || '',
    seleccion: info.selectionText || (pagina && pagina.seleccion) || undefined,
    texto: pagina ? pagina.texto : undefined
  }
  try {
    const r = await fetch(`${BASE}/pregunta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(cuerpo)
    })
    marcar(r.ok ? '✓' : '!', r.ok ? '#1e7d32' : '#b3261e')
  } catch {
    marcar('!', '#b3261e')
  }
  setTimeout(() => marcar('', null), 3000)
}

// --- Arranque ----------------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => crearMenu())
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARMA) void conectar()
})
chrome.storage.onChanged.addListener((cambios, zona) => {
  if (zona === 'local' && cambios.token && !cambios.token.newValue && ws) ws.close()
})

void chrome.alarms.get(ALARMA).then((a) => {
  if (!a) return chrome.alarms.create(ALARMA, { periodInMinutes: 0.5 })
})
void conectar()
