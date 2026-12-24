// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'

// Playwright 1.56.1，winldd 1007 官方包里的 PrintDeps.exe。
// 2026-12-24 用 Node 22 LTS 的 Playwright 安装器与 Windows 解压独立核对（#3102）。
const digest = '020bac54c953c65a0940b314c8afadd2854de2d83125e7b1393054fafd21f330'

function download(url, directory) {
  // 本机 Node 26 的 Playwright 解压在同一位置截断。系统解压后核对文件，再原子替换。
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        "$ErrorActionPreference = 'Stop'",
        'Invoke-WebRequest -UseBasicParsing -Uri $env:KATANA_WINLDD_URL -OutFile winldd.zip',
        'Add-Type -AssemblyName System.IO.Compression.FileSystem',
        "$zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $PWD 'winldd.zip'))",
        "try { [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry('PrintDeps.exe'), (Join-Path $PWD 'PrintDeps.exe')) } finally { $zip.Dispose() }",
      ].join('\n'),
    ],
    { cwd: directory, windowsHide: true, env: { ...process.env, KATANA_WINLDD_URL: url } },
  )
}

export function ensureWinldd({ file, url }, extract = download, expected = digest) {
  const valid = (path) => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === expected
  if (valid(file)) return
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true })
  const stage = mkdtempSync(join(dir, 'repair-'))
  try {
    extract(url, stage)
    const fresh = join(stage, basename(file))
    if (!valid(fresh)) throw new Error('Playwright 的 PrintDeps.exe 校验失败，未替换现有文件')
    if (!valid(file)) renameSync(fresh, file)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function prepareBrowserHost() {
  if (process.platform !== 'win32') return
  // 按当前 Playwright 的注册表定位，包含 PLAYWRIGHT_BROWSERS_PATH 和本地安装。
  const require = createRequire(import.meta.resolve('playwright'))
  const core = dirname(require.resolve('playwright-core/package.json'))
  const { registry } = require(join(core, 'lib/server/registry/index.js'))
  const tool = registry.findExecutable('winldd')
  const file = tool.executablePath()
  if (basename(dirname(file)) !== 'winldd-1007') return
  ensureWinldd({ file, url: tool.downloadURLs[0] })
}
