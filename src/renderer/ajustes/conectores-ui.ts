import type { ConectorVista, ResultadoCofre, SecretoVista, VistaConectores } from '../../shared/cofre'
import { SO } from '../sistema'

/**
 * Ajustes → Conectores (borrador v2, D15–D17), fuera de `vista-ajustes.ts`. Cada fila es `[data-conector="<id>"]`
 * con sus secretos (`.cofre-fila[data-clave]`) y el botón «Cómo configurarlo». Arriba, el interruptor
 * `#modo-desarrollador`, que enseña u oculta Instagram/Meta y Supabase sin borrar ni desconectar nada.
 *
 * La interfaz nunca recibe un valor: el proceso principal le manda si hay algo y, como mucho, `••••1234`. El campo
 * es de contraseña, se vacía al pulsar Guardar y nunca se rellena con lo guardado.
 */

function el<K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase?: string, texto?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(etiqueta)
  if (clase) e.className = clase
  if (texto !== undefined) e.textContent = texto
  return e
}

function boton(texto: string, clase: string, alPulsar: () => void): HTMLButtonElement {
  const b = el('button', clase, texto)
  b.type = 'button'
  b.addEventListener('click', alPulsar)
  return b
}

const VISTA_VACIA = (error: string): VistaConectores => ({
  disponible: false,
  error,
  desarrollador: false,
  conectores: [],
  vision: { id: 'vision.clave', guardado: false, mascara: null, nombre: 'Clave de visión', ayuda: '', manual: true }
})

export class SeccionConectores {
  private vista: VistaConectores | null = null
  private mensaje: { texto: string; error: boolean } | null = null
  /** La clave cuyo «Borrar» ya se pulsó una vez (el segundo clic borra). */
  private borrarPendiente: string | null = null
  private ocupado = false
  private conectandoGmail = false
  /** El conector cuya guía está desplegada, con el aviso de si se abrió el navegador. */
  private guia: { id: string; pasos: string[]; url: string; abierta: boolean } | null = null

  /** `repintar`: la vista de Ajustes vuelve a pintarse entera (conserva el desplazamiento). */
  constructor(private readonly repintar: () => void) {}

  async cargar(): Promise<void> {
    this.mensaje = null
    this.borrarPendiente = null
    this.guia = null
    await this.refrescar()
  }

  private async refrescar(): Promise<void> {
    try {
      this.vista = await window.orbe.conectoresVista()
    } catch {
      this.vista = VISTA_VACIA('No he podido consultar el cofre.')
    }
  }

  /** La línea de la lista de grupos de Configuración. */
  resumen(): string {
    const v = this.vista
    if (!v?.disponible) return 'Cofre no disponible'
    const listos = v.conectores.filter((c) => c.configurado).length
    const base = listos === 0 ? 'Cofre cifrado · nada configurado' : `Cofre cifrado · ${listos} de ${v.conectores.length} configurados`
    return v.desarrollador ? `${base} · modo desarrollador` : base
  }

  /**
   * El contenido de la sección Conectores. `otros`: bloques de otras partes que van siempre visibles, tras el
   * interruptor y antes de las filas del cofre (p. ej. `crearSeccionChrome()`, `[data-conector="chrome"]`, que no
   * depende del cofre ni del modo desarrollador).
   */
  elementos(otros: readonly HTMLElement[] = []): HTMLElement[] {
    const v = this.vista
    const hijos: HTMLElement[] = [this.interruptor(v?.desarrollador === true), ...otros]
    if (!v?.disponible) {
      hijos.push(el('p', 'memoria-error', v?.error ?? 'El cofre no está disponible.'))
      return hijos
    }
    for (const c of v.conectores) hijos.push(this.filaConector(c))
    if (this.mensaje) hijos.push(el('p', this.mensaje.error ? 'memoria-error' : 'memoria-nota', this.mensaje.texto))
    hijos.push(
      el(
        'p',
        'memoria-nota',
        (SO.nombre === 'macOS' ? 'Se cifran con el Llavero de macOS, ligado a tu usuario, en cofre.bin.' : 'Se cifran con el cifrado de Windows (DPAPI), ligado a tu usuario, en cofre.bin.') +
          ' Orbe nunca los enseña (como mucho sus 4 últimos caracteres), ni aquí ni en el chat, ni los manda al modelo. Si los copiaste, el portapapeles se vacía al guardar.'
      )
    )
    return hijos
  }

  /** La clave de visión, que ya no es un conector: la pinta el apartado de Visión. */
  elementosVision(): HTMLElement[] {
    const v = this.vista
    if (!v?.disponible) return []
    const hijos: HTMLElement[] = [this.filaSecreto(v.vision)]
    if (this.mensaje && this.mensaje.texto.startsWith(v.vision.nombre)) hijos.push(el('p', this.mensaje.error ? 'memoria-error' : 'memoria-nota', this.mensaje.texto))
    return hijos
  }

  private interruptor(activo: boolean): HTMLElement {
    const caja = el('div', 'conector-desarrollador')
    const etiqueta = el('label', 'memoria-opcion')
    const marca = el('input')
    marca.type = 'checkbox'
    marca.id = 'modo-desarrollador'
    marca.checked = activo
    marca.disabled = this.ocupado
    marca.addEventListener('change', () => {
      void window.orbe
        .conectoresDesarrollador(marca.checked)
        .then((v) => (this.vista = v))
        .catch(() => (this.mensaje = { texto: 'No he podido guardar el modo desarrollador.', error: true }))
        .finally(() => this.repintar())
    })
    etiqueta.append(marca, el('span', undefined, 'Modo desarrollador'))
    caja.append(
      etiqueta,
      el('span', 'ajuste-ayuda', 'Enseña también Instagram/Meta y Supabase. Ocultarlos no borra nada del cofre ni los desconecta: sus herramientas siguen igual.')
    )
    return caja
  }

  private filaConector(c: ConectorVista): HTMLElement {
    const fila = el('div', 'conector-fila')
    fila.dataset['conector'] = c.id
    const cabeza = el('div', 'cofre-cabeza')
    cabeza.append(el('strong', 'conector-nombre', c.nombre), el('span', `conector-estado${c.configurado ? ' configurado' : ''}`, c.configurado ? 'Configurado' : 'Sin configurar'))
    fila.append(cabeza, el('span', 'ajuste-ayuda', c.descripcion))
    for (const s of c.secretos) fila.append(this.filaSecreto(s))
    const acciones = el('div', 'tarea-acciones')
    const abierta = this.guia?.id === c.id
    acciones.append(
      boton(abierta ? 'Ocultar los pasos' : 'Cómo configurarlo', 'boton-memoria conector-guia', () => {
        if (abierta) {
          this.guia = null
          this.repintar()
          return
        }
        void window.orbe
          .conectorGuia(c.id)
          .then((r) => {
            this.guia = r.ok ? { id: c.id, pasos: r.pasos, url: r.url, abierta: r.abierta } : null
            if (!r.ok) this.mensaje = { texto: r.error, error: true }
          })
          .catch(() => {
            // Sin respuesta del proceso principal, al menos se ven los pasos del catálogo.
            this.guia = { id: c.id, pasos: c.guia.pasos, url: c.guia.url, abierta: false }
          })
          .finally(() => this.repintar())
      })
    )
    fila.append(acciones)
    if (abierta && this.guia) {
      fila.append(
        el('p', 'memoria-nota', this.guia.abierta ? `He abierto ${this.guia.url} en tu navegador. Pasos:` : `Abre ${this.guia.url} en tu navegador. Pasos:`)
      )
      const lista = el('ol', 'conector-pasos')
      for (const p of this.guia.pasos) lista.append(el('li', undefined, p))
      fila.append(lista)
    }
    return fila
  }

  private filaSecreto(s: SecretoVista): HTMLElement {
    const fila = el('div', 'cofre-fila')
    fila.dataset['clave'] = s.id
    const cabeza = el('div', 'cofre-cabeza')
    cabeza.append(
      el('span', 'ajuste-etiqueta', s.nombre),
      el('span', `cofre-estado${s.guardado ? ' guardado' : ''}`, s.guardado ? `Guardado${s.mascara ? ` · ${s.mascara}` : ''}` : 'Sin guardar')
    )
    fila.append(cabeza)
    const caja = el('div', 'ajuste-clave')
    if (s.manual) {
      const entrada = el('input', 'memoria-campo')
      entrada.type = 'password'
      entrada.autocomplete = 'off'
      entrada.spellcheck = false
      entrada.setAttribute('aria-label', s.nombre)
      entrada.placeholder = s.guardado ? 'Pega uno nuevo para sustituirlo' : 'Pega aquí el valor'
      const guardar = el('button', 'boton-memoria primario', 'Guardar')
      guardar.type = 'button'
      guardar.disabled = this.ocupado
      const enviar = (): void => {
        const valor = entrada.value
        // El valor sale del campo una sola vez: se vacía antes de enviarlo.
        entrada.value = ''
        if (valor) void this.accion(() => window.orbe.cofreGuardar(s.id, valor), `${s.nombre}: guardado y cifrado.`)
      }
      guardar.addEventListener('click', enviar)
      entrada.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') enviar()
      })
      caja.append(entrada, guardar)
    } else if (s.id === 'gmail.refresh') {
      // Gmail no se pega: se da el permiso en el navegador y Orbe lo guarda solo.
      const conectar = el('button', 'boton-memoria primario', this.conectandoGmail ? 'Cancelar' : s.guardado ? 'Volver a conectar' : 'Conectar')
      conectar.type = 'button'
      conectar.disabled = this.ocupado && !this.conectandoGmail
      conectar.addEventListener('click', () => {
        // Si Google da un error en el navegador, nunca vuelve: se puede dejar de esperar.
        if (this.conectandoGmail) return window.orbe.gmailCancelar()
        this.conectandoGmail = true
        void this.accion(
          () => window.orbe.gmailConectar(),
          'Gmail conectado: Orbe puede leer tu correo y crear borradores (no enviar).',
          'Termina en tu navegador: elige tu cuenta de Google y marca los dos permisos.'
        ).finally(() => {
          this.conectandoGmail = false
          this.repintar()
        })
      })
      caja.append(conectar)
    }
    if (s.guardado) {
      const pendiente = this.borrarPendiente === s.id
      const borrar = el('button', 'boton-memoria peligro', pendiente ? '¿Seguro? Pulsa otra vez' : s.manual ? 'Borrar' : 'Revocar')
      borrar.type = 'button'
      borrar.disabled = this.ocupado
      borrar.addEventListener('click', () => {
        if (!pendiente) {
          this.borrarPendiente = s.id
          this.repintar()
          return
        }
        this.borrarPendiente = null
        void this.accion(() => window.orbe.cofreBorrar(s.id), `${s.nombre}: borrado del cofre.`)
      })
      caja.append(borrar)
    }
    if (caja.childElementCount > 0) fila.append(caja)
    if (s.ayuda) fila.append(el('span', 'ajuste-ayuda', s.ayuda))
    return fila
  }

  private async accion(hacer: () => Promise<ResultadoCofre>, exito: string, mientras?: string): Promise<void> {
    if (this.ocupado) return
    this.ocupado = true
    this.mensaje = mientras ? { texto: mientras, error: false } : null
    this.repintar()
    try {
      const r = await hacer()
      this.mensaje = r.ok ? { texto: exito, error: false } : { texto: r.error, error: true }
    } catch {
      this.mensaje = { texto: 'No se pudo hablar con el cofre.', error: true }
    }
    // Las máscaras se calculan en el proceso principal: se pide la vista otra vez.
    await this.refrescar()
    this.ocupado = false
    this.repintar()
  }
}
