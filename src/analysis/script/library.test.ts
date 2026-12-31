// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { MAX_SCRIPT_CHARS } from './definition'
import { applyScriptLibraryAction, decodeSavedScripts, MAX_SAVED_SCRIPTS, searchSavedScripts } from './library'

const script = (title: string) =>
  JSON.stringify({
    title,
    outputs: [{ title: 'X', kind: 'line', color: '#00ff00' }],
    source:
      'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, close) }',
  })

let ids = 0
const newId = () => `s-${++ids}`

beforeAll(() => activateLocale('zh-CN'))

describe('我的脚本', () => {
  it('存一份，名字去掉首尾空格；同一份脚本再存不重复，结果指向存着的那份', () => {
    const first = applyScriptLibraryAction([], { type: 'save', name: ' EMA ', script: script('EMA') }, newId)
    expect(first.ok && first.list).toEqual([{ id: 's-1', name: 'EMA', script: script('EMA') }])
    if (!first.ok) return
    const again = applyScriptLibraryAction(first.list, { type: 'save', name: '别的名字', script: script('EMA') }, newId)
    expect(again).toEqual({ ok: true, list: first.list, id: 's-1' })
  })

  it('改名、删；名字空的、没有这个脚本的说原因', () => {
    const list = [{ id: 'a', name: 'EMA', script: script('EMA') }]
    const renamed = applyScriptLibraryAction(list, { type: 'rename', id: 'a', name: '快线' }, newId)
    expect(renamed.ok && renamed.list[0].name).toBe('快线')
    expect(applyScriptLibraryAction(list, { type: 'rename', id: 'a', name: '  ' }, newId).ok).toBe(false)
    expect(applyScriptLibraryAction(list, { type: 'rename', id: 'b', name: 'x' }, newId).ok).toBe(false)
    const removed = applyScriptLibraryAction(list, { type: 'remove', id: 'a' }, newId)
    expect(removed.ok && removed.list).toEqual([])
  })

  it('撤销删除：同一个 id 放回原来的位置；已经在的不重复放', () => {
    const list = [
      { id: 'a', name: 'EMA', script: script('EMA') },
      { id: 'b', name: 'RSI', script: script('RSI') },
    ]
    const removed = applyScriptLibraryAction(list, { type: 'remove', id: 'a' }, newId)
    if (!removed.ok) throw new Error('删不掉')
    const restored = applyScriptLibraryAction(removed.list, { type: 'restore', saved: list[0], index: 0 }, newId)
    expect(restored).toEqual({ ok: true, list, id: 'a' })
    const twice = applyScriptLibraryAction(list, { type: 'restore', saved: list[0], index: 1 }, newId)
    expect(twice.ok && twice.list).toEqual(list)
  })

  it('不合规的脚本不存，满了不存', () => {
    expect(applyScriptLibraryAction([], { type: 'save', name: 'x', script: '{}' }, newId).ok).toBe(false)
    const full = Array.from({ length: MAX_SAVED_SCRIPTS }, (_, index) => ({
      id: `f${index}`,
      name: `f${index}`,
      script: script(`f${index}`),
    }))
    expect(applyScriptLibraryAction(full, { type: 'save', name: 'y', script: script('y') }, newId).ok).toBe(false)
  })

  it('非 Pine 脚本写入与读回共用 MAX_SCRIPT_CHARS 上限，不静默丢稿', () => {
    const atLimit = 'x'.repeat(MAX_SCRIPT_CHARS)
    const overLimit = 'x'.repeat(MAX_SCRIPT_CHARS + 1)
    const created = applyScriptLibraryAction([], { type: 'create', name: 'JSON', script: atLimit }, newId)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(decodeSavedScripts(JSON.parse(JSON.stringify(created.list)))).toEqual(created.list)

    const tooLongCreate = applyScriptLibraryAction([], { type: 'create', name: 'JSON', script: overLimit }, newId)
    expect(tooLongCreate).toEqual({ ok: false, message: `脚本超过 ${MAX_SCRIPT_CHARS} 字，请缩短后再保存` })

    const tooLongEdit = applyScriptLibraryAction(
      created.list,
      { type: 'edit', id: created.list[0].id, previous: atLimit, script: overLimit },
      newId,
    )
    expect(tooLongEdit).toEqual({ ok: false, message: `脚本超过 ${MAX_SCRIPT_CHARS} 字，请缩短后再保存` })

    const exactEdit = applyScriptLibraryAction(
      created.list,
      { type: 'edit', id: created.list[0].id, previous: atLimit, script: 'y'.repeat(MAX_SCRIPT_CHARS) },
      newId,
    )
    expect(exactEdit.ok).toBe(true)
    if (exactEdit.ok) expect(decodeSavedScripts(JSON.parse(JSON.stringify(exactEdit.list)))).toEqual(exactEdit.list)

    const tooLongSave = applyScriptLibraryAction([], { type: 'save', name: 'JSON', script: overLimit }, newId)
    expect(tooLongSave).toEqual({ ok: false, message: `脚本超过 ${MAX_SCRIPT_CHARS} 字，请缩短后再保存` })

    const tooLongRestore = applyScriptLibraryAction(
      [],
      { type: 'restore', saved: { id: 'old', name: 'JSON', script: overLimit }, index: 0 },
      newId,
    )
    expect(tooLongRestore.ok).toBe(false)
  })

  it('偏好里读回来：形状不对的、id 重复的、非 Pine 超长的丢掉', () => {
    const overLimit = 'x'.repeat(MAX_SCRIPT_CHARS + 1)
    expect(
      decodeSavedScripts([
        { id: 'a', name: 'EMA', script: 'x' },
        { id: 'a', name: '重复', script: 'y' },
        { id: 'b', name: '', script: 'z' },
        { id: 'c', name: 'ok', script: 3 },
        { id: 'd', name: 'too-long', script: overLimit },
        { id: 'e', name: 'long-pine', script: overLimit, language: 'pine' },
        null,
      ]),
    ).toEqual([
      { id: 'a', name: 'EMA', script: 'x' },
      { id: 'e', name: 'long-pine', script: overLimit, language: 'pine' },
    ])
    expect(decodeSavedScripts('nope')).toEqual([])
  })

  it('按名字搜，不分大小写', () => {
    const list = [
      { id: 'a', name: 'EMA 快线', script: '' },
      { id: 'b', name: 'RSI 背离', script: '' },
    ]
    expect(searchSavedScripts(list, 'ema').map((item) => item.id)).toEqual(['a'])
    expect(searchSavedScripts(list, ' ')).toHaveLength(2)
  })
})
