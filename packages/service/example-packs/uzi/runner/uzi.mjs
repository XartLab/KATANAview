// SPDX-License-Identifier: MIT
// 找到并读 UZI-Skill 的缓存；缓存里没有就跑一次它（python run.py <代码> --no-browser）。不改上游一个字。
// UZI-Skill 放在哪：环境变量 UZI_DIR；默认是本包旁边的 vendor/UZI-Skill（`node scripts/fetch-upstream.mjs` 按钉死的提交克隆）。
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const HERE = dirname(fileURLToPath(import.meta.url))

export const PINNED_COMMIT = '3a295334e8ec175b7642a7b2ffd3746bfe8d4f1f'

export function uziDir(env = process.env) {
  return env.UZI_DIR?.trim() || join(HERE, '..', 'vendor', 'UZI-Skill')
}

/** 平台的品种写法（600519.XSHG）→ UZI 的（600519.SH）；已经是 UZI 写法的原样。 */
export function toUziTicker(symbol) {
  const match = /^(\d{6})\.(XSHG|XSHE|BJSE)$/.exec(symbol)
  if (!match) return symbol
  return `${match[1]}.${{ XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }[match[2]]}`
}

export const cacheDir = (dir, ticker) => join(dir, 'skills', 'deep-analysis', 'scripts', '.cache', ticker)

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** 读缓存；没有 raw_data.json 且允许，就跑一次上游。返回 { raw, panel, fileTime }，读不到抛带原因的错（运行器报给用户）。 */
export async function loadReports(symbol, { dir = uziDir(), allowRun = true, timeoutMs = 20 * 60_000 } = {}) {
  const ticker = toUziTicker(symbol)
  const cache = cacheDir(dir, ticker)
  if (!existsSync(join(cache, 'raw_data.json'))) {
    if (!allowRun) throw new Error(`no UZI cache for ${ticker}`)
    if (!existsSync(join(dir, 'run.py')))
      throw new Error(`UZI-Skill not found at ${dir}; run "node scripts/fetch-upstream.mjs" or set UZI_DIR`)
    // 联网（akshare），要 Python 与 akshare；这一步没有在无网络的环境里验证过。
    await run('python3', ['run.py', ticker, '--no-browser'], {
      cwd: dir,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    })
  }
  const raw = await readJson(join(cache, 'raw_data.json'))
  if (!raw) throw new Error(`UZI did not produce raw_data.json for ${ticker}`)
  const panel = await readJson(join(cache, 'panel.json'))
  return { raw, panel, fileTime: statSync(join(cache, 'raw_data.json')).mtimeMs }
}
