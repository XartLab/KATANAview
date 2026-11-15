// SPDX-License-Identifier: AGPL-3.0-only
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { z } from 'zod'
import { registerBuiltinCategories } from './categories/index.ts'
import { createPackRegistry, type RegistryOptions } from './registry.ts'
import { PackError, type PackCategory, type PackRegistry } from './types.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'demo-pack')
const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

function make(options?: RegistryOptions): PackRegistry {
  const registry = createPackRegistry(options)
  registerBuiltinCategories(registry)
  cleanup.push(() => registry.dispose())
  return registry
}

/** 夹具包复制一份到临时目录，可以改。 */
function copyFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'katana-pack-'))
  cpSync(FIXTURE, dir, { recursive: true })
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function editManifest(dir: string, edit: (katana: Record<string, any>) => void): void {
  const file = join(dir, 'package.json')
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  edit(pkg.katana)
  writeFileSync(file, JSON.stringify(pkg, null, 2))
}

const view = (registry: PackRegistry) => ({
  list: registry.list(),
  items: registry.items(),
  dump: registry.dump(),
})

async function loadError(registry: PackRegistry, dir: string): Promise<PackError> {
  const error = await registry.load(dir).then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(PackError)
  return error as PackError
}

describe('装与卸载', () => {
  it('装夹具包：七类各登记出项，数据来自文件', async () => {
    const registry = make()
    const status = await registry.load(FIXTURE)
    expect(status).toMatchObject({ id: 'demo-pack', version: '1.0.0', state: 'active' })
    expect(status.contributes).toEqual({
      datasets: 2,
      tools: 1,
      boards: 1,
      scripts: 1,
      i18n: 1,
      palettes: 1,
      help: 1,
    })
    expect(
      registry
        .items('datasets')
        .map((item) => item.id)
        .sort(),
    ).toEqual(['demo-quotes', 'demo.notes'])
    expect(registry.get('tools', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool' } })
    expect(registry.get('datasets', 'demo-quotes')?.data).toMatchObject({ kind: 'source', datasets: ['cn.indices'] })
    expect(registry.get('help', 'intro')?.data).toMatchObject({ markdown: expect.stringContaining('Demo pack') })
    expect(registry.get('tools', 'demo-tool')?.layers).toEqual(['pack:demo-pack'])
  })

  it('卸载后登记表回到装之前的样子（逐项比）', async () => {
    const registry = make()
    const before = view(registry)
    expect(before.items).toEqual([])
    const revision = registry.revision
    await registry.load(FIXTURE)
    expect(view(registry)).not.toEqual(before)
    await registry.unload('demo-pack')
    expect(view(registry)).toEqual(before)
    expect(registry.revision).toBeGreaterThan(revision)
    for (const category of registry.categories()) expect(registry.items(category)).toEqual([])
  })

  it('重复装同一个包、卸载没装的包：给明白的错误', async () => {
    const registry = make()
    await registry.load(FIXTURE)
    expect((await loadError(registry, FIXTURE)).message).toContain('扩展包 demo-pack 已经装了')
    await registry.unload('demo-pack')
    await expect(registry.unload('demo-pack')).rejects.toThrow('没有装扩展包 demo-pack')
  })

  it('变化通知：装与卸载各通知一次', async () => {
    const registry = make()
    const seen = vi.fn()
    registry.onChange(seen)
    await registry.load(FIXTURE)
    await registry.unload('demo-pack')
    expect(seen).toHaveBeenCalledTimes(2)
  })
})

describe('清单写错', () => {
  it('没有 katana 字段、缺字段、api 不对：逐条写清', async () => {
    const registry = make()
    const dir = copyFixture()
    editManifest(dir, (katana) => {
      delete katana.id
      katana.api = '2'
    })
    const error = await loadError(registry, dir)
    expect(error.problems).toContain('katana.id：缺少必填字段')
    expect(error.problems.some((line) => line.startsWith('katana.api：') && line.includes('"1"'))).toBe(true)

    const empty = mkdtempSync(join(tmpdir(), 'katana-pack-'))
    cleanup.push(() => rmSync(empty, { recursive: true, force: true }))
    writeFileSync(join(empty, 'package.json'), '{"name":"x"}')
    expect((await loadError(registry, empty)).message).toContain('没有 katana 字段，不是扩展包')
  })

  it('未知类别：报「未知类别：<名字>」（runners、widgets 没人登记时也一样）', async () => {
    const registry = make()
    const dir = copyFixture()
    editManifest(dir, (katana) => {
      katana.contributes.runners = [{ id: 'x' }]
      katana.contributes.codeWidgets = []
    })
    const error = await loadError(registry, dir)
    expect(error.problems.some((line) => line.includes('未知类别：runners'))).toBe(true)
    expect(error.problems.some((line) => line.includes('未知类别：codeWidgets'))).toBe(true)
    expect(registry.items()).toEqual([])
  })

  it('权限：申请 trade 被拒；数据源要连的域名没声明被拒；声明了才放行', async () => {
    const registry = make()
    const trade = copyFixture()
    editManifest(trade, (katana) => (katana.permissions.trade = true))
    const tradeError = await loadError(registry, trade)
    expect(tradeError.problems.join('\n')).toMatch(/katana\.permissions：不认识的字段 trade。扩展不能申请下单/)

    const undeclared = copyFixture()
    editManifest(undeclared, (katana) => (katana.permissions.network = []))
    const error = await loadError(registry, undeclared)
    expect(error.problems).toContain(
      'katana.contributes.datasets：要连 api.example.com，但 permissions.network 没声明它',
    )

    const wildcard = copyFixture()
    editManifest(wildcard, (katana) => (katana.permissions.network = ['*.example.com']))
    await expect(registry.load(wildcard)).resolves.toMatchObject({ state: 'active' })
  })

  it('某一类里的文件写错：指出是哪个包、哪一类、哪个文件', async () => {
    const registry = make()
    const dir = copyFixture()
    writeFileSync(join(dir, 'tools', 'demo-tool.json'), JSON.stringify({ title: 'x', components: [] }))
    const error = await loadError(registry, dir)
    expect(error.message).toContain('扩展包 demo-pack 的 tools 装不上')
    expect(error.message).toContain('tools/demo-tool.json 的内容不合格')
  })

  it('失败不留半个包：前面类别登记过的项一并撤销', async () => {
    const registry = make()
    const dir = copyFixture()
    // palettes 排在 tools 之后装（字母序），让它失败：datasets、boards、help、i18n、scripts、tools 已经登记
    writeFileSync(
      join(dir, 'palettes', 'dusk.json'),
      JSON.stringify({ name: 'x', mode: 'dark', tokens: { a: 'url(http://evil)' } }),
    )
    const before = view(registry)
    const error = await loadError(registry, dir)
    expect(error.message).toContain('palettes 装不上')
    expect(view(registry)).toEqual(before)
    expect(registry.list()).toEqual([])
  })

  it('WASM 要了不许的导入、文件路径出界：拒绝', async () => {
    const registry = make()
    const wasm = copyFixture()
    const file = join(wasm, 'scripts', 'ema.wasm')
    writeFileSync(file, Buffer.from(readFileSync(file).toString('latin1').replace('katana', 'abcdef'), 'latin1'))
    expect((await loadError(registry, wasm)).message).toContain('要了不允许的导入 abcdef.out')

    const escape = copyFixture()
    editManifest(escape, (katana) => (katana.contributes.help[0].file = '../../outside.md'))
    expect((await loadError(registry, escape)).message).toContain('文件路径出了包目录')

    const link = copyFixture()
    symlinkSync('/etc/hostname', join(link, 'help', 'leak.md'))
    editManifest(link, (katana) => (katana.contributes.help[0].file = './help/leak.md'))
    expect((await loadError(registry, link)).message).toContain('指到包目录外的符号链接')
  })

  it('两个包登记同一个项 id：后装的被拒，先装的不受影响', async () => {
    const registry = make()
    await registry.load(FIXTURE)
    const other = copyFixture()
    editManifest(other, (katana) => (katana.id = 'other-pack'))
    const error = await loadError(registry, other)
    expect(error.message).toContain('已经由扩展包 demo-pack 登记')
    expect(registry.list().map((s) => s.id)).toEqual(['demo-pack'])
    expect(registry.items('tools')).toHaveLength(1)
  })
})

describe('类别注册表', () => {
  const record = (log: string[], name: string, after?: string[]): PackCategory<string[]> => ({
    name,
    schema: z.array(z.string()),
    ...(after ? { after } : {}),
    load: (value) => {
      log.push(`load ${name}`)
      return { items: value.map((id) => ({ id, data: name })), dispose: () => void log.push(`dispose ${name}`) }
    },
  })

  it('同一个包里按 after 排次序装，卸载时反过来；类别的 dispose 也跑', async () => {
    const log: string[] = []
    const registry = createPackRegistry()
    cleanup.push(() => registry.dispose())
    registry.registerCategory(record(log, 'b', ['a']))
    registry.registerCategory(record(log, 'a'))
    registry.registerCategory(record(log, 'c', ['b']))
    const dir = copyFixture()
    editManifest(dir, (katana) => (katana.contributes = { c: ['x'], b: ['y'], a: ['z'] }))
    await registry.load(dir)
    expect(log).toEqual(['load a', 'load b', 'load c'])
    log.length = 0
    await registry.unload('demo-pack')
    expect(log).toEqual(['dispose c', 'dispose b', 'dispose a'])
  })

  it('类别重名报错；登记的撤销函数能摘掉它', () => {
    const registry = createPackRegistry()
    const undo = registry.registerCategory(record([], 'a'))
    expect(() => registry.registerCategory(record([], 'a'))).toThrow('类别 a 已经登记过')
    void undo()
    expect(registry.categories()).toEqual([])
  })
})

describe('profile 补丁层', () => {
  it('补丁按「类别/项 id」摘行、改字段；dump 写明每行来自哪几层', async () => {
    const registry = make({ profile: 'default' })
    await registry.load(FIXTURE)
    registry.setPatch({
      'tools/demo-tool': { set: { definition: { title: 'Patched' } } },
      'help/intro': { disabled: true },
    })
    expect(registry.get('tools', 'demo-tool')).toMatchObject({
      data: { definition: { title: 'Patched', components: expect.any(Array) } },
      layers: ['pack:demo-pack', 'profile:default', 'patch'],
    })
    expect(registry.get('help', 'intro')).toBeUndefined()
    expect(registry.dump().find((row) => row.category === 'help')).toMatchObject({ disabled: true })
    registry.setPatch({})
    expect(registry.get('help', 'intro')).toBeDefined()
  })
})

describe('开发模式热重载', () => {
  it('改夹具包的工具定义，不重启就生效；写坏清单进入 failed，改好后恢复', async () => {
    const dir = copyFixture()
    const registry = make({ watch: true, debounceMs: 20 })
    await registry.load(dir)
    expect(registry.get('tools', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool' } })

    const tool = join(dir, 'tools', 'demo-tool.json')
    const next = JSON.parse(readFileSync(tool, 'utf8'))
    next.title = 'Demo tool v2'
    writeFileSync(tool, JSON.stringify(next))
    await vi.waitFor(() =>
      expect(registry.get('tools', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool v2' } }),
    )

    writeFileSync(tool, '{ not json')
    await vi.waitFor(() => expect(registry.list()[0]).toMatchObject({ state: 'failed' }))
    expect(registry.items()).toEqual([])
    expect((registry.list()[0] as { error: string }).error).toContain('不是合法的 JSON')

    writeFileSync(tool, JSON.stringify(next))
    await vi.waitFor(() => expect(registry.list()[0]).toMatchObject({ state: 'active' }))
    expect(registry.get('tools', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool v2' } })
  })

  it('reload 手动调用：登记项换成新内容，别的包不受影响', async () => {
    const registry = make()
    const dir = copyFixture()
    await registry.load(dir)
    const tool = join(dir, 'tools', 'demo-tool.json')
    const next = JSON.parse(readFileSync(tool, 'utf8'))
    next.title = 'Manual'
    writeFileSync(tool, JSON.stringify(next))
    await registry.reload('demo-pack')
    expect(registry.get('tools', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Manual' } })
  })
})
