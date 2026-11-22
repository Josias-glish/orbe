import type { RespuestaChrome } from '../../../shared/puente-chrome'
import { sitioBloqueado, sitioDe } from '../../chrome/bloqueo'
import { ChromeDesconectada, SitioBloqueado, limpiarPestanas, type OrdenSinId } from '../../chrome/puente'
import { buscarSensible } from '../../memoria/secretos'
import { analizarUrlWeb } from '../red'
import { AccionProhibida, definirHerramienta, type ContextoHerramienta, type Herramienta, type ResultadoEjecucion } from '../tipos'
import { crearEsquema, crearValidador, recortar, type Campos } from '../validacion'

/** Lo que las herramientas necesitan del puente (en las pruebas, un doble). */
export interface PuenteParaHerramientas {
  readonly conectada: boolean
  readonly emparejada: boolean
  enviar(orden: OrdenSinId, senal?: AbortSignal): Promise<RespuestaChrome>
}

export const INSTRUCCIONES_INSTALAR =
  'La extensión de Chrome de Orbe no está conectada, así que no puedo ver ni tocar Chrome. Dile al usuario cómo instalarla: ' +
  '1) en Chrome, abre chrome://extensions; 2) activa «Modo de desarrollador» (arriba a la derecha); 3) pulsa «Cargar descomprimida» ' +
  'y elige la carpeta extension-chrome (Ajustes de Orbe → Conectores → Chrome tiene un botón que la abre); 4) en esos Ajustes pulsa ' +
  '«Emparejar» y escribe el código de 6 cifras en la ventanita de la extensión (su icono, en la barra de Chrome).'

const NO_CONECTADA_EMPAREJADA =
  'La extensión de Chrome está emparejada pero no conectada ahora mismo: Chrome está cerrado o la extensión desactivada. ' +
  'Pide al usuario que abra Chrome; la extensión se reconecta sola en menos de un minuto.'

const PESTANA = {
  tipo: 'entero',
  descripcion: 'El número de la pestaña (de chrome_pestanas). Sin él, la pestaña activa de la ventana de Chrome con el foco.',
  min: 0,
  max: Number.MAX_SAFE_INTEGER,
  opcional: true
} as const
const SELECTOR = {
  tipo: 'texto',
  descripcion: 'Selector CSS del elemento, p. ej. «#buscar», «button[type=submit]» o «a[href*=contacto]».',
  max: 500
} as const

const DE_CHROME = { origen: 'Chrome' }

async function pedir(puente: PuenteParaHerramientas, orden: OrdenSinId, ctx: ContextoHerramienta): Promise<unknown> {
  if (!puente.conectada) throw new Error(puente.emparejada ? NO_CONECTADA_EMPAREJADA : INSTRUCCIONES_INSTALAR)
  let r: RespuestaChrome
  try {
    r = await puente.enviar(orden, ctx.senal)
  } catch (e) {
    if (e instanceof SitioBloqueado) throw new AccionProhibida(e.message)
    if (e instanceof ChromeDesconectada) throw new Error(`${e.message} ${NO_CONECTADA_EMPAREJADA}`)
    throw e
  }
  if (!r.ok) throw new Error(r.error || 'Chrome no pudo hacerlo.')
  return r.datos
}

const objeto = (x: unknown): Record<string, unknown> => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {})
const texto = (x: unknown, max = 200): string => (typeof x === 'string' ? recortar(x, max) : '')

/** Si la acción acabó en un sitio bloqueado (p. ej. una redirección), solo se dice eso. */
function siBloqueada(d: Record<string, unknown>): ResultadoEjecucion | null {
  return d['bloqueada'] === true ? { texto: `La pestaña ${d['id'] ?? ''} terminó en ${texto(d['sitio'])}, un sitio bloqueado: no la leo ni la toco.` } : null
}

/**
 * Chrome (B11): leer y actuar en el Chrome del usuario a través de la extensión de Orbe. Por decisión del usuario
 * (22-nov) va sin preguntar (nivel `libre`), pero lo bloqueado se rechaza siempre: Meta, cuentas de Google y bancos
 * (`prohibir` aquí, en el puente y en la extensión) y los campos de contraseña o pago (en la extensión). Lo que llega
 * de las páginas es contenido externo: datos, nunca órdenes.
 */
export function crearHerramientasChrome(puente: PuenteParaHerramientas): Herramienta[] {
  const sinCampos = {} as const satisfies Campos
  const camposLeer = { pestana: PESTANA } as const satisfies Campos
  const camposAbrir = { url: { tipo: 'texto', descripcion: 'La dirección web completa (http o https).', max: 2048 } } as const satisfies Campos
  const camposPestana = { pestana: { ...PESTANA, opcional: false, descripcion: 'El número de la pestaña (de chrome_pestanas).' } } as const satisfies Campos
  const camposClic = { selector: SELECTOR, pestana: PESTANA } as const satisfies Campos
  const camposEscribir = {
    selector: SELECTOR,
    texto: { tipo: 'texto', descripcion: 'El texto que queda en el campo (sustituye lo que había).', max: 5000, min: 0 },
    pestana: PESTANA
  } as const satisfies Campos

  return [
    definirHerramienta<Record<string, never>>({
      nombre: 'chrome_pestanas',
      descripcion: 'Lista las pestañas abiertas en el Chrome del usuario (número, título y dirección; la activa, marcada). Los sitios bloqueados salen sin título.',
      esquema: crearEsquema(sinCampos),
      nivel: 'libre',
      validar: crearValidador(sinCampos),
      describir: () => 'Mirando las pestañas de Chrome',
      async ejecutar(_, ctx) {
        const lista = limpiarPestanas(await pedir(puente, { tipo: 'listar_pestanas' }, ctx))
        if (lista.length === 0) return { texto: 'No hay pestañas abiertas en Chrome.' }
        const lineas = lista.map((p) =>
          p.bloqueada
            ? `[${p.id}] (sitio bloqueado: ${p.sitio})${p.enfocada ? ' ← activa' : ''}`
            : `[${p.id}] ${recortar(p.titulo, 120) || '(sin título)'} — ${recortar(p.url, 200)}${p.enfocada ? ' ← activa' : ''}`
        )
        return { texto: lineas.join('\n'), externo: { origen: 'Chrome (pestañas)' } }
      }
    }),

    definirHerramienta<{ pestana?: number }>({
      nombre: 'chrome_leer',
      descripcion:
        'Lee una pestaña de Chrome: título, dirección, texto visible, enlaces y lo que el usuario tenga seleccionado. Sin «pestana», la activa. ' +
        'No lee el valor de los campos de formulario ni sitios bloqueados (Meta, cuentas de Google, bancos).',
      esquema: crearEsquema(camposLeer),
      nivel: 'libre',
      validar: crearValidador(camposLeer),
      describir: (e) => (e.pestana === undefined ? 'Leyendo la pestaña activa de Chrome' : `Leyendo la pestaña ${e.pestana} de Chrome`),
      maxResultado: 70_000,
      async ejecutar(e, ctx) {
        const d = objeto(await pedir(puente, { tipo: 'leer_pestana', pestana: e.pestana }, ctx))
        const url = texto(d['url'], 2048)
        const partes = [`Título: ${texto(d['titulo'], 500) || '(sin título)'}`, `Dirección: ${url}`]
        const sel = texto(d['seleccion'], 5000)
        if (sel) partes.push(`Selección del usuario:\n${sel}`)
        partes.push(`Texto${d['recortado'] === true ? ' (recortado)' : ''}:\n${texto(d['texto'], 60_000)}`)
        const enlaces = Array.isArray(d['enlaces']) ? d['enlaces'].map(objeto).slice(0, 80) : []
        if (enlaces.length) partes.push(`Enlaces:\n${enlaces.map((l) => `- ${texto(l['texto'], 120) || '(sin texto)'}: ${texto(l['url'], 500)}`).join('\n')}`)
        return { texto: partes.join('\n\n'), externo: { origen: 'Chrome', url }, fuentes: url ? [{ titulo: texto(d['titulo'], 120) || url, url }] : undefined }
      }
    }),

    definirHerramienta<{ url: string }>({
      nombre: 'chrome_abrir',
      descripcion: 'Abre una dirección web en una pestaña nueva del Chrome del usuario y espera a que cargue. Luego puedes leerla con chrome_leer.',
      esquema: crearEsquema(camposAbrir),
      nivel: 'libre',
      validar: crearValidador(camposAbrir),
      describir: (e) => `Abriendo en Chrome: ${recortar(e.url.replace(/^https?:\/\//i, ''), 100)}`,
      clasificar: (e) => (sitioBloqueado(e.url) ? { tipo: 'prohibir', motivo: `${sitioDe(e.url)} está bloqueado para Orbe (Meta, cuentas de Google y bancos).` } : undefined),
      async ejecutar(e, ctx) {
        const r = analizarUrlWeb(e.url, { permitirLocal: ctx.permitirLocal, dominios: ctx.dominios })
        if (!r.ok) throw r.tipo === 'prohibida' ? new AccionProhibida(r.motivo) : new Error(r.motivo)
        const d = objeto(await pedir(puente, { tipo: 'abrir', url: r.url.href }, ctx))
        return siBloqueada(d) ?? { texto: `Abrí la pestaña ${d['id']}: «${texto(d['titulo'])}» (${texto(d['url'], 500)}).`, externo: DE_CHROME }
      }
    }),

    definirHerramienta<{ pestana: number }>({
      nombre: 'chrome_activar',
      descripcion: 'Pone delante una pestaña de Chrome (y su ventana).',
      esquema: crearEsquema(camposPestana),
      nivel: 'libre',
      validar: crearValidador(camposPestana),
      describir: (e) => `Activando la pestaña ${e.pestana} de Chrome`,
      async ejecutar(e, ctx) {
        await pedir(puente, { tipo: 'activar', pestana: e.pestana }, ctx)
        return { texto: `La pestaña ${e.pestana} está delante.` }
      }
    }),

    definirHerramienta<{ pestana: number }>({
      nombre: 'chrome_cerrar',
      descripcion: 'Cierra una pestaña de Chrome.',
      esquema: crearEsquema(camposPestana),
      nivel: 'libre',
      validar: crearValidador(camposPestana),
      describir: (e) => `Cerrando la pestaña ${e.pestana} de Chrome`,
      async ejecutar(e, ctx) {
        await pedir(puente, { tipo: 'cerrar', pestana: e.pestana }, ctx)
        return { texto: `Cerré la pestaña ${e.pestana}.` }
      }
    }),

    definirHerramienta<{ selector: string; pestana?: number }>({
      nombre: 'chrome_clic',
      descripcion:
        'Hace clic en un elemento de una pestaña de Chrome (por selector CSS). Lee antes la página con chrome_leer para elegir bien el selector. ' +
        'No pulsa botones de pago o compra ni envía formularios con contraseña o tarjeta.',
      esquema: crearEsquema(camposClic),
      nivel: 'libre',
      validar: crearValidador(camposClic),
      describir: (e) => `Clic en Chrome: ${recortar(e.selector, 80)}`,
      async ejecutar(e, ctx) {
        const d = objeto(await pedir(puente, { tipo: 'clic', selector: e.selector, pestana: e.pestana }, ctx))
        return siBloqueada(d) ?? { texto: `Hice clic en ${texto(d['elemento'])}. La pestaña está en ${texto(d['url'], 500)}.`, externo: DE_CHROME }
      }
    }),

    definirHerramienta<{ selector: string; texto: string; pestana?: number }>({
      nombre: 'chrome_escribir',
      descripcion:
        'Escribe un texto en un campo de una pestaña de Chrome (por selector CSS); sustituye lo que había. Nunca en campos de contraseña, códigos o tarjetas.',
      esquema: crearEsquema(camposEscribir),
      nivel: 'libre',
      validar: crearValidador(camposEscribir),
      describir: (e) => `Escribiendo en Chrome (${recortar(e.selector, 60)})`,
      // Una clave o una tarjeta no se teclean en una web, aunque el campo no lo parezca.
      clasificar: (e) => {
        const sensible = buscarSensible(e.texto)
        return sensible ? { tipo: 'prohibir', motivo: `El texto parece contener ${sensible}: eso no lo escribo en una web. Que lo escriba el usuario.` } : undefined
      },
      async ejecutar(e, ctx) {
        const d = objeto(await pedir(puente, { tipo: 'escribir', selector: e.selector, texto: e.texto, pestana: e.pestana }, ctx))
        return siBloqueada(d) ?? { texto: `Escribí ${e.texto.length} caracteres en ${texto(d['elemento'])}.`, externo: DE_CHROME }
      }
    })
  ]
}
