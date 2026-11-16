// SPDX-License-Identifier: AGPL-3.0-only
// katana-pack 的 create 与 check（#2060）：从模板起包、校验过、坏清单不过、两个样板包过；check 不联网（--offline），试取在 uzi 的映射测试里走真运行器。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { checkPack, createPack, formatReport, idFromDir, widgetBuilds } from './author.ts'
import { main } from './author-cli.ts'

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'example-packs')
const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'katana-pack-author-'))
  cleanup.push(dir)
  return dir
}

describe('katana-pack create', () => {
  it('目录名成包 id；模板里的占位都换掉', async () => {
    expect(idFromDir('/x/katana-pack-My_Pack')).toBe('my-pack')
    const dir = join(tmp(), 'katana-pack-hello')
    const made = await createPack(dir, { name: 'Hello', author: 'Ann', now: () => new Date('2026-11-17T00:00:00Z') })
    expect(made.id).toBe('hello')
    expect(made.files).toContain('package.json')
    expect(made.files).toContain('optional/runner/server.mjs')
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    expect(manifest.katana.id).toBe('hello')
    expect(readFileSync(join(dir, 'LICENSE'), 'utf8')).toContain('Copyright (c) 2026 Ann')
    for (const file of made.files) expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/\{\{\w+\}\}/)
  })
  it('非空目录不覆盖，坏 id 不收', async () => {
    const dir = tmp()
    writeFileSync(join(dir, 'x'), '1')
    await expect(createPack(dir, { id: 'ok-id' })).rejects.toThrow('不是空目录')
    await expect(createPack(join(dir, 'sub'), { id: 'Bad_ID' })).rejects.toThrow('不合格')
  })
})

describe('katana-pack check', () => {
  it('新起的包过校验', async () => {
    const dir = join(tmp(), 'fresh')
    await createPack(dir, { id: 'fresh' })
    const report = await checkPack(dir, { offline: true })
    expect(report.errors).toEqual([])
    expect(report.ok).toBe(true)
    expect(formatReport(report)).toContain('通过：fresh')
  })
  it('清单坏了不过，原因带路径', async () => {
    const dir = join(tmp(), 'broken')
    await createPack(dir, { id: 'broken' })
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    manifest.katana.contributes.tools[0].file = './tools/missing.json'
    writeFileSync(path, JSON.stringify(manifest))
    const report = await checkPack(dir, { offline: true })
    expect(report.ok).toBe(false)
    expect(report.errors.join('\n')).toContain('missing.json')
  })
  it('两个样板包都过', async () => {
    for (const name of ['ashare-market', 'uzi']) {
      const report = await checkPack(join(EXAMPLES, name), { offline: true })
      expect(report.errors, name).toEqual([])
      expect(report.ok, name).toBe(true)
    }
  }, 60_000)
  it('命令行：create 再 check 退出码', async () => {
    const dir = join(tmp(), 'cli-made')
    const lines: string[] = []
    expect(await main(['create', dir, '--name', 'Cli'], (line) => lines.push(line))).toBe(0)
    expect(await main(['check', dir, '--offline'], (line) => lines.push(line))).toBe(0)
    expect(await main(['create', dir], (line) => lines.push(line))).toBe(1)
    expect(existsSync(join(dir, 'datasets', 'indices.yaml'))).toBe(true)
  })
})

describe('部件编译入口', () => {
  it('只找清单里有源码的', async () => {
    const dir = join(tmp(), 'w')
    await createPack(dir, { id: 'widgety' })
    expect(await widgetBuilds(dir)).toEqual([])
  })
})
