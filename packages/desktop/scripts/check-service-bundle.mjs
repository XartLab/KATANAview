// SPDX-License-Identifier: AGPL-3.0-only
// 检查打包出来的 dist：服务入口 service.cjs 里没有模拟市场和测试车道，主进程 main.cjs 里没有 ws（服务器库只有服务进程用）（#324，与依赖规则 no-sim-in-product 互为表里：
// 规则管源码的依赖图，这里管最后真正发出去的那个文件）。标记取只在 dev/ 与模拟市场里出现的名字和字符串；
// 注释不是代码，按行去掉以后再扫（打包不压缩，注释会留在产物里）。
// 同一个目录里除入口外不许有别的 .cjs（分块）。
// 用法：node scripts/check-service-bundle.mjs [文件]   默认 dist/service.cjs；给了文件时该目录只许有这一个 .cjs；build.mjs 打包后会调用。
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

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
  'startFakeBinanceAccounts',
  'fake-binance-secret',
  'KATANA_BINANCE',
  // 假 Alpaca（#1995）与它的环境变量开关：连接器本体在正式产物里，假的不在。
  'createFakeAlpaca',
  'KATANA_ALPACA',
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

/** 桌面外壳 dist 里该有的 .cjs（多出来的就是打包拆出的分块）。 */
export const DESKTOP_ENTRIES = ['main.cjs', 'preload.cjs', 'service.cjs']

/**
 * dist 目录里除入口外还有 .cjs 就是拆了分块：单文件可执行（网页版）只能嵌一个文件，桌面安装包也不会带上分块。
 * @param {string[]} files 目录里的文件名
 * @param {readonly string[]} entries
 */
export function findChunks(files, entries) {
  return files.filter((name) => name.endsWith('.cjs') && !entries.includes(name))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const file = process.argv[2] ?? join(root, 'dist', 'service.cjs')
  const chunks = findChunks(
    await readdir(dirname(file)),
    process.argv[2] === undefined ? DESKTOP_ENTRIES : [basename(file)],
  )
  if (chunks.length > 0) {
    console.error(
      `${dirname(file)} 里多了分块：${chunks.join('、')}。打包拆出了分块，单文件可执行 / 安装包会缺文件：检查 vite.config.ts 的 pack.outputOptions.codeSplitting`,
    )
    process.exit(1)
  }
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
    // 从发行入口实际跑一遍短历史和线程回补，缺 wasm、漏线程或错误引用源码都会在构建时失败。
    const { targets } = await import(pathToFileURL(file).href)
    for (const count of [10, 2000]) {
      const bars = Array.from({ length: count }, (_, i) => [i * 60000, 100, 101, 99, 100, 1])
      const source = `//@version=6\nstrategy("replay")\nif bar_index == ${count - 2}\n    strategy.entry("L", strategy.long)\n    strategy.exit("X", "L", stop=95)\n`
      const result = await targets({ source, bars, ticker: '', intervalMs: 60000, tick: 0.1 }, count - 2)
      assert.equal(result.ok, true, result.error)
      assert.equal(result.frame.position, 1)
      assert.equal(result.frame.lots[0].exits[0].stop, 95)
      console.log(`service.cjs 回放 ${count} 根，持仓 1，止损 95`)
    }
  }
}
