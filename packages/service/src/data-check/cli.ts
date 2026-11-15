// SPDX-License-Identifier: AGPL-3.0-only
// 体检命令的入口（`pnpm data:check`，决策记录 0046）：Node 直接跑 TypeScript。市场包里的一致性审计与目录代码是给打包器写的（引入不带扩展名），
// Node 直接跑要先登记解析钩子（同开发入口 standalone.ts 用的 dev/ts-resolve.mjs），所以本体放在 main.ts，登记完再动态载入。
// 这个命令不是服务的正式入口（child.ts、index.ts）的依赖：打包进外壳的服务里没有它。

import { register } from 'node:module'

register('../dev/ts-resolve.mjs', import.meta.url)
const { main } = await import('./main.ts')
const { code } = await main(process.argv.slice(2), process.env)
// 连接器可能留着空闲的连接与定时器：命令的事做完了，直接退出。
process.exit(code)
