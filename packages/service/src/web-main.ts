// SPDX-License-Identifier: AGPL-3.0-only
// 网页版可执行文件的入口（web.ts 的说明）：界面目录默认在可执行文件旁边的 web/。
// 打成单个可执行文件时 process.execPath 就是它自己；用 node 直接跑打包产物（node dist/katana-web.cjs）时取脚本所在目录。

import { dirname, join } from 'node:path'
import { isSea } from 'node:sea'
import { parseWebArguments, runWeb } from './web.ts'

const base = isSea() ? dirname(process.execPath) : dirname(process.argv[1])

// 打成 CommonJS（单个可执行文件只认 CommonJS），没有顶层 await。
Promise.resolve()
  .then(() => runWeb(parseWebArguments(process.argv.slice(2), { webRoot: join(base, 'web') })))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
