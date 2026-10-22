// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 构建（`vp pack`，底下是 tsdown）：只出 ESM 加 .d.ts，依赖不打进包。写法与理由同 packages/chart/vite.config.ts。
// 单测与格式化、代码检查走根目录的 vite.config.ts。
export default defineConfig({
  pack: {
    entry: { index: 'src/index.ts', wire: 'src/wire/index.ts', sim: 'src/sim/index.ts' },
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    dts: true,
    clean: true,
    fixedExtension: false,
    exports: { devExports: true },
    banner: '/*! SPDX-License-Identifier: AGPL-3.0-only */',
  },
})
