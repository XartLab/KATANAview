// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { browserNodePackage, ensureWinldd } from './playwright-winldd.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'winldd-'))
  dirs.push(dir)
  const file = join(dir, 'PrintDeps.exe')
  const hash = createHash('sha256').update('complete').digest('hex')
  const extract = vi.fn((_url: string, stage: string) => writeFileSync(join(stage, 'PrintDeps.exe'), 'complete'))
  return { file, dir, hash, extract, tool: { file, url: 'https://example.invalid/official.zip' } }
}

it('仅 Windows Node 26 上的浏览器测试选用已验证的同架构 LTS', () => {
  expect(browserNodePackage('win32', 'x64', '26.7.0')).toBe('node-win-x64@24.24.0')
  expect(browserNodePackage('win32', 'arm64', '26.7.0')).toBe('node-win-arm64@24.24.0')
  expect(browserNodePackage('win32', 'x64', '24.24.0')).toBeNull()
  expect(browserNodePackage('linux', 'x64', '26.7.0')).toBeNull()
})

it('缺失和截断时修复，完整的宿主工具不联网', () => {
  const { file, hash, extract, tool } = fixture()
  ensureWinldd(tool, extract, hash)
  expect(readFileSync(file, 'utf8')).toBe('complete')
  writeFileSync(file, 'compl')
  ensureWinldd(tool, extract, hash)
  expect(readFileSync(file, 'utf8')).toBe('complete')
  ensureWinldd(tool, extract, hash)
  expect(extract).toHaveBeenCalledTimes(2)
})

it('下载结果不对时明确失败，保留原文件并清走暂存目录', () => {
  const { file, dir, extract, tool } = fixture()
  writeFileSync(file, 'old')
  expect(() => ensureWinldd(tool, extract)).toThrow('校验失败')
  expect(readFileSync(file, 'utf8')).toBe('old')
  expect(readdirSync(dir)).toEqual(['PrintDeps.exe'])
})
