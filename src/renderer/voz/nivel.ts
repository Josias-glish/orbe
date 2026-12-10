/**
 * Cuánto «suena» la voz de Orbe ahora mismo (0–1), para que el personaje mueva la boca al hablar. Con la voz neuronal
 * se mide el audio de verdad; las voces de Windows no dejan medir su audio, así que mientras hablan se imita.
 */
let contexto: AudioContext | null = null
let analizador: AnalyserNode | null = null
let elemento: HTMLAudioElement | null = null
const muestras = new Uint8Array(512)

/** El reproductor de la voz neuronal le pasa cada audio antes de reproducirlo. */
export function medirAudio(audio: HTMLAudioElement): void {
  try {
    contexto ??= new AudioContext()
    if (!analizador) {
      analizador = contexto.createAnalyser()
      analizador.fftSize = 512
      analizador.connect(contexto.destination)
    }
    contexto.createMediaElementSource(audio).connect(analizador)
    void contexto.resume()
    elemento = audio
  } catch {
    // sin medida: el audio suena igual por su cuenta y la boca se queda quieta
  }
}

/** `t` en segundos: con las voces de Windows la boca se abre y cierra a un ritmo de sílabas. */
export function nivelVoz(t: number): number {
  if (analizador && elemento && !elemento.paused && !elemento.ended) {
    analizador.getByteTimeDomainData(muestras)
    let suma = 0
    for (const m of muestras) suma += ((m - 128) / 128) ** 2
    return Math.min(1, Math.sqrt(suma / muestras.length) * 4)
  }
  if (globalThis.speechSynthesis?.speaking) return 0.35 + 0.35 * Math.abs(Math.sin(t * 11)) * Math.abs(Math.sin(t * 2.3))
  return 0
}
