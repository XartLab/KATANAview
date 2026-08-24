import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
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
