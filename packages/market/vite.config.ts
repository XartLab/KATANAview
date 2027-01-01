// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'
import { maxWorkers } from '../../scripts/test-workers.ts'

// 构建（`vp pack`，底下是 tsdown）：只出 ESM 加 .d.ts，依赖不打进包。写法与理由同 packages/chart/vite.config.ts。
// 从包内跑单测时，Vitest 只加载这份配置。
export default defineConfig({
  test: { maxWorkers },
  pack: {
    entry: { index: 'src/index.ts', wire: 'src/wire/index.ts', sim: 'src/sim/index.ts' },
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    dts: true,
    clean: true,
    fixedExtension: false,
    // devExports 会按入口重写 package.json 的 exports；下面三条不是构建入口，所以开发用的 exports 里手动补回，发布用的（publishConfig.exports）不带：
    // ./conformance 是一致性审计，只给本仓库的体检命令用（决策记录 0046）；
    // ./* 是根出口下各模块的子路径（@katanaview/market/with-derivatives 指向 src/with-derivatives.ts，与文件路径一一对应）：理由同 ./wire/*，
    // 依赖规则 no-market-barrel 禁止仓库内引根出口（#2248）。发布的包只有根出口，发布包里是打好的 dist/index.js。
    // ./wire/* 是线上约定的子路径（@katanaview/market/wire/dataset 指向 src/wire/dataset.ts，与文件路径一一对应），只给本仓库内部用：
    // 仓库里的代码按模块引入，改一个文件时 `vitest related` 才不会把引了总出口的几百个测试都算成相关（#2233）。发布的包只有 ./wire 总出口，发布包里是打好的 dist/wire.js。
    exports: {
      devExports: true,
      customExports: (exports, { isPublish }) =>
        isPublish
          ? exports
          : {
              ...exports,
              './wire/*': './src/wire/*.ts',
              './conformance': './src/conformance/index.ts',
              './*': './src/*.ts',
            },
    },
    banner: '/*! SPDX-License-Identifier: AGPL-3.0-only */',
  },
})
