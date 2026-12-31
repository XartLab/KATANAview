// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试用的打包（#1678）：`node scripts/e2e-build.mjs harness|app`，源码没变就跳过。
// Playwright 的 webServer 命令是「这个脚本 && vp preview」（playwright.config.ts）：开发服务器一页要拉约 1500 个不打包的模块，
// 渲染进程约 1.2 GB，同一页连开几次就 Page crashed；打包产物一页几个文件。出处：playwright.dev/docs/test-webserver（官方建议对着生产构建测，2026-11-07 读）。
// 缓存：产物放 node_modules/.cache/katana-e2e/<目标>/（随 node_modules 清掉，不进仓库），旁边的 .stamp 记着打包时的源码哈希；
// 哈希 = 目标名 + 所有会影响产物的文件（git 认得的文件，去掉文档、测试、设计稿等）的路径与内容，所以本地每跑一个 spec 不必等打包，改了源码才重打。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..')

/** 目标 → 打包命令用的配置。 */
export const TARGETS = {
  harness: { config: 'e2e/vite.config.ts' },
  app: { config: 'e2e/vite.app.config.ts' },
}

/** 不影响产物的路径：文档、测试（单测与浏览器测试的 spec）、设计稿存档、技能与工厂、更新记录片段。测试台 e2e/harness/ 与 e2e/vite*.ts 不在其中。 */
const IGNORED = [
  /^(docs|design|factory|\.claude|\.agents|\.changes|\.github|blob-report|test-results|playwright-report)\//,
  /\.md$/,
  /\.test\.tsx?$/,
  /^specs\/ui\//,
  /^e2e\/(?!harness\/|vite[^/]*\.ts$|local-service-support\.ts$)/,
  /^packages\/[^/]+\/(e2e|bench|docs)\//,
]

export function outDirOf(target) {
  return join(ROOT, 'node_modules', '.cache', 'katana-e2e', target)
}

/** 源码哈希。files 是相对仓库根的路径；读不到的（已删除但还在索引里）按缺失计。 */
export function sourceHash(target, files, readText = (path) => readFileSync(join(ROOT, path))) {
  const hash = createHash('sha256').update(`target:${target}\n`)
  for (const path of [...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (IGNORED.some((pattern) => pattern.test(path))) continue
    let body
    try {
      body = readText(path)
    } catch {
      body = 'missing'
    }
    hash.update(`${path}\0`).update(body).update('\0')
  }
  return hash.digest('hex')
}

function listFiles() {
  const { stdout, error, status } = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (error || status !== 0) throw error ?? new Error('git ls-files failed')
  return stdout.split('\0').filter(Boolean)
}

function main() {
  const target = process.argv[2]
  if (!(target in TARGETS)) throw new Error(`用法：node scripts/e2e-build.mjs ${Object.keys(TARGETS).join('|')}`)
  const outDir = outDirOf(target)
  const stamp = join(outDir, '.stamp')
  const hash = sourceHash(target, listFiles())
  if (process.argv[3] === '--hash-only') {
    console.log(hash)
    return
  }
  if (process.env.E2E_REBUILD !== '1' && existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) {
    console.log(`[e2e-build] ${target}：源码没变，用已有的打包产物（${outDir}；E2E_REBUILD=1 强制重打）`)
    return
  }
  console.log(`[e2e-build] ${target}：打包到 ${outDir}`)
  mkdirSync(outDir, { recursive: true })
  const started = Date.now()
  const { status, error } = spawnSync(
    'pnpm',
    ['exec', 'vp', 'build', '--config', TARGETS[target].config, '--outDir', outDir, '--emptyOutDir'],
    { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' },
  )
  if (error) console.error(error)
  if (status !== 0) process.exit(status ?? 1)
  // 打包成功才写戳：中途失败的下次重打。
  writeFileSync(stamp, hash)
  console.log(`[e2e-build] ${target}：完成，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`)
}

// 只在直接运行时打包（测试 import 它的函数时不跑）；import.meta.main 要 Node 24.2+，这里照 22 写。
if (process.argv[1] === fileURLToPath(import.meta.url)) main()
