// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { describePermissions } from '../packs/cli.ts'
import { createPackRegistry } from '../packs/registry.ts'
import { widgetsCategory, type WidgetItem } from './category.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function pack(widgets: unknown, network: string[] = []) {
  const dir = await mkdtemp(join(tmpdir(), 'katana-widgets-'))
  dirs.push(dir)
  await mkdir(join(dir, 'dist'))
  await writeFile(join(dir, 'dist', 'a.js'), 'console.log(1)')
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'w-pack',
      version: '1.0.0',
      katana: {
        id: 'w-pack',
        version: '1.0.0',
        api: '1',
        markets: [],
        permissions: { network, runner: [] },
        contributes: { widgets },
      },
    }),
  )
  return dir
}

const good = [{ id: 'movers', name: 'Movers', entry: 'dist/a.js' }]

describe('widgets 类别', () => {
  it('登记部件：带入口哈希与包声明的联网域名', async () => {
    const registry = createPackRegistry()
    registry.registerCategory(widgetsCategory)
    await registry.load(await pack(good, ['api.example.com']), {
      confirmed: { network: ['api.example.com'], runner: [] },
    })
    const row = registry.get('widgets', 'w-pack', 'movers')
    const data = row?.data as WidgetItem
    expect(data.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(data.network).toEqual(['api.example.com'])
    expect(data.entry).toBe('dist/a.js')
  })

  it('入口文件不存在：包装不上，不留半个包', async () => {
    const registry = createPackRegistry()
    registry.registerCategory(widgetsCategory)
    await expect(registry.load(await pack([{ id: 'x', name: 'X', entry: 'dist/none.js' }]))).rejects.toThrow()
    expect(registry.items('widgets')).toEqual([])
  })

  it('入口写到包外或不是 .js：清单不合格', async () => {
    const registry = createPackRegistry()
    registry.registerCategory(widgetsCategory)
    for (const entry of ['../a.js', '/etc/a.js', 'dist/a.html'])
      await expect(registry.load(await pack([{ id: 'x', name: 'X', entry }]))).rejects.toThrow()
  })

  it('装之前给人看的权限里写明：部件读得到的数据，浏览器无法完全阻止它带出本机', async () => {
    const registry = createPackRegistry()
    registry.registerCategory(widgetsCategory)
    const inspection = await registry.inspect(await pack(good, ['api.example.com']))
    const text = describePermissions(inspection)
    expect(text).toContain('前端代码部件')
    expect(text).toContain('无法完全阻止它把这些数据带出本机')
    expect(text).not.toContain('拦住了')
  })
})
