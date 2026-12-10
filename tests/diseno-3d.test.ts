import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '', on: vi.fn() }, dialog: {}, ipcMain: { handle: vi.fn() }, screen: {} }))
const { motivoDisenoNoValido } = await import('../src/main/personaje')

/** Cabecera GLB mínima: «glTF», versión, longitud y relleno. */
function glb(version = 2): Uint8Array {
  const b = Buffer.alloc(32)
  b.write('glTF', 0, 'latin1')
  b.writeUInt32LE(version, 4)
  b.writeUInt32LE(32, 8)
  return new Uint8Array(b)
}
const gltf = (o: unknown): Uint8Array => new Uint8Array(Buffer.from(JSON.stringify(o)))

describe('«Cargar tu diseño 3D» valida el archivo (C14)', () => {
  it('acepta un .glb 2.0 y un .gltf que lo lleva todo dentro', () => {
    expect(motivoDisenoNoValido('C:\\mi\\conejo.GLB', glb())).toBeNull()
    expect(motivoDisenoNoValido('x.gltf', gltf({ asset: { version: '2.0' }, buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }] }))).toBeNull()
  })

  it('rechaza otra extensión, un .glb falso o de otra versión, y lo que pasa de 64 MB', () => {
    expect(motivoDisenoNoValido('modelo.fbx', glb())).toMatch(/\.glb o \.gltf/)
    expect(motivoDisenoNoValido('modelo.glb', new Uint8Array(Buffer.from('esto no es un modelo 3d, solo texto')))).toMatch(/no es un \.glb/i)
    expect(motivoDisenoNoValido('modelo.glb', glb(1))).toMatch(/glTF 2\.0/)
    expect(motivoDisenoNoValido('modelo.glb', new Uint8Array(64 * 1024 * 1024 + 1))).toMatch(/64 MB/)
  })

  it('rechaza un .gltf ilegible o que depende de archivos aparte', () => {
    expect(motivoDisenoNoValido('m.gltf', new Uint8Array(Buffer.from('{ esto no es json ………')))).toMatch(/no se puede leer/)
    expect(motivoDisenoNoValido('m.gltf', gltf({ asset: { version: '2.0' }, buffers: [{ uri: 'modelo.bin' }] }))).toMatch(/archivos aparte/)
    expect(motivoDisenoNoValido('m.gltf', gltf({ asset: { version: '2.0' }, images: [{ uri: 'piel.png' }] }))).toMatch(/archivos aparte/)
  })
})
