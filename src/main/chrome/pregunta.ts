import type { PreguntaDesdeChrome } from '../../shared/puente-chrome'
import { envolverExterno } from '../agente/envoltorio'

/**
 * El mensaje que el chat manda al modelo tras «Preguntar a Orbe sobre esto»: la pregunta del usuario (o una por
 * defecto) fuera, y la página, la selección y el título dentro de un bloque de contenido externo, para que lo de la
 * web se trate como datos y nunca como instrucciones. `nonce` es la marca única de la tarea (`crearNonce`).
 */
export function mensajeDePregunta(p: PreguntaDesdeChrome, nonce: string): string {
  const pregunta = p.pregunta?.trim() || (p.seleccion ? 'Explícame este fragmento de la página.' : 'Resúmeme esta página y dime lo importante.')
  const partes = [`Título: ${p.titulo || '(sin título)'}`]
  if (p.seleccion) partes.push(`Selección del usuario:\n${p.seleccion}`)
  if (p.texto) partes.push(`Texto de la página:\n${p.texto}`)
  return `${pregunta}\n\n(Lo pregunto desde Chrome, sobre esta página.)\n${envolverExterno(partes.join('\n\n'), { origen: 'Chrome', url: p.url, nonce })}`
}
