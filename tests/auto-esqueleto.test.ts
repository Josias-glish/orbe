import { describe, expect, it } from 'vitest'
import { completarEsqueleto } from '../src/renderer/personaje/auto-esqueleto'

const CLIPS_DRAGON = ['metarig|idol', 'metarig|flaping', 'metarig|flying', 'metarig|take off', 'metarig|walk']
const HUESOS_DRAGON = ['_rootJoint', 'head_021', 'jaw_022', 'wingspine41l_099', 'wingspine41l_end_0250', 'tail_05']

describe('completarEsqueleto', () => {
  it('un modelo sin calibración se mueve solo: reposo, vuelo en las tareas, emoción, saludo y variedad', () => {
    const { esqueleto, alas } = completarEsqueleto(undefined, { clips: CLIPS_DRAGON, huesos: HUESOS_DRAGON })
    expect(esqueleto?.animaciones).toEqual({
      reposo: 'metarig|idol',
      tarea: 'metarig|flying',
      emocion: { clip: 'metarig|flaping', con: ['risa', 'emocionado', 'orgulloso'] },
      saludo: 'metarig|take off',
      variedad: ['metarig|walk']
    })
    expect(alas).toEqual(['wingspine41l_099'])
    expect(esqueleto?.cabeza).toBeUndefined()
  })

  it('lo escrito en el JSON gana y solo se rellena lo que falta (el dragón del usuario gana el vuelo)', () => {
    const cabeza = { hueso: 'head_021', lado: 'y', arriba: '-x' } as const
    const { esqueleto } = completarEsqueleto(
      { cabeza, animaciones: { reposo: 'idol', emocion: { clip: 'flaping', con: ['risa'] }, saludo: 'take off' } },
      { clips: CLIPS_DRAGON, huesos: HUESOS_DRAGON }
    )
    expect(esqueleto?.cabeza).toBe(cabeza)
    expect(esqueleto?.animaciones).toEqual({
      reposo: 'idol',
      tarea: 'metarig|flying',
      emocion: { clip: 'flaping', con: ['risa'] },
      saludo: 'take off',
      variedad: ['metarig|walk']
    })
  })

  it('con un solo clip sin nombre reconocible, ese es el reposo', () => {
    expect(completarEsqueleto(undefined, { clips: ['Take 001'], huesos: [] }).esqueleto?.animaciones).toEqual({ reposo: 'Take 001', variedad: [] })
    expect(completarEsqueleto(undefined, { clips: ['brisa'], huesos: ['cabeza', 'orejaI1'] }).esqueleto?.animaciones?.reposo).toBe('brisa')
  })

  it('sin clips no inventa animaciones', () => {
    expect(completarEsqueleto(undefined, { clips: [], huesos: ['cabeza'] })).toEqual({ alas: [] })
  })
})
