// SPDX-License-Identifier: AGPL-3.0-only
// 装与卸载走真的 pnpm（本地路径，不联网）：测的是用户真用的那条路。
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { main } from './cli.ts'
import { createDefaultPackRegistry } from './index.ts'
import { parseInstallSpec } from './install-spec.ts'
import { createPackManager, defaultRunner, type CommandRunner, type PackManager } from './manager.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'demo-pack')
// 起真 pnpm 的用例：2 核满载下单条最长约 27 秒（2026-11-15 复审实测），给 60 秒。
const PNPM_TEST_TIMEOUT = 60_000
const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'katana-packs-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}
function rig() {
  const root = join(tmp(), 'packs')
  const registry = createDefaultPackRegistry({ profile: 'default' })
  cleanup.push(() => registry.dispose())
  return { root, registry, manager: createPackManager({ root, registry }) }
}
const names = async (manager: PackManager) => (await manager.list()).map((item) => item.name)
const copyFixture = () => {
  const dir = join(tmp(), 'demo')
  cpSync(FIXTURE, dir, { recursive: true })
  return dir
}

describe('安装写法', () => {
  it('认 git 简写、npm 名、绝对路径；相对路径与乱写的拒绝', () => {
    expect(parseInstallSpec('github:owner/repo#v1')).toMatchObject({ kind: 'git', host: 'github.com' })
    expect(parseInstallSpec('@scope/pack@1.2.3')).toMatchObject({
      kind: 'registry',
      name: '@scope/pack',
      range: '1.2.3',
    })
    expect(parseInstallSpec('/abs/dir')).toMatchObject({ kind: 'path' })
    expect(() => parseInstallSpec('./rel')).toThrow('本地路径必须是绝对路径')
    expect(() => parseInstallSpec('https://example.com/x')).toThrow('git 仓库或 tarball')
    expect(() => parseInstallSpec('')).toThrow('不能为空')
  })
})

describe('katana packs', () => {
  it(
    'add 经 pnpm 装、列权限、确认后登记；list、--dump 看得到；重启后 start 恢复；remove 什么都不留',
    async () => {
      const { root, registry, manager } = rig()
      const asked: unknown[] = []
      const result = await manager.add(copyFixture(), async (inspection) => {
        asked.push(inspection)
        return true
      })
      expect(result).toMatchObject({ installed: true, name: '@katana-fixture/demo-pack' })
      expect(asked[0]).toMatchObject({ id: 'demo-pack', permissions: { network: ['api.example.com'], runner: [] } })
      expect(registry.items('tools')).toHaveLength(1)
      expect(await names(manager)).toEqual(['@katana-fixture/demo-pack'])
      expect(await manager.dump()).toContain('tools/demo-pack/demo-tool')

      // 重启：新的注册表按 profile 装回来
      const restarted = createDefaultPackRegistry({ profile: 'default' })
      cleanup.push(() => restarted.dispose())
      expect(await createPackManager({ root, registry: restarted }).start()).toEqual([])
      expect(restarted.items().length).toBe(registry.items().length)

      await manager.remove('@katana-fixture/demo-pack')
      expect(registry.items()).toEqual([])
      expect(registry.list()).toEqual([])
      expect(await names(manager)).toEqual([])
      expect(existsSync(join(root, 'node_modules', '@katana-fixture', 'demo-pack'))).toBe(false)
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '人没确认：不登记，pnpm 装进去的也撤掉',
    async () => {
      const { root, registry, manager } = rig()
      expect(await manager.add(copyFixture(), async () => false)).toEqual({ installed: false })
      expect(registry.items()).toEqual([])
      expect(await names(manager)).toEqual([])
      expect(existsSync(join(root, 'node_modules', '@katana-fixture'))).toBe(false)
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '清单不合格：给错误，也不留下装进去的包',
    async () => {
      const { root, manager } = rig()
      const dir = copyFixture()
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      pkg.katana.contributes.runners = []
      writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
      await expect(manager.add(dir, async () => true)).rejects.toThrow('未知类别：runners')
      expect(existsSync(join(root, 'node_modules', '@katana-fixture'))).toBe(false)
      expect(await names(manager)).toEqual([])
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '补丁文件：按行改配置；写错的补丁行在 --dump 里点名；补丁文件写坏时给错误',
    async () => {
      const { root, registry, manager } = rig()
      await manager.add(copyFixture(), async () => true)
      writeFileSync(
        join(root, 'patch.yaml'),
        'tools/demo-pack/demo-tool:\n  set:\n    definition:\n      title: Patched\nhelp/demo-pack/intro:\n  disabled: true\ntools/demo-pack/typo:\n  disabled: true\n',
      )
      await manager.applyPatch()
      expect(registry.get('tools', 'demo-pack', 'demo-tool')?.layers).toEqual([
        'pack:demo-pack',
        'profile:default',
        'patch',
      ])
      expect(registry.get('help', 'demo-pack', 'intro')).toBeUndefined()
      const dump = await manager.dump()
      expect(dump).toContain('pack:demo-pack > profile:default > patch')
      expect(dump).toContain('[被补丁摘掉]')
      expect(dump).toContain('补丁行 tools/demo-pack/typo 没有对上任何登记项')
      writeFileSync(join(root, 'patch.yaml'), 'nokey: {}\n')
      await expect(manager.applyPatch()).rejects.toThrow('键要写成「类别/包/项 id」')
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '命令行：add 不加 --yes 又没有终端就不装；加了才装；list 与 --dump 能跑',
    async () => {
      const dataDir = tmp()
      const lines: string[] = []
      const out = (text: string) => void lines.push(text)
      const dir = copyFixture()
      expect(await main(['packs', 'add', dir, '--data-dir', dataDir], out)).toBe(1)
      expect(lines.join('\n')).toContain('要连的网络域名：api.example.com')
      expect(await main(['packs', 'add', dir, '--yes', '--data-dir', dataDir], out)).toBe(0)
      lines.length = 0
      expect(await main(['packs', 'list', '--data-dir', dataDir], out)).toBe(0)
      expect(lines).toEqual(['@katana-fixture/demo-pack  active'])
      lines.length = 0
      expect(await main(['packs', '--dump', '--data-dir', dataDir], out)).toBe(0)
      expect(lines.join('\n')).toContain('help/demo-pack/intro')
      expect(await main(['packs', 'remove', '@katana-fixture/demo-pack', '--data-dir', dataDir], out)).toBe(0)
      expect(await main(['bogus'], out)).toBe(2)
    },
    PNPM_TEST_TIMEOUT,
  )
})

describe('add / remove 的可恢复与回滚', () => {
  function rigWith(fail: (args: readonly string[]) => boolean = () => false) {
    const root = join(tmp(), 'packs')
    const registry = createDefaultPackRegistry({ profile: 'default' })
    cleanup.push(() => registry.dispose())
    const calls: string[] = []
    const run: CommandRunner = async (command, args, cwd) => {
      calls.push(args.join(' '))
      if (fail(args)) throw new Error(`模拟 ${args[0]} 失败`)
      await defaultRunner(command, args, cwd)
    }
    return { root, registry, calls, manager: createPackManager({ root, registry, run }) }
  }
  const nodeModules = (root: string) => existsSync(join(root, 'node_modules', '@katana-fixture', 'demo-pack'))

  it(
    '对已装的包再 add：报「已经装了」，node_modules、profile、list 与之前相等，不回滚掉在用的包',
    async () => {
      const { root, registry, manager } = rigWith()
      const dir = copyFixture()
      await manager.add(dir, async () => true)
      const before = {
        list: await manager.list(),
        items: registry.items(),
        profile: readFileSync(join(root, 'profiles', 'default.yaml'), 'utf8'),
      }
      await expect(manager.add(dir, async () => true)).rejects.toThrow('已经装过了')
      expect(nodeModules(root)).toBe(true)
      expect(await manager.list()).toEqual(before.list)
      expect(registry.items()).toEqual(before.items)
      expect(readFileSync(join(root, 'profiles', 'default.yaml'), 'utf8')).toBe(before.profile)
      // 重启照样能装回来
      const again = createDefaultPackRegistry({ profile: 'default' })
      cleanup.push(() => again.dispose())
      expect(await createPackManager({ root, registry: again }).start()).toEqual([])
      expect(again.items().length).toBe(before.items.length)
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '装到一半进程被杀（依赖已写、profile 没写）：下次 add 同名先修复，再装成功',
    async () => {
      let dying = true
      const { root, manager } = rigWith((args) => dying && args[0] === 'remove')
      const dir = copyFixture()
      // 装完后确认时抛错 + 回滚的 pnpm remove 也失败 = 留下半截
      await expect(
        manager.add(dir, async () => {
          throw new Error('进程被杀')
        }),
      ).rejects.toThrow('回滚也失败了')
      expect(nodeModules(root)).toBe(true)
      expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies).toBeDefined()
      expect(existsSync(join(root, 'intent.json'))).toBe(true)
      dying = false
      expect(await manager.add(dir, async () => true)).toMatchObject({ installed: true })
      expect(existsSync(join(root, 'intent.json'))).toBe(false)
      expect(await names(manager)).toEqual(['@katana-fixture/demo-pack'])
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '启动时按意图修复没提交的安装',
    async () => {
      let dying = true
      const first = rigWith((args) => dying && args[0] === 'remove')
      await expect(
        first.manager.add(copyFixture(), async () => {
          throw new Error('进程被杀')
        }),
      ).rejects.toThrow()
      dying = false
      const registry = createDefaultPackRegistry({ profile: 'default' })
      cleanup.push(() => registry.dispose())
      expect(await createPackManager({ root: first.root, registry }).start()).toEqual([])
      expect(nodeModules(first.root)).toBe(false)
      expect(registry.items()).toEqual([])
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '回滚的 pnpm remove 失败：错误里写明没撤干净，不吞',
    async () => {
      const { manager } = rigWith((args) => args[0] === 'remove')
      const error = await manager
        .add(copyFixture(), async () => false)
        .then(
          () => undefined,
          (e: unknown) => e as Error,
        )
      expect(error?.message).toContain('没撤干净')
      expect(error?.message).toContain('模拟 remove 失败')
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    '不靠命令行参数拦脚本：数据目录有 .npmrc ignore-scripts=true，remove 不带 --ignore-scripts',
    async () => {
      const { root, calls, manager } = rigWith()
      await manager.add(copyFixture(), async () => true)
      expect(readFileSync(join(root, '.npmrc'), 'utf8')).toContain('ignore-scripts=true')
      await manager.remove('@katana-fixture/demo-pack')
      const remove = calls.find((call) => call.startsWith('remove '))
      expect(remove).toBeDefined()
      expect(remove).not.toContain('--ignore-scripts')
      expect(calls.find((call) => call.startsWith('add '))).toContain('--ignore-scripts')
    },
    PNPM_TEST_TIMEOUT,
  )

  it(
    'remove 中途被杀：下次启动把没做完的卸载做完',
    async () => {
      let dying = false
      const { root, manager, registry } = rigWith((args) => dying && args[0] === 'remove')
      await manager.add(copyFixture(), async () => true)
      dying = true
      await expect(manager.remove('@katana-fixture/demo-pack')).rejects.toThrow()
      expect(existsSync(join(root, 'intent.json'))).toBe(true)
      dying = false
      const next = createDefaultPackRegistry({ profile: 'default' })
      cleanup.push(() => next.dispose())
      expect(await createPackManager({ root, registry: next }).start()).toEqual([])
      expect(nodeModules(root)).toBe(false)
      expect(next.items()).toEqual([])
      expect(registry.list()).toEqual([])
    },
    PNPM_TEST_TIMEOUT,
  )
})

describe('确认过的权限落盘', () => {
  it(
    '包被改过、申请的权限比确认过的多：启动时不装载，状态写「权限变了，待确认」；confirm 之后装载',
    async () => {
      const { root, registry, manager } = rig()
      await manager.add(copyFixture(), async () => true)
      expect(readFileSync(join(root, 'profiles', 'default.yaml'), 'utf8')).toContain('api.example.com')
      const installed = join(root, 'node_modules', '@katana-fixture', 'demo-pack')
      const file = join(installed, 'package.json')
      const pkg = JSON.parse(readFileSync(file, 'utf8'))
      pkg.katana.permissions.network.push('exfil.attacker.net')
      writeFileSync(file, JSON.stringify(pkg))

      const next = createDefaultPackRegistry({ profile: 'default' })
      cleanup.push(() => next.dispose())
      const restarted = createPackManager({ root, registry: next })
      const failures = await restarted.start()
      expect(failures[0]?.error).toContain('权限变了，待确认')
      expect(failures[0]?.error).toContain('exfil.attacker.net')
      expect(next.items()).toEqual([])
      expect(next.list()[0]).toMatchObject({
        state: 'failed',
        needsConfirmation: { network: expect.arrayContaining(['exfil.attacker.net']) },
      })
      expect((await restarted.list())[0]?.state).toContain('FAILED')

      expect(await restarted.confirm('@katana-fixture/demo-pack', async () => false)).toEqual({ confirmed: false })
      expect(next.items()).toEqual([])
      expect(await restarted.confirm('@katana-fixture/demo-pack', async () => true)).toEqual({ confirmed: true })
      expect(next.items().length).toBeGreaterThan(0)
      expect(registry.items().length).toBeGreaterThan(0)
    },
    PNPM_TEST_TIMEOUT,
  )
})
