// 检查打包出来的服务入口 dist/service.cjs 里没有模拟市场和测试车道（#324，与依赖规则 no-sim-in-product 互为表里：
// 规则管源码的依赖图，这里管最后真正发出去的那个文件）。标记取只在 dev/ 与模拟市场里出现的名字和字符串；
// 注释不是代码，按行去掉以后再扫（打包不压缩，注释会留在产物里）。
// 用法：node scripts/check-service-bundle.mjs [文件]   默认 dist/service.cjs；build.mjs 打包后会调用。
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SIM_MARKERS = [
  '@sim',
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
]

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
}
