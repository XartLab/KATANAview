// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 外壳的三个入口打成三个独立的 CommonJS 文件（vp pack，rolldown）：主进程、预加载脚本（沙箱里只能 CommonJS）、
// 本机服务的子进程入口（源码在 packages/service）。依赖全部打进去，应用包里不带 node_modules；只有 electron 不打。
const shared = {
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  deps: { neverBundle: ['electron'] },
  clean: false,
} as const

export default defineConfig({
  pack: [
    { ...shared, entry: { main: 'src/main.ts' } },
    { ...shared, entry: { preload: 'src/preload.ts' } },
    { ...shared, entry: { service: '../service/src/child.ts' } },
  ],
})
