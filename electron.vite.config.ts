import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } } }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].js' }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    // El .env de la raíz es de Orbe (Ajustes lo reescribe y reinicia): si Vite lo vigilara, se reiniciaría a la vez y
    // la ventana relanzada en desarrollo quedaría en blanco. La interfaz no usa import.meta.env.
    envDir: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          // v2:memoria — la ventana propia del segundo plano (sale en out/renderer/segundo-plano/index.html).
          'segundo-plano': resolve(__dirname, 'src/renderer/segundo-plano/index.html')
        }
      }
    }
  }
})
