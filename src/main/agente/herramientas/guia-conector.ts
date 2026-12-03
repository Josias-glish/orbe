import type { IdConector } from '../../../shared/conectores'
import { esVisible, fichaConector, fichasConectores, fuenteCatalogo } from '../../conectores/catalogo'
import { analizarUrlWeb } from '../red'
import { definirHerramienta, type Herramienta } from '../tipos'
import { crearEsquema, crearValidador, type Campos } from '../validacion'
import type { DepsAbrirUrl } from './abrir-url'

const IDS = fichasConectores().map((f) => f.id)

const campos = {
  id: { tipo: 'opcion', descripcion: `El conector: ${IDS.join(', ')}.`, valores: IDS }
} as const satisfies Campos

interface EntradaGuia {
  id: IdConector
}

/**
 * `guia_conector` (D17): abre en el navegador la página oficial donde se genera la clave o se conecta la cuenta y
 * devuelve los pasos para que Orbe los explique. Es libre: solo abre una dirección fija del catálogo, nunca una que
 * diga el modelo. Nunca pide la clave en el chat: los pasos terminan siempre en Ajustes → Conectores.
 */
export function crearGuiaConector(deps: DepsAbrirUrl, desarrollador: () => boolean = () => fuenteCatalogo().desarrollador()): Herramienta {
  return definirHerramienta<EntradaGuia>({
    nombre: 'guia_conector',
    descripcion:
      'Guía para configurar un conector de Orbe (composio, gmail, instagram, supabase): abre en el navegador del usuario la página oficial donde se genera la clave o se conecta la cuenta y te devuelve los pasos para que se los expliques. ' +
      'Nunca pidas la clave en el chat: se guarda en Ajustes → Conectores, que la cifra en su PC.',
    esquema: crearEsquema(campos),
    nivel: 'libre',
    validar: crearValidador<EntradaGuia>(campos),
    describir: (e) => `Abriendo la guía de ${fichaConector(e.id)?.nombre ?? e.id}`,
    async ejecutar(e, ctx) {
      const ficha = fichaConector(e.id)
      if (!ficha) throw new Error(`No existe el conector «${e.id}». Los que hay: ${IDS.join(', ')}.`)
      const pasos = ficha.guia.pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')
      if (!esVisible(ficha, desarrollador())) {
        return {
          texto:
            `${ficha.nombre} solo se configura con el «Modo desarrollador» (Ajustes → Conectores → interruptor «Modo desarrollador»). ` +
            `No he abierto nada. Cuando lo active, estos son los pasos (${ficha.guia.url}):\n${pasos}`
        }
      }
      // La dirección es fija y oficial, pero se respeta igual ORBE_DOMINIOS si el usuario limitó las webs.
      const r = analizarUrlWeb(ficha.guia.url, { permitirLocal: false, dominios: ctx.dominios })
      let cabeza: string
      if (!r.ok) {
        cabeza = `No he abierto ${ficha.guia.url} (${r.motivo}). Dale la dirección para que la abra él.`
      } else {
        try {
          await deps.abrir(r.url.href)
          cabeza = `Abrí ${r.url.href} en el navegador del usuario (no puedes ver la página).`
        } catch {
          cabeza = `No he podido abrir ${ficha.guia.url}: dale la dirección para que la abra él.`
        }
      }
      return { texto: `${cabeza}\nExplícale estos pasos para configurar ${ficha.nombre}, uno a uno:\n${pasos}` }
    }
  })
}
