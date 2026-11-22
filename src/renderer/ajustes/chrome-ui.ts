import type { CodigoChromeVista, EstadoChromeVista } from '../../shared/tipos'

/** El último código pedido: sobrevive a que Ajustes se repinte entero. */
let codigo: CodigoChromeVista | null = null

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

/**
 * Ajustes → Conectores → Chrome (v2:chrome): si la extensión está conectada, «Emparejar» con un código de 6 cifras y
 * los pasos para cargarla sin empaquetar. Devuelve un bloque que se repinta solo (mira el estado cada 3 s mientras
 * está en la página), así `vista-ajustes.ts` solo tiene que colocarlo.
 */
export function crearSeccionChrome(): HTMLElement {
  const raiz = el('div', 'ajustes-chrome')
  raiz.dataset['conector'] = 'chrome'
  let estado: EstadoChromeVista | null = null

  const pintar = (): void => {
    const hijos: HTMLElement[] = [el('h4', 'ajuste-titulo', 'Chrome')]
    if (!estado) {
      hijos.push(el('p', 'memoria-nota', 'Comprobando…'))
      raiz.replaceChildren(...hijos)
      return
    }
    const e = estado
    const linea = !e.activo
      ? `Orbe no escucha en el puerto ${e.puerto}: está ocupado o es la prueba de humo.`
      : e.conectada
        ? 'Extensión conectada: Orbe puede leer y actuar en Chrome (nunca en Meta, cuentas de Google, bancos ni campos de contraseña o pago).'
        : e.emparejada
          ? 'Extensión emparejada, pero no conectada: abre Chrome y se conecta sola en menos de un minuto.'
          : 'Extensión sin emparejar.'
    hijos.push(el('p', e.activo ? 'memoria-nota' : 'memoria-error', linea))

    if (codigo && codigo.caduca > Date.now() && !e.conectada) {
      const p = el('p', 'memoria-nota')
      const fuerte = el('strong', 'chrome-codigo', codigo.codigo)
      fuerte.style.fontSize = '1.4em'
      fuerte.style.letterSpacing = '0.2em'
      p.append('Escribe este código en la ventanita de la extensión (su icono en la barra de Chrome): ', fuerte, ` · vale hasta las ${new Date(codigo.caduca).toLocaleTimeString()}, una sola vez.`)
      hijos.push(p)
    }

    const acciones = el('div', 'tarea-acciones')
    const emparejar = boton(e.emparejada ? 'Emparejar de nuevo' : 'Emparejar', 'boton-memoria primario', () => {
      void window.orbe.chromeEmparejar().then((c) => {
        codigo = c
        pintar()
      })
    })
    emparejar.id = 'chrome-emparejar'
    emparejar.disabled = !e.activo
    acciones.append(emparejar, boton('Abrir la carpeta de la extensión', 'boton-memoria', () => window.orbe.chromeCarpeta()))
    if (e.emparejada) {
      acciones.append(
        boton('Olvidar', 'boton-memoria peligro', () => {
          void window.orbe.chromeOlvidar().then((n) => {
            estado = n
            codigo = null
            pintar()
          })
        })
      )
    }
    hijos.push(acciones)

    const pasos = el('ol', 'memoria-nota')
    for (const paso of [
      'En Chrome, abre chrome://extensions.',
      'Activa «Modo de desarrollador» (arriba a la derecha).',
      `Pulsa «Cargar descomprimida» y elige la carpeta: ${e.carpeta}`,
      `Comprueba que el ID de la extensión es ${e.idExtension}.`,
      'Pulsa «Emparejar» aquí y escribe el código en la ventanita de la extensión.'
    ]) {
      pasos.append(el('li', undefined, paso))
    }
    hijos.push(pasos)
    raiz.replaceChildren(...hijos)
  }

  const refrescar = (): void => {
    void window.orbe.chromeEstado().then((n) => {
      estado = n
      pintar()
    })
  }
  pintar()
  refrescar()
  // Mira el estado mientras el bloque siga en la página; al repintarse Ajustes, el viejo se desengancha solo.
  const reloj = window.setInterval(() => {
    if (!raiz.isConnected) return window.clearInterval(reloj)
    refrescar()
  }, 3000)
  return raiz
}
