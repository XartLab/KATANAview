// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 网页版的可执行文件入口打成一个 CommonJS 文件（vp pack，rolldown）：Node 的单个可执行文件只认 CommonJS 的单文件，依赖全部打进去。
export default defineConfig({
  pack: [
    {
      entry: { 'katana-web': 'src/web-main.ts' },
      format: 'cjs',
      platform: 'node',
      target: 'node22',
      deps: { alwaysBundle: [/.*/] },
      clean: true,
    },
  ],
})
