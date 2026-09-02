import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'fix-kline-orderbook-wasm-url',
      transform(code, id) {
        const normalizedId = id.replaceAll('\\', '/')
        if (!normalizedId.includes('/node_modules/kline-orderbook-chart/dist/chart-engine.mjs')) {
          return
        }

        // The published package keeps the WASM beside chart-engine.mjs, but
        // its fallback URL incorrectly points to a sibling ../wasm directory.
        // Rewrite only that package URL so Vite fingerprints and serves it.
        return code.replace(
          'new URL("../wasm/chart_engine_bg.wasm",import.meta.url)',
          'new URL("./chart_engine_bg.wasm",import.meta.url)',
        )
      },
    },
  ],
  server: {
    port: 5180,
    proxy: {
      '/ws': {
        target: 'ws://localhost:4400',
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      // Allow importing from the npm package by name
    },
  },
  optimizeDeps: {
    exclude: ['kline-orderbook-chart'],
  },
  assetsInclude: ['**/*.wasm'],
})
