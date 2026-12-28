// SPDX-License-Identifier: AGPL-3.0-only
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createPackAdmin, PackGoneError, type PackAdmin } from './admin.ts'
import type { PackManager } from './manager.ts'

// 装的两步（先交权限、人确认才装）的边角：没答复的安装被新的取代、过期的 id 回 410 一类的错、变更唤醒长轮询（#2087 审阅 3、9）。
const inspection = {
  id: 'demo',
  version: '1.0.0',
  markets: [],
  permissions: { network: [], runner: [] },
  contributes: {},
}
const fakeManager = (): PackManager => ({
  start: async () => [],
  add: async (_spec, confirm) =>
    (await confirm(inspection as never))
      ? { installed: true, inspection: inspection as never, name: 'demo' }
      : { installed: false },
  remove: async () => undefined,
  confirm: async () => ({ confirmed: false }),
  applyPatch: async () => undefined,
  list: async () => [],
  dump: async () => '',
})

let admin: PackAdmin | null = null
let root = ''
afterEach(async () => {
  await admin?.close()
  admin = null
  if (root) rmSync(root, { recursive: true, force: true })
})
const make = () => {
  root = mkdtempSync(join(tmpdir(), 'katana-admin-'))
  admin = createPackAdmin({ root, manager: () => fakeManager() })
  return admin
}

describe('扩展包管理口', () => {
  it('没答复的安装被新的 add 取代；旧的 id 之后回「找不到」（410），新的能确认', async () => {
    const a = make()
    const first = await a.add('/x/one')
    const second = await a.add('/x/two')
    await expect(a.decide(first.id, true)).rejects.toBeInstanceOf(PackGoneError)
    await expect(a.decide(second.id, true)).resolves.toMatchObject({ installed: true })
  })

  it('过期或没有的 id：PackGoneError，不是 busy', async () => {
    const a = make()
    await expect(a.decide('add-nope', true)).rejects.toBeInstanceOf(PackGoneError)
  })

  it('等着的长轮询：wait 给 0 立即回（不是等满 25 秒）', async () => {
    const a = make()
    const view = await a.view()
    const started = Date.now()
    await a.wait(view.revision, 0)
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

// 启停（#2783，TSP U02）：用内置包目录里放一份演示包（fixtures/demo-pack）走真的装载，停用就卸下、记住、重启也不装；启用再装；
// 装载失败的自动算停用并写原因，改好了打开开关就装上。
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'demo-pack')
describe('扩展包启停', () => {
  let dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
    dirs = []
  })
  const rig = () => {
    const base = mkdtempSync(join(tmpdir(), 'katana-onoff-'))
    dirs.push(base)
    const builtinDir = join(base, 'builtin')
    mkdirSync(builtinDir)
    cpSync(FIXTURE, join(builtinDir, 'demo-pack'), { recursive: true })
    const packRoot = join(base, 'packs')
    mkdirSync(packRoot)
    let clock = 1_000
    const open = async () => {
      const made = createPackAdmin({ root: packRoot, builtinDir, manager: () => fakeManager(), now: () => clock })
      await made.start()
      return made
    }
    return { builtinDir, packRoot, open, tick: (at: number) => (clock = at) }
  }
  const entry = async (a: PackAdmin) => (await a.view()).packs.find((pack) => pack.id === 'demo-pack')

  it('停用：卸下、它登记的项不在了、写停用时刻；重启也不装；启用再装回来', async () => {
    const { packRoot, open, tick } = rig()
    let a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'active', builtin: true, disabledAt: null })
    expect((await a.view()).items.tools?.some((item) => item.pack === 'demo-pack')).toBe(true)
    tick(5_000)
    await a.setEnabled('demo-pack', false)
    expect(await entry(a)).toMatchObject({ state: 'disabled', version: '1.0.0', disabledAt: 5_000, error: null })
    expect(
      Object.values((await a.view()).items)
        .flat()
        .some((item) => item.pack === 'demo-pack'),
    ).toBe(false)
    expect(JSON.parse(readFileSync(join(packRoot, 'disabled.json'), 'utf8'))).toEqual({
      packs: { 'demo-pack': { at: 5_000 } },
    })

    await a.close()
    a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'disabled', disabledAt: 5_000 })
    expect(a.registry.list().some((status) => status.id === 'demo-pack')).toBe(false)

    await a.setEnabled('demo-pack', true)
    expect(await entry(a)).toMatchObject({ state: 'active', disabledAt: null })
    expect((await a.view()).items.tools?.some((item) => item.pack === 'demo-pack')).toBe(true)
    expect(JSON.parse(readFileSync(join(packRoot, 'disabled.json'), 'utf8'))).toEqual({ packs: {} })
  })

  it('符号链接装的包停用后再卸：列表与停用记录都清掉', async () => {
    const { packRoot } = rig()
    const store = join(dirname(packRoot), 'store', 'demo-pack')
    const link = join(packRoot, 'node_modules', 'demo-pack')
    cpSync(FIXTURE, store, { recursive: true })
    mkdirSync(dirname(link))
    symlinkSync(store, link, 'dir')
    const a = createPackAdmin({
      root: packRoot,
      manager: (registry) => ({
        ...fakeManager(),
        start: async () => {
          await registry.load(realpathSync(link))
          return []
        },
        remove: async () => rmSync(link),
      }),
    })
    admin = a
    await a.start()
    await a.setEnabled('demo-pack', false)
    expect(await entry(a)).toMatchObject({ state: 'disabled' })
    await a.remove('demo-pack')
    expect(await entry(a)).toBeUndefined()
    expect(JSON.parse(readFileSync(join(packRoot, 'disabled.json'), 'utf8'))).toEqual({ packs: {} })
  })

  it('装载失败的自动停用并写原因；改好清单后打开开关就装上', async () => {
    const { builtinDir, open } = rig()
    const manifest = join(builtinDir, 'demo-pack', 'package.json')
    const good = readFileSync(manifest, 'utf8')
    const pkg = JSON.parse(good) as { katana: { contributes: { tools: { file: string }[] } } }
    pkg.katana.contributes.tools[0]!.file = './tools/missing.json'
    writeFileSync(manifest, JSON.stringify(pkg))
    const a = await open()
    admin = a
    const failed = await entry(a)
    expect(failed).toMatchObject({ state: 'failed', version: '1.0.0', disabledAt: null })
    expect(failed?.error).toBeTruthy()
    // 没改好就开：还是装载失败，原因照写。
    await a.setEnabled('demo-pack', true)
    expect(await entry(a)).toMatchObject({ state: 'failed' })
    writeFileSync(manifest, good)
    await a.setEnabled('demo-pack', true)
    expect(await entry(a)).toMatchObject({ state: 'active', error: null })
  })

  // 停用记录写不下去：内存与登记项都不能先改，否则同一请求重试会直接返回成功、重启后又装回来。
  const blockWrite = (packRoot: string) => mkdirSync(join(packRoot, 'disabled.json.tmp'))
  const unblockWrite = (packRoot: string) => rmSync(join(packRoot, 'disabled.json.tmp'), { recursive: true })
  const toolThere = async (a: PackAdmin) => (await a.view()).items.tools?.some((item) => item.pack === 'demo-pack')

  it('停用时记录写盘失败：还是装着的；重试成功后重启仍停用', async () => {
    const { packRoot, open } = rig()
    let a = await open()
    admin = a
    blockWrite(packRoot)
    await expect(a.setEnabled('demo-pack', false)).rejects.toThrow()
    expect(await entry(a)).toMatchObject({ state: 'active' })
    expect(await toolThere(a)).toBe(true)
    unblockWrite(packRoot)
    await a.setEnabled('demo-pack', false)
    await a.close()
    a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'disabled' })
    expect(await toolThere(a)).toBeFalsy()
  })

  it('启用时记录写盘失败：还是停用的；重试成功后重启仍启用', async () => {
    const { packRoot, open } = rig()
    let a = await open()
    admin = a
    await a.setEnabled('demo-pack', false)
    blockWrite(packRoot)
    await expect(a.setEnabled('demo-pack', true)).rejects.toThrow()
    expect(await entry(a)).toMatchObject({ state: 'disabled' })
    expect(await toolThere(a)).toBeFalsy()
    unblockWrite(packRoot)
    await a.setEnabled('demo-pack', true)
    await a.close()
    a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'active' })
    expect(await toolThere(a)).toBe(true)
  })

  it.each([
    ['半截 JSON', '{'],
    ['没有 packs', '{}'],
    ['packs 不是对象', '{"packs":[]}'],
    ['条目缺停用时刻', '{"packs":{"demo-pack":{}}}'],
    ['包 ID 坏了一个字节', '{"packs":{"demo\ufffdpack":{"at":1}}}'],
  ])('停用记录读坏了（%s）：不装任何包、写明原因、开关不改记录；修好重启后照记录来', async (_name, text) => {
    const { packRoot, open } = rig()
    const record = join(packRoot, 'disabled.json')
    writeFileSync(record, text)
    let a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'failed', error: expect.stringContaining('disabled.json') })
    expect(await toolThere(a)).toBeFalsy()
    await expect(a.setEnabled('demo-pack', true)).rejects.toThrow('disabled.json')
    await expect(a.setEnabled('demo-pack', false)).rejects.toThrow('disabled.json')
    expect(readFileSync(record, 'utf8')).toBe(text)
    await a.close()
    writeFileSync(record, JSON.stringify({ packs: { 'demo-pack': { at: 7 } } }))
    a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'disabled', disabledAt: 7 })
  })

  it('停用记录读不了（不是「没有这个文件」）：同样不装', async () => {
    const { packRoot, open } = rig()
    mkdirSync(join(packRoot, 'disabled.json'))
    const a = await open()
    admin = a
    expect(await entry(a)).toMatchObject({ state: 'failed' })
    expect(await toolThere(a)).toBeFalsy()
  })

  it('没有数据目录时也能停用（只记在这次运行里）；没有的包报错', async () => {
    const { builtinDir } = rig()
    const a = createPackAdmin({ builtinDir })
    admin = a
    await a.start()
    await a.setEnabled('demo-pack', false)
    expect(await entry(a)).toMatchObject({ state: 'disabled' })
    await expect(a.setEnabled('nope', false)).rejects.toThrow('没有扩展包 nope')
    expect(existsSync(join(builtinDir, 'disabled.json'))).toBe(false)
  })
})
