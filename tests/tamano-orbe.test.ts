import { describe, expect, it } from 'vitest'
import { validarPeticion } from '../src/main/configuracion'
import { resolverConfig } from '../src/main/entorno'

const base = {
  proveedor: 'cli',
  modelo: '',
  openaiUrl: '',
  openaiKey: undefined,
  anthropicKey: undefined,
  dictado: { url: '', modelo: '', idioma: '', clave: undefined },
  voz: { url: '', modelo: '', voz: '', clave: undefined }
}

describe('tamaño del personaje', () => {
  it('lee ORBE_TAMANO solo si es uno de los tamaños; si no, 150 con aviso', () => {
    expect(resolverConfig({}, {}).tamano).toBe(150)
    expect(resolverConfig({ ORBE_TAMANO: '300' }, {}).tamano).toBe(300)
    const malo = resolverConfig({ ORBE_TAMANO: '999' }, {})
    expect(malo.tamano).toBe(150)
    expect(malo.avisos.some((a) => a.includes('ORBE_TAMANO'))).toBe(true)
  })

  it('Ajustes solo guarda tamaños de la lista', () => {
    const r = validarPeticion({ ...base, tamano: 300 })
    expect(r.ok && r.cambios['ORBE_TAMANO']).toBe('300')
    expect(validarPeticion({ ...base, tamano: 1000 }).ok).toBe(false)
  })

  it('tu diseño 3D y el conejo son dos opciones: elegir el conejo no borra el diseño', () => {
    expect(resolverConfig({}, {}).modeloPropio).toBe(true)
    expect(resolverConfig({ ORBE_MODELO_PROPIO: 'no' }, {}).modeloPropio).toBe(false)
    const conejo = validarPeticion({ ...base, apariencia: '3d', modeloPropio: false })
    expect(conejo.ok && conejo.cambios['ORBE_MODELO_PROPIO']).toBe('no')
    const propio = validarPeticion({ ...base, modeloPropio: true })
    expect(propio.ok && propio.cambios['ORBE_MODELO_PROPIO']).toBe('si')
    expect(validarPeticion({ ...base, modeloPropio: 'quizá' }).ok).toBe(false)
  })

  it('la ventana plegada, el bocadillo y la parte del personaje del panel crecen con él', async () => {
    const g = await import('../src/main/geometria')
    g.fijarLadoOrbe(300)
    expect(g.TAM_COLAPSADO).toEqual({ width: 300, height: 300 })
    expect(g.TAM_BOCADILLO).toEqual({ width: 320, height: 450 })
    expect(g.ALTO_EXTRA_ORBE).toBe(284)
    expect(g.tamVentanaExpandida({ ancho: 380, alto: 520 })).toEqual({ width: 380, height: 804 })
    g.fijarLadoOrbe(150)
    expect(g.TAM_COLAPSADO).toEqual({ width: 150, height: 150 })
    expect(g.ALTO_EXTRA_ORBE).toBe(134)
  })
})
