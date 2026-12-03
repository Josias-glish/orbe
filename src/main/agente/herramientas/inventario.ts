import type { Inventario } from '../../../shared/capacidades'
import { resumenInventario } from '../../inventario'
import { definirHerramienta, type Herramienta } from '../tipos'
import { crearEsquema, crearValidador } from '../validacion'

/**
 * Autoconocimiento (B3): Orbe explica lo que sabe hacer desde su inventario real (`inventario.json`), no de memoria.
 * Libre y sin conector: solo lee lo que la propia app generó al arrancar.
 */
export function crearHerramientaInventario(inventario: () => Inventario | null): Herramienta {
  return definirHerramienta<Record<string, never>>({
    nombre: 'inventario_orbe',
    descripcion:
      'Devuelve el inventario real de Orbe: capacidades activas, modos, herramientas, skills, agentes y conectores. Úsala ' +
      'siempre que el usuario pregunte qué puedes hacer, qué herramientas o skills tienes o si sabes hacer algo concreto.',
    esquema: crearEsquema({}),
    nivel: 'libre',
    validar: crearValidador<Record<string, never>>({}),
    describir: () => 'Mirando mi inventario',
    async ejecutar() {
      const inv = inventario()
      return { texto: inv ? resumenInventario(inv) : 'El inventario aún no está listo: responde con lo que ves en tu lista de herramientas.' }
    }
  })
}
