// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
