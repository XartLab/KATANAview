// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 外壳的三个入口与回放线程各打成独立的 CommonJS 文件（vp pack，rolldown）：主进程、预加载脚本（沙箱里只能 CommonJS）、
// 本机服务的子进程入口（源码在 packages/service）。依赖全部打进去，应用包里不带 node_modules；只有 electron 不打。
const shared = {
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  deps: { neverBundle: ['electron'] },
  clean: false,
  // 原文指标库只在 Vite 客户端加载，Node 入口不展开 .pine?raw。
  globImport: false,
  // 主进程、预加载与服务各打成一个文件：动态 import() 不拆分块，免得几个入口共用的分块互相覆盖、漏打进安装包（2026-11-07 部署检查）。
  outputOptions: { codeSplitting: false },
} as const

export default defineConfig({
  pack: [
    { ...shared, entry: { main: 'src/main.ts' } },
    { ...shared, entry: { preload: 'src/preload.ts' } },
    { ...shared, entry: { service: '../service/src/child.ts' } },
    {
      ...shared,
      entry: { worker: '../service/src/trading/paper-targets.ts' },
      outDir: 'dist/pine',
      copy: ['../pine-wasm/wasm/pine.wasm'],
    },
  ],
})
