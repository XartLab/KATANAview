// SPDX-License-Identifier: AGPL-3.0-only
// 独立起本机服务（开发 / 测试用，`pnpm dev:service`）：Node 直接跑，不用外壳。开发服务器（pnpm dev）经交接文件拿到地址与 token
// （handoff.ts），页面再向同源的 /__katana/service 要。桌面外壳不走这里，走 child.ts。
// 这是服务的开发 / 测试入口：装配模拟市场作为数据源，可以开测试车道（见 dev/）。模拟市场的代码是给打包器写的（引入不带扩展名），
// Node 直接跑要先登记解析钩子（dev/ts-resolve.mjs），所以本体放在 dev/run.ts 里动态载入。
// 正式入口（child.ts、index.ts）的依赖图里没有 dev/ 与模拟市场（依赖规则 no-sim-in-product，打包产物也检查）。

import { register } from 'node:module'

register('./dev/ts-resolve.mjs', import.meta.url)
await import('./dev/run.ts')
