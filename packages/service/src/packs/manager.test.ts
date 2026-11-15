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
import { createPackManager } from './manager.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'demo-pack')
const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'katana-packs-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function rig() {
  const root = join(tmp(), 'packs')
  const registry = createDefaultPackRegistry({ profile: 'default' })
  cleanup.push(() => registry.dispose())
  return { root, registry, manager: createPackManager({ root, registry }) }
}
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
  it('add 经 pnpm 装、列权限、确认后登记；list、--dump 看得到；重启后 start 恢复；remove 什么都不留', async () => {
    const { root, registry, manager } = rig()
    const asked: unknown[] = []
    const result = await manager.add(copyFixture(), async (inspection) => {
      asked.push(inspection)
      return true
    })
    expect(result).toMatchObject({ installed: true, name: '@katana-fixture/demo-pack' })
    expect(asked[0]).toMatchObject({ id: 'demo-pack', permissions: { network: ['api.example.com'], runner: [] } })
    expect(registry.items('tools')).toHaveLength(1)
    expect(await manager.installed()).toEqual(['@katana-fixture/demo-pack'])
    expect(await manager.dump()).toContain('tools/demo-pack/demo-tool')

    // 重启：新的注册表按 profile 装回来
    const restarted = createDefaultPackRegistry({ profile: 'default' })
    cleanup.push(() => restarted.dispose())
    expect(await createPackManager({ root, registry: restarted }).start()).toEqual([])
    expect(restarted.items().length).toBe(registry.items().length)

    await manager.remove('@katana-fixture/demo-pack')
    expect(registry.items()).toEqual([])
    expect(registry.list()).toEqual([])
    expect(await manager.installed()).toEqual([])
    expect(existsSync(join(root, 'node_modules', '@katana-fixture', 'demo-pack'))).toBe(false)
  })

  it('人没确认：不登记，pnpm 装进去的也撤掉', async () => {
    const { root, registry, manager } = rig()
    expect(await manager.add(copyFixture(), async () => false)).toEqual({ installed: false })
    expect(registry.items()).toEqual([])
    expect(await manager.installed()).toEqual([])
    expect(existsSync(join(root, 'node_modules', '@katana-fixture'))).toBe(false)
  })

  it('清单不合格：给错误，也不留下装进去的包', async () => {
    const { root, manager } = rig()
    const dir = copyFixture()
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    pkg.katana.contributes.runners = []
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    await expect(manager.add(dir, async () => true)).rejects.toThrow('未知类别：runners')
    expect(existsSync(join(root, 'node_modules', '@katana-fixture'))).toBe(false)
    expect(await manager.installed()).toEqual([])
  })

  it('补丁文件：按行改配置；写错的补丁行在 --dump 里点名；补丁文件写坏时给错误', async () => {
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
  })

  it('命令行：add 不加 --yes 又没有终端就不装；加了才装；list 与 --dump 能跑', async () => {
    const dataDir = tmp()
    const lines: string[] = []
    const out = (text: string) => void lines.push(text)
    const dir = copyFixture()
    expect(await main(['packs', 'add', dir, '--data-dir', dataDir], out)).toBe(1)
    expect(lines.join('\n')).toContain('要连的网络域名：api.example.com')
    expect(await main(['packs', 'add', dir, '--yes', '--data-dir', dataDir], out)).toBe(0)
    lines.length = 0
    expect(await main(['packs', 'list', '--data-dir', dataDir], out)).toBe(0)
    expect(lines).toEqual(['@katana-fixture/demo-pack'])
    lines.length = 0
    expect(await main(['packs', '--dump', '--data-dir', dataDir], out)).toBe(0)
    expect(lines.join('\n')).toContain('help/demo-pack/intro')
    expect(await main(['packs', 'remove', '@katana-fixture/demo-pack', '--data-dir', dataDir], out)).toBe(0)
    expect(await main(['bogus'], out)).toBe(2)
  })
})
