// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { createConsoleController, PREFS_STORAGE_KEY } from './store'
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
