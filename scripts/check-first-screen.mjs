// SPDX-License-Identifier: AGPL-3.0-only
// 首屏体积检查：dist/index.html 静态引的全部 js 与 css（含 modulepreload）压缩后合计，不超过 scripts/first-screen-budget.json 的上限（有 ratchetGzipBytes 时按它卡）。
// 先 `pnpm build`，再 `pnpm lint:first-screen`。按需加载的面板、对话框、图标不算（它们不在 index.html 里）。
import { readFileSync, realpathSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

export const ASSET_REF = /(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g

/** index.html 里引到的资源，去重、排好序。 */
export const firstScreenAssets = (html) =>
  [...new Set([...html.matchAll(ASSET_REF)].map((match) => match[1]))].sort((a, b) => a.localeCompare(b))

/** 每个资源压缩后的字节数，从大到小。 */
export const firstScreenSizes = (dist, html) =>
  firstScreenAssets(html)
    .map((file) => ({ file, bytes: gzipSync(readFileSync(join(dist, file))).length }))
    .sort((a, b) => b.bytes - a.bytes)

export const mb = (bytes) => (bytes / 1e6).toFixed(2)

const canonicalPath = (filePath, pathApi, realpath) => {
  const resolved = pathApi.resolve(filePath)
  try {
    return pathApi.normalize(realpath(resolved))
  } catch {
    return resolved
  }
}

/**
 * 判断当前模块是不是直接作为命令行入口运行。
 * 兼容 Windows（盘符与目录大小写、正反斜杠、8.3 短路径、空格、UNC）及符号链接与联接目录。
 */
export const isEntrypoint = (
  argv1,
  moduleUrl = import.meta.url,
  { platform = process.platform, realpath = realpathSync.native } = {},
) => {
  if (!argv1) return false
  const isWin = platform === 'win32'
  const pathApi = isWin ? win32 : posix
  const entry = canonicalPath(argv1, pathApi, realpath)
  const self = canonicalPath(fileURLToPath(moduleUrl, { windows: isWin }), pathApi, realpath)
  return isWin ? entry.toLowerCase() === self.toLowerCase() : entry === self
}

// 规范化并解开真实路径再比：直接比 file:// 或原始字符串在 Windows 大小写/短路径/联接及符号链接下会误判，脚本什么都不查就退出 0。
if (isEntrypoint(process.argv[1], import.meta.url)) {
  const dist = process.argv[2] ?? 'dist'
  const { maxGzipBytes, ratchetGzipBytes = 0 } = JSON.parse(readFileSync('scripts/first-screen-budget.json', 'utf8'))
  const sizes = firstScreenSizes(dist, readFileSync(join(dist, 'index.html'), 'utf8'))
  const total = sizes.reduce((sum, item) => sum + item.bytes, 0)
  // 还没降到目标时按暂时上限卡：只许降不许涨。
  const limit = Math.max(maxGzipBytes, ratchetGzipBytes)
  const goal = limit > maxGzipBytes ? `（目标 ${mb(maxGzipBytes)} MB）` : ''
  console.log(`首屏 gzip ${mb(total)} MB（${sizes.length} 个文件），上限 ${mb(limit)} MB${goal}`)
  for (const item of sizes.slice(0, 5)) console.log(`  ${mb(item.bytes)} MB  ${item.file}`)
  if (total > limit) {
    console.error(
      '首屏超了：新加的静态引用把东西带进了首屏。面板主体用 lazyBody、对话框用 lazyDialog，大依赖用 import() 按需取。',
    )
    process.exit(1)
  }
}
