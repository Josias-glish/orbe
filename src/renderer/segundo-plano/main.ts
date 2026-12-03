import './estilos.css'
import type { EstadoSegundoPlano } from '../../shared/segundo-plano'
import type { VistaSegundoPlano } from '../../shared/tipos'

const ETIQUETAS: Record<EstadoSegundoPlano, string> = {
  trabajando: 'Trabajando',
  esperando_permiso: 'Espera tu permiso',
  terminada: 'Terminada',
  fallida: 'No se pudo terminar',
  detenida: 'Detenida'
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T

let actual: VistaSegundoPlano | null = null
let reloj = 0

/** «3 min 20 s»: lo que lleva (o lo que tardó). */
function duracion(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h} h ${m} min`
  return m > 0 ? `${m} min ${s % 60} s` : `${s} s`
}

function pintarTiempo(): void {
  const t = actual
  $('sp-tiempo').textContent = t ? `${t.fin ? 'Tardó' : 'Lleva'} ${duracion((t.fin ?? Date.now()) - t.inicio)}` : ''
}

function pintar(t: VistaSegundoPlano | null): void {
  actual = t
  const estado = $('sp-estado')
  if (!t) {
    estado.dataset['estado'] = 'ninguna'
    return
  }
  $('sp-titulo').textContent = t.titulo
  estado.textContent = ETIQUETAS[t.estado]
  estado.dataset['estado'] = t.estado
  $('sp-encargo').textContent = t.encargo
  $('sp-progreso').textContent = t.progreso ?? (t.estado === 'trabajando' ? 'Pensando…' : '—')
  $('sp-acciones').replaceChildren(
    ...t.acciones.map((a) => {
      const li = document.createElement('li')
      li.textContent = a
      return li
    })
  )
  const permiso = $('sp-permiso')
  permiso.hidden = !t.permiso
  if (t.permiso) {
    $('sp-permiso-titulo').textContent = t.permiso.titulo
    $('sp-permiso-detalle').textContent = t.permiso.detalle
    permiso.classList.toggle('peligrosa', t.permiso.peligrosa)
    $('sp-por-tarea').hidden = t.permiso.porTarea !== true
  }
  $('sp-resultado-bloque').hidden = !t.resultado
  // Texto plano: el resultado lo escribe el modelo y puede citar webs; nunca se interpreta como HTML.
  $('sp-resultado').textContent = t.resultado ?? ''
  $<HTMLButtonElement>('sp-detener').disabled = t.estado !== 'trabajando' && t.estado !== 'esperando_permiso'
  window.clearInterval(reloj)
  pintarTiempo()
  if (!t.fin) reloj = window.setInterval(pintarTiempo, 1000)
}

function responder(permitir: boolean | 'tarea'): void {
  const id = actual?.permiso?.confirmacionId
  if (id) void window.orbe.segundoPlanoResponder(id, permitir)
}

$('sp-detener').addEventListener('click', () => void window.orbe.segundoPlanoDetener())
$('sp-permitir').addEventListener('click', () => responder(true))
$('sp-por-tarea').addEventListener('click', () => responder('tarea'))
$('sp-negar').addEventListener('click', () => responder(false))
window.orbe.alSegundoPlano(pintar)
void window.orbe.segundoPlanoEstado().then(pintar)
