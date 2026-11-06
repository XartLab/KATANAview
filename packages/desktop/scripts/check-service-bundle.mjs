// SPDX-License-Identifier: AGPL-3.0-only
// 检查打包出来的 dist：服务入口 service.cjs 里没有模拟市场和测试车道，主进程 main.cjs 里没有 ws（服务器库只有服务进程用）（#324，与依赖规则 no-sim-in-product 互为表里：
// 规则管源码的依赖图，这里管最后真正发出去的那个文件）。标记取只在 dev/ 与模拟市场里出现的名字和字符串；
// 注释不是代码，按行去掉以后再扫（打包不压缩，注释会留在产物里）。
// 用法：node scripts/check-service-bundle.mjs [文件]   默认 dist/service.cjs；build.mjs 打包后会调用。
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SIM_MARKERS = [
  'SIM_VENUES',
  '/__test/lanes',
  'createManualClock',
  'createLanes',
  'simAdapter',
  'simSourceInfo',
  'createSimFeed',
  'loadSimDirectory',
  'subscribeSimQuotes',
  'SIM_EPOCH',
  'SIM_INSTRUMENTS',
  // 币安的假交易所与开发入口的环境变量开关（#325）：连接器本体在正式产物里，假的不在。
  'createFakeBinance',
  'KATANA_BINANCE',
  // 假 OKX（#404）：本地的 REST + WebSocket 假服务和它的构造数据，只给开发 / 测试。
  'startFakeOkx',
  'FAKE_INSTRUMENTS',
  'fakeCandleRow',
  'KATANA_OKX',
  // 假 OKX 的私有账户部分与内存保险箱（#405）：验签、假账户数据、不落盘的保险箱，只给开发 / 测试；正式构建的保险箱只有加密落盘或「不可用」。
  'FAKE_CREDENTIALS',
  'createFakeAccount',
  'createMemoryVault',
]

/** 主进程不该带的东西：ws 的标记（主进程只从服务包的 access、protocol 两个小出口取东西）。 */
export const MAIN_MARKERS = ['permessage-deflate', 'WebSocketServer']

/** @param {string} text */
export function findMainMarkers(text) {
  return MAIN_MARKERS.filter((marker) => text.includes(marker))
}

/** @param {string} text */
export function findSimMarkers(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  return SIM_MARKERS.filter((marker) => code.includes(marker))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const file = process.argv[2] ?? join(root, 'dist', 'service.cjs')
  const found = findSimMarkers(await readFile(file, 'utf8'))
  if (found.length > 0) {
    console.error(`${file} 里有模拟市场 / 测试车道的标记：${found.join('、')}（正式构建里不许有，决策记录 0009）`)
    process.exit(1)
  }
  console.log(`${file}：没有模拟市场与测试车道的标记`)
  // 只检查默认的 dist；给了文件参数就只查那一个（测试用）。
  if (process.argv[2] === undefined) {
    const main = join(root, 'dist', 'main.cjs')
    const bundled = findMainMarkers(await readFile(main, 'utf8'))
    if (bundled.length > 0) {
      console.error(
        `${main} 里有 ws 的标记：${bundled.join('、')}（主进程只从 @katanaview/service/access、/protocol 取东西）`,
      )
      process.exit(1)
    }
    console.log(`${main}：没有 ws`)
  }
}
