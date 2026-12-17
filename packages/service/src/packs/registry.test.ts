// SPDX-License-Identifier: AGPL-3.0-only
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { z } from 'zod'
import { registerBuiltinCategories } from './categories/index.ts'
import { createPackRegistry, type RegistryOptions } from './registry.ts'
import { createHash } from 'node:crypto'
import { packFiles } from './files.ts'
import { PackError, type LoadContext, type PackCategory, type PackRegistry } from './types.ts'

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
    expect(registry.get('tools', 'demo-pack', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool' } })
    expect(registry.get('datasets', 'demo-pack', 'demo-quotes')?.data).toMatchObject({
      kind: 'source',
      datasets: ['cn.indices'],
    })
    expect(registry.get('help', 'demo-pack', 'intro')?.data).toMatchObject({
      markdown: expect.stringContaining('Demo pack'),
    })
    expect(registry.get('tools', 'demo-pack', 'demo-tool')?.layers).toEqual(['pack:demo-pack'])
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
    const outside = mkdtempSync(join(tmpdir(), 'katana-pack-outside-'))
    cleanup.push(() => rmSync(outside, { recursive: true, force: true }))
    writeFileSync(join(outside, 'secret.md'), '# outside')
    symlinkSync(join(outside, 'secret.md'), join(link, 'help', 'leak.md'))
    editManifest(link, (katana) => (katana.contributes.help[0].file = './help/leak.md'))
    expect((await loadError(registry, link)).message).toContain('指到包目录外的符号链接')
  })

  it('两个包可以各有同名的项：键是（类别、包、项 id），互不影响', async () => {
    const registry = make()
    await registry.load(FIXTURE)
    const other = copyFixture()
    editManifest(other, (katana) => (katana.id = 'other-pack'))
    await registry.load(other)
    expect(
      registry
        .items('tools')
        .map((item) => `${item.pack}/${item.id}`)
        .sort(),
    ).toEqual(['demo-pack/demo-tool', 'other-pack/demo-tool'])
    expect(registry.get('i18n', 'other-pack', 'en:./i18n/en.po')).toBeDefined()
    await registry.unload('other-pack')
    expect(registry.get('tools', 'demo-pack', 'demo-tool')).toBeDefined()
    expect(registry.items('tools', 'other-pack')).toEqual([])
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
      'tools/demo-pack/demo-tool': { set: { definition: { title: 'Patched' } } },
      'help/demo-pack/intro': { disabled: true },
    })
    expect(registry.get('tools', 'demo-pack', 'demo-tool')).toMatchObject({
      data: { definition: { title: 'Patched', components: expect.any(Array) } },
      layers: ['pack:demo-pack', 'profile:default', 'patch'],
    })
    expect(registry.get('help', 'demo-pack', 'intro')).toBeUndefined()
    expect(registry.dump().find((row) => row.category === 'help')).toMatchObject({ disabled: true })
    registry.setPatch({})
    expect(registry.get('help', 'demo-pack', 'intro')).toBeDefined()
  })
})

describe('开发模式热重载', () => {
  it('改夹具包的工具定义，不重启就生效；写坏清单进入 failed，改好后恢复', async () => {
    const dir = copyFixture()
    const registry = make({ watch: true, debounceMs: 20 })
    await registry.load(dir)
    expect(registry.get('tools', 'demo-pack', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Demo tool' } })

    const tool = join(dir, 'tools', 'demo-tool.json')
    const next = JSON.parse(readFileSync(tool, 'utf8'))
    next.title = 'Demo tool v2'
    writeFileSync(tool, JSON.stringify(next))
    await vi.waitFor(() =>
      expect(registry.get('tools', 'demo-pack', 'demo-tool')?.data).toMatchObject({
        definition: { title: 'Demo tool v2' },
      }),
    )

    writeFileSync(tool, '{ not json')
    await vi.waitFor(() => expect(registry.list()[0]).toMatchObject({ state: 'failed' }))
    expect(registry.items()).toEqual([])
    expect((registry.list()[0] as { error: string }).error).toContain('不是合法的 JSON')

    writeFileSync(tool, JSON.stringify(next))
    await vi.waitFor(() => expect(registry.list()[0]).toMatchObject({ state: 'active' }))
    expect(registry.get('tools', 'demo-pack', 'demo-tool')?.data).toMatchObject({
      definition: { title: 'Demo tool v2' },
    })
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
    expect(registry.get('tools', 'demo-pack', 'demo-tool')?.data).toMatchObject({ definition: { title: 'Manual' } })
  })
})

describe('类别拿到的上下文：log、signal、update，文件的 resolve 与 hash', () => {
  function live() {
    const contexts: LoadContext[] = []
    const registry = createPackRegistry()
    cleanup.push(() => registry.dispose())
    const category: PackCategory<string[]> = {
      name: 'live',
      schema: z.array(z.string()),
      load: (value, context) => {
        contexts.push(context)
        return { items: value.map((id) => ({ id, data: { n: 0 } })) }
      },
    }
    registry.registerCategory(category)
    const dir = copyFixture()
    editManifest(dir, (katana) => (katana.contributes = { live: ['a', 'b'] }))
    return { registry, contexts, dir }
  }

  it('update 原子替换本包本类别的项：差集一次换完，监听方只看到一次变化', async () => {
    const { registry, contexts, dir } = live()
    await registry.load(dir)
    const counts: number[] = []
    registry.onChange(() => counts.push(registry.items('live').length))
    contexts[0]!.update([
      { id: 'b', data: { n: 1 } },
      { id: 'c', data: { n: 0 } },
    ])
    expect(counts).toEqual([2])
    expect(
      registry
        .items('live')
        .map((i) => i.id)
        .sort(),
    ).toEqual(['b', 'c'])
    expect(registry.get('live', 'demo-pack', 'b')?.data).toEqual({ n: 1 })
    contexts[0]!.update([
      { id: 'b', data: { n: 1 } },
      { id: 'c', data: { n: 0 } },
    ])
    expect(counts).toEqual([2])
    expect(() =>
      contexts[0]!.update([
        { id: 'x', data: 1 },
        { id: 'x', data: 2 },
      ]),
    ).toThrow('重复')
  })

  it('卸载时 signal 先中止，之后 update 什么都不做；load 返回前 update 缓存、随提交一起进表', async () => {
    const registry = createPackRegistry()
    cleanup.push(() => registry.dispose())
    let early: unknown
    const contexts: LoadContext[] = []
    registry.registerCategory({
      name: 'live',
      schema: z.array(z.string()),
      load: (_value, context) => {
        contexts.push(context)
        try {
          context.update([{ id: 'early', data: 2 }])
        } catch (error) {
          early = error
        }
        return { items: [{ id: 'a', data: 1 }] }
      },
    })
    const dir = copyFixture()
    editManifest(dir, (katana) => (katana.contributes = { live: ['a'] }))
    await registry.load(dir)
    expect(early).toBeUndefined()
    expect(registry.items().map((item) => item.id)).toEqual(['early'])
    expect(contexts[0]!.signal.aborted).toBe(false)
    await registry.unload('demo-pack')
    expect(contexts[0]!.signal.aborted).toBe(true)
    contexts[0]!.update([{ id: 'zombie', data: 1 }])
    expect(registry.items()).toEqual([])
  })

  it('热重载是原子的：监听方只看到一次变化，读到的项数从没有过 0', async () => {
    const registry = make()
    const dir = copyFixture()
    await registry.load(dir)
    const total = registry.items().length
    const seen: number[] = []
    registry.onChange(() => seen.push(registry.items().length))
    await registry.reload('demo-pack')
    expect(seen).toEqual([total])
  })

  it('PackFiles.resolve 给包内绝对路径、越界拒绝；hash 是内容的 sha256', async () => {
    const files = packFiles(FIXTURE)
    expect(await files.resolve('./help/intro.md')).toBe(join(FIXTURE, 'help', 'intro.md'))
    await expect(files.resolve('../x')).rejects.toThrow('出了包目录')
    expect(await files.hash('./help/intro.md')).toBe(
      createHash('sha256')
        .update(readFileSync(join(FIXTURE, 'help', 'intro.md')))
        .digest('hex'),
    )
  })
})

describe('撤销链：一个 dispose 抛错不截断，登记表照样清空', () => {
  function withDispose(failing: Set<string>, log: string[]) {
    const registry = createPackRegistry({
      log: { info: () => undefined, warn: () => undefined, error: (m) => void log.push(m) },
    })
    cleanup.push(() => registry.dispose().catch(() => undefined))
    for (const name of ['early', 'late'])
      registry.registerCategory({
        name,
        schema: z.array(z.string()),
        ...(name === 'late' ? { after: ['early'] } : {}),
        load: (value) => ({
          items: value.map((id) => ({ id, data: name })),
          dispose: () => {
            log.push(`dispose ${name}`)
            if (failing.has(name)) throw new Error(`${name} 的 dispose 坏了`)
          },
        }),
      })
    registry.registerCategory({
      name: 'broken',
      schema: z.array(z.string()),
      after: ['early', 'late'],
      load: () => {
        throw new Error('broken 装不上')
      },
    })
    return registry
  }

  it('卸载时后装的类别 dispose 抛错：先装的类别照样撤销，登记表为空，错误汇总抛出，包能再装', async () => {
    const log: string[] = []
    const registry = withDispose(new Set(['late']), log)
    const dir = copyFixture()
    editManifest(dir, (katana) => (katana.contributes = { early: ['a'], late: ['b'] }))
    await registry.load(dir)
    await expect(registry.unload('demo-pack')).rejects.toThrow('late 的 dispose 坏了')
    expect(log.filter((line) => line.startsWith('dispose'))).toEqual(['dispose late', 'dispose early'])
    expect(registry.items()).toEqual([])
    expect(registry.list()).toEqual([])
    await expect(registry.load(dir)).resolves.toMatchObject({ state: 'active' })
  })

  it('装载失败回滚时前一个类别的 dispose 抛错：登记表仍为空，错误里写明回滚也出了错', async () => {
    const log: string[] = []
    const registry = withDispose(new Set(['early']), log)
    const dir = copyFixture()
    editManifest(dir, (katana) => (katana.contributes = { early: ['a'], broken: ['x'] }))
    const error = await loadError(registry, dir)
    expect(error.message).toContain('broken 装不上')
    expect(error.message).toContain('回滚时还有 1 处撤销失败')
    expect(error.message).toContain('early 的 dispose 坏了')
    expect(registry.items()).toEqual([])
    expect(registry.list()).toEqual([])
  })
})

describe('读文件与域名的边界', () => {
  it('超限的文件先 stat 就拒：3 GiB 的稀疏文件立刻被拒，不读；目录也不是文件', async () => {
    const dir = copyFixture()
    writeFileSync(join(dir, 'help', 'big.md'), '')
    truncateSync(join(dir, 'help', 'big.md'), 3 * 1024 ** 3)
    const files = packFiles(dir)
    const before = process.memoryUsage().rss
    await expect(files.readText('./help/big.md')).rejects.toThrow('文件太大')
    expect(process.memoryUsage().rss - before).toBeLessThan(256 * 1024 ** 2)
    await expect(files.readText('./help')).rejects.toThrow('不是普通文件')
  })

  it('包里名为「..help」的文件合法，「..」才是上一级', async () => {
    const dir = copyFixture()
    mkdirSync(join(dir, '..help'))
    writeFileSync(join(dir, '..help', 'a.md'), '# ok')
    expect(await packFiles(dir).readText('./..help/a.md')).toBe('# ok')
    await expect(packFiles(dir).readText('../x.md')).rejects.toThrow('出了包目录')
  })

  it('通配域名不能落在公共后缀上：*.co.uk、*.github.io 被拒，*.example.com 放行', async () => {
    const registry = make()
    for (const bad of ['*.co.uk', '*.github.io', '*.com']) {
      const dir = copyFixture()
      editManifest(dir, (katana) => (katana.permissions.network = [bad]))
      const error = await loadError(registry, dir)
      expect(error.problems.join('\n')).toContain('通配域名的主体不能是公共后缀')
    }
    const ok = copyFixture()
    editManifest(ok, (katana) => (katana.permissions.network = ['*.example.com']))
    await expect(registry.load(ok)).resolves.toMatchObject({ state: 'active' })
  })

  it('热重载失败进 failed 后再装同 id 的另一个目录：旧监听关掉，不泄漏句柄', async () => {
    const count = () => process.getActiveResourcesInfo().filter((name) => name === 'FSEventWrap').length
    const baseline = count()
    const registry = createPackRegistry({ watch: true, debounceMs: 10 })
    registerBuiltinCategories(registry)
    const dir = copyFixture()
    await registry.load(dir)
    writeFileSync(join(dir, 'tools', 'demo-tool.json'), '{ bad')
    await vi.waitFor(() => expect(registry.list()[0]).toMatchObject({ state: 'failed' }))
    const other = copyFixture()
    await registry.load(other)
    expect(registry.list()[0]).toMatchObject({ state: 'active', dir: other })
    await registry.dispose()
    // 关监听的句柄下一轮事件循环才真正释放，所以等它降回去；漏关的永远降不回去。
    await vi.waitFor(() => expect(count()).toBe(baseline))
  })
})

describe('清单 JSON Schema', () => {
  it('由 zod 生成：api 是 "1"，contributes 列出每个已登记类别；仓库里提交的那份与它一致（改了类别要重新生成）', () => {
    const registry = make()
    const schema = registry.jsonSchema() as {
      properties: { api: { const: string }; contributes: { properties: Record<string, unknown> } }
    }
    expect(schema.properties.api.const).toBe('1')
    expect(Object.keys(schema.properties.contributes.properties)).toEqual([
      'boards',
      'datasets',
      'help',
      'i18n',
      'palettes',
      'scripts',
      'tools',
    ])
    const committed = JSON.parse(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'katana-pack.schema.json'), 'utf8'),
    )
    expect(committed).toEqual(JSON.parse(JSON.stringify(schema)))
  })
})
