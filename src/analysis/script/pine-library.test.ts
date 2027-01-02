// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { PINE_MAX_SOURCE_CHARS } from '../pine/limits'
import { MAX_SCRIPT_CHARS } from './definition'
import {
  applyScriptLibraryAction,
  decodeSavedScripts,
  pineFile,
  pineInfo,
  scriptFingerprint,
  type SavedScript,
  type ScriptLibraryAction,
} from './library'

beforeAll(() => activateLocale('zh-CN'))
function apply(list: SavedScript[], action: ScriptLibraryAction) {
  const result = applyScriptLibraryAction(list, action, () => `s-${list.length}`)
  if (!result.ok) throw new Error(result.message)
  return result.list
}

it('导入时忽略注释里的声明，保留源码和版本，读回同名文件各自独立', () => {
  const source = `\uFEFF//@version=5\r\n// strategy("x")\r\nindicator(\n title = '走势', overlay=true)`
  const one = apply([], pineFile(source, 'a.pine'))
  const two = decodeSavedScripts(JSON.parse(JSON.stringify(apply(one, pineFile(source, 'b.pine')))))
  expect(two.map((x) => x.name)).toEqual(['走势', '走势 (2)'])
  expect(pineInfo(two[1].script)).toEqual({ kind: 'indicator', version: '5', title: '走势' })
  const next = apply(two, { type: 'edit', id: two[1].id, previous: two[1].script, script: 'strategy("S")\nfoo(' })
  expect(next[0]).toEqual(one[0])
  expect(pineInfo(next[1].script).kind).toBe('strategy')
  expect(next[1].name).toBe('走势 (2)')
})

it('空稿、只含注释的文件和编译出错的草稿可以改名、删除、撤销，旧写入不能复活或覆盖文件', () => {
  const one = apply([], pineFile('// reference', 'notes.PINE'))
  expect(one[0]).toMatchObject({ language: 'pine', name: 'notes', script: '// reference' })
  const id = one[0].id
  const edit = { type: 'edit', id, previous: one[0].script, script: '' } as const
  const renamed = apply(apply(one, edit), { type: 'rename', id, name: '草稿' })
  const removed = apply(renamed, { type: 'remove', id })
  for (const list of [renamed, removed])
    expect(applyScriptLibraryAction(list, { ...edit, script: 'stale' }, () => 'x').ok).toBe(false)
  expect(apply(removed, { type: 'restore', saved: renamed[0], index: 0 })).toEqual([
    { id, name: '草稿', language: 'pine', script: '' },
  ])
})

it('大型 Pine 脚本导入、编辑、撤销删除和重载后保留全部源码', () => {
  const source = `//@version=6\nindicator('量价')\n${'// 参数说明\n'.repeat(25000)}plot(close)`
  expect(source.length).toBeGreaterThan(MAX_SCRIPT_CHARS)
  const saved = apply([], pineFile(source, 'long.pine'))
  const script = `${source}\nplot(open)`
  const edited = apply(saved, { type: 'edit', id: saved[0].id, previous: source, script })
  const removed = apply(edited, { type: 'remove', id: edited[0].id })
  const restored = apply(removed, { type: 'restore', saved: edited[0], index: 0 })
  expect(decodeSavedScripts(JSON.parse(JSON.stringify(restored)))[0].script).toBe(script)
})

it('Pine 脚本超过 500000 字符上限时新建与编辑均返回中文提示，已存旧超限脚本读回与撤销不丢失', () => {
  const over = `indicator('big')\n//${'x'.repeat(PINE_MAX_SOURCE_CHARS)}`
  const created = applyScriptLibraryAction(
    [],
    { type: 'create', name: '超大', language: 'pine', script: over },
    () => 's-1',
  )
  expect(created.ok).toBe(false)
  if (!created.ok) expect(created.message).toContain(String(PINE_MAX_SOURCE_CHARS))

  const saved = apply([], pineFile(`indicator('ok')\nplot(close)`, 'ok.pine'))
  const edited = applyScriptLibraryAction(
    saved,
    { type: 'edit', id: saved[0].id, previous: saved[0].script, script: over },
    () => 's-2',
  )
  expect(edited.ok).toBe(false)
  if (!edited.ok) expect(edited.message).toContain(String(PINE_MAX_SOURCE_CHARS))

  // 兼容旧存档：历史已存的超限 Pine 脚本解码与撤销删除均原样保留。
  const legacy = decodeSavedScripts([{ id: 'legacy-1', name: '历史大脚本', language: 'pine', script: over }])
  expect(legacy).toHaveLength(1)
  expect(legacy[0].script).toBe(over)
  const restored = apply([], { type: 'restore', saved: legacy[0], index: 0 })
  expect(restored[0].script).toBe(over)
})

it('编辑支持 previousHash 指纹校验，他处改过时拒绝覆盖', () => {
  const saved = apply([], pineFile(`indicator('v1')\nplot(close)`, 'v1.pine'))
  const hash = scriptFingerprint(saved[0].script)
  const next = apply(saved, {
    type: 'edit',
    id: saved[0].id,
    previousHash: hash,
    script: `indicator('v2')\nplot(open)`,
  })
  expect(next[0].script).toBe(`indicator('v2')\nplot(open)`)
  const stale = applyScriptLibraryAction(
    next,
    { type: 'edit', id: saved[0].id, previousHash: hash, script: `indicator('v3')` },
    () => 's-x',
  )
  expect(stale.ok).toBe(false)
})
