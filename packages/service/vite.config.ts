// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'
import { maxWorkers } from '../../scripts/test-workers.ts'

// 网页版的可执行文件入口打成一个 CommonJS 文件（vp pack，rolldown）：Node 的单个可执行文件只认 CommonJS 的单文件，依赖全部打进去。
export default defineConfig({
  // 外面环境里设的引擎地址不带进测试：要连引擎的用例自己给地址。
  test: { maxWorkers, env: { KATANA_ENGINE_URL: 'off' } },
  pack: [
    {
      entry: { 'katana-web': 'src/web-main.ts' },
      format: 'cjs',
      platform: 'node',
      target: 'node22',
      deps: { alwaysBundle: [/.*/] },
      globImport: false,
      clean: ['*.cjs'],
      // 网页版是 Node 单文件可执行（SEA），只能嵌一个文件：代码里的动态 import() 不许拆成分块（2026-11-07 部署检查发现分块后启动即崩）。
      outputOptions: { codeSplitting: false },
    },
    {
      entry: { worker: 'src/trading/paper-targets.ts' },
      format: 'cjs',
      platform: 'node',
      target: 'node22',
      deps: { alwaysBundle: [/.*/] },
      globImport: false,
      outDir: 'dist/pine',
      copy: ['../pine-wasm/wasm/pine.wasm'],
    },
  ],
})
