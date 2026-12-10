import type { EsqueletoModelo } from '../../shared/tipos'

type Animaciones = NonNullable<EsqueletoModelo['animaciones']>

/** Lo que va tras «|» (Blender exporta «armadura|clip»), en minúsculas. */
const base = (clip: string): string => (clip.split('|').pop() ?? clip).toLowerCase()
const esClip = (clip: string, nombre: string): boolean => clip === nombre || clip.endsWith(`|${nombre}`)

/**
 * Completa lo que falte de la calibración de un modelo con lo que trae el propio GLB, para que un modelo nuevo se
 * mueva sin que nadie lo calibre a mano. Lo escrito en su JSON siempre gana; aquí solo se rellena lo vacío.
 *   - Clips por su nombre: reposo (idle…), tarea (fly…, en bucle mientras Orbe trabaja), emoción (flap, roar…),
 *     saludo (take off, wave…) y el resto como variedad para el reposo. Sin reposo reconocible, el primero que quede.
 *   - Huesos de alas (wing…): deben caber siempre en el encuadre.
 * Cabeza, mandíbula y cola no se adivinan: sus ejes y ángulos dependen de cada modelo.
 */
export function completarEsqueleto(
  e: EsqueletoModelo | undefined,
  modelo: { clips: string[]; huesos: string[] }
): { esqueleto?: EsqueletoModelo; alas: string[] } {
  const alas = modelo.huesos.filter((h) => /wing|^ala/i.test(h) && !/_end/i.test(h))
  const { clips } = modelo
  if (!clips.length) return { ...(e ? { esqueleto: e } : {}), alas }

  const an: Partial<Animaciones> = e?.animaciones ?? {}
  const nombrados = [an.reposo, an.tarea, an.emocion?.clip, an.saludo, ...(an.variedad ?? [])].filter((n): n is string => !!n)
  const usados = new Set(clips.filter((c) => nombrados.some((n) => esClip(c, n))))
  const buscar = (re: RegExp): string | undefined => {
    const c = clips.find((x) => !usados.has(x) && re.test(base(x)))
    if (c) usados.add(c)
    return c
  }
  const reposoNombrado = an.reposo ?? buscar(/idle|idol|rest|breath|reposo|respir/)
  const tarea = an.tarea ?? buscar(/fly|flight|vuel|hover/) ?? buscar(/run|work|correr/)
  const saludo = an.saludo ?? buscar(/take.?off|wave|greet|hello|salud|despeg/)
  const clipEmocion = an.emocion ? undefined : buscar(/flap|roar|happy|danc|jump|celebr|cheer|bail|salt/)
  const reposo = reposoNombrado ?? buscar(/./) ?? clips[0]!
  const animaciones: Animaciones = {
    reposo,
    ...(tarea ? { tarea } : {}),
    ...(an.emocion ? { emocion: an.emocion } : clipEmocion ? { emocion: { clip: clipEmocion, con: ['risa', 'emocionado', 'orgulloso'] } } : {}),
    ...(saludo ? { saludo } : {}),
    variedad: an.variedad ?? clips.filter((c) => !usados.has(c))
  }
  return { esqueleto: { ...e, animaciones }, alas }
}
