// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { scriptFingerprint } from '../analysis/script/library'
import { createConsoleController, PREFS_STORAGE_KEY } from './store'
import { removeScript } from '../panels/kit/ScriptImports'
import type { ActionResult } from '../panels/kit/types'

beforeAll(() => activateLocale('zh-CN'))

function library() {
  const original = { id: 'abc', name: '策略', script: 'O', language: 'pine' }
  const data = new Map([[PREFS_STORAGE_KEY, JSON.stringify({ scripts: [original] })]])
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
  const load = () => createConsoleController(storage)
  return { storage, load, original }
}

it('两窗交错写同一版本，保留原稿和后写者的冲突副本', async () => {
  const { storage, load, original } = library()
  const a = load()
  const b = load()
  const edit = { type: 'edit', id: original.id, previous: 'O' } as const
  let second: Promise<ActionResult> | undefined
  const write = storage.setItem
  storage.setItem = (key, value) => {
    storage.setItem = write
    second = Promise.resolve(b.scriptLibraryAction({ ...edit, script: 'B' }))
    write(key, value)
  }
  expect((await a.scriptLibraryAction({ ...edit, script: 'A' })).ok).toBe(true)
  const result = await second
  expect(result?.ok).toBe(true)
  const saved = load().store.state.prefs.scripts
  expect(saved.map(({ name, script }) => [name, script])).toEqual([
    ['策略', 'A'],
    ['策略（冲突副本）', 'B'],
  ])
  expect(result?.ok && result.id).toBe(saved[1].id)
  expect(saved[1].id).not.toBe(original.id)
})

it('另一窗口先保存，撤销删除恢复删除瞬间的版本和名称', async () => {
  const { load, original } = library()
  const writer = load()
  const stale = load()
  const saved = stale.store.state.prefs.scripts[0]
  await writer.scriptLibraryAction({ type: 'edit', id: original.id, previous: 'O', script: 'A' })
  await writer.scriptLibraryAction({ type: 'rename', id: original.id, name: '最新' })
  const removed = await removeScript(stale, saved.id)
  if (!removed.ok) throw new Error(removed.message)
  expect(load().store.state.prefs.scripts).toEqual([])
  await removed.undo()
  expect(load().store.state.prefs.scripts).toEqual(writer.store.state.prefs.scripts)
})

it('手动改名的空白稿重开再粘贴仍用自选名，普通空白稿采用标题', async () => {
  const { load } = library()
  const app = load()
  for (const name of ['甲', '乙']) {
    const created = await app.scriptLibraryAction({ type: 'create', name, language: 'pine', script: '' })
    if (!created.ok || !created.id) throw Error('create')
    const id = created.id
    if (name === '甲') await app.scriptLibraryAction({ type: 'rename', id, name: '自选' })
    await load().scriptLibraryAction({ type: 'edit', id, previous: '', script: `strategy("${name}标题")` })
  }
  expect(load().store.state.prefs.scripts.map((file) => file.name)).toEqual(['策略', '自选', '乙标题'])
})

it('去重草稿仅携带 previousHash 提交编辑：未冲突时原地保存，别窗先改过时生成冲突副本', async () => {
  const { load, original } = library()
  const a = load()
  const b = load()
  const hash = scriptFingerprint(original.script)
  expect((await a.scriptLibraryAction({ type: 'edit', id: original.id, previousHash: hash, script: 'A' })).ok).toBe(
    true,
  )
  const second = await b.scriptLibraryAction({ type: 'edit', id: original.id, previousHash: hash, script: 'B' })
  expect(second.ok).toBe(true)
  const saved = load().store.state.prefs.scripts
  expect(saved.map(({ name, script }) => [name, script])).toEqual([
    ['策略', 'A'],
    ['策略（冲突副本）', 'B'],
  ])
})

it('自动命名的 Pine 脚本覆盖粘贴新策略时同步标题，只改参数不变，手动改名后不再覆盖', async () => {
  const { load } = library()
  const app = load()
  const created = await app.scriptLibraryAction({ type: 'create', name: '未命名', language: 'pine', script: '' })
  if (!created.ok || !created.id) throw Error('create')
  const id = created.id

  const first = '//@version=6\nstrategy("旧策略")\nplot(close)'
  await app.scriptLibraryAction({ type: 'edit', id, previous: '', script: first })
  expect(load().store.state.prefs.scripts.find((f) => f.id === id)?.name).toBe('旧策略')

  const replaced = '//@version=6\nstrategy("新策略")\nfast = input.int(3, "快线")'
  await app.scriptLibraryAction({ type: 'edit', id, previous: first, script: replaced })
  expect(load().store.state.prefs.scripts.find((f) => f.id === id)?.name).toBe('新策略')

  const tweaked = '//@version=6\nstrategy("新策略")\nfast = input.int(6, "快线")'
  await app.scriptLibraryAction({ type: 'edit', id, previous: replaced, script: tweaked })
  expect(load().store.state.prefs.scripts.find((f) => f.id === id)?.name).toBe('新策略')

  await app.scriptLibraryAction({ type: 'rename', id, name: '我的自定义名' })
  const renamedAgain = '//@version=6\nstrategy("另一策略")\nplot(close)'
  await app.scriptLibraryAction({ type: 'edit', id, previous: tweaked, script: renamedAgain })
  expect(load().store.state.prefs.scripts.find((f) => f.id === id)?.name).toBe('我的自定义名')
})
