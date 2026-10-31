// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { messages as en } from '../i18n/locales/en.po'
import { messages as zh } from '../i18n/locales/zh-CN.po'
import { translateMessage } from '../i18n/translate-message'
import { backupOutcome, ledgerOutcome } from './outcome'

// 台账包给的是消息描述符（#1539）：应用在交界处按当前界面语言翻一次。英文断言的是英文目录里的译文，不是中文源文。

beforeEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))
afterEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))

let counter = 0
const taken = async () => {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), newId: () => String(++counter) })
  await ledger.ready
  ledger.action({ type: 'tag.create', name: '追高' }, 'ui')
  return ledger.action({ type: 'tag.create', name: '追高' }, 'ui')
}

describe('台账结果按界面语言翻', () => {
  it('英文：重名的标签被拒，原因是英文，带着名字', async () => {
    i18n.loadAndActivate({ locale: 'en', messages: en })
    expect(ledgerOutcome(await taken())).toEqual({ ok: false, message: 'A tag named "追高" already exists' })
  })

  it('中文：同一条结果显示中文源文', async () => {
    expect(ledgerOutcome(await taken())).toEqual({ ok: false, message: '已经有叫「追高」的标签' })
  })

  it('英文：成功的结果也带英文说明', async () => {
    i18n.loadAndActivate({ locale: 'en', messages: en })
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), newId: () => String(++counter) })
    await ledger.ready
    const created = ledgerOutcome(ledger.action({ type: 'tag.create', name: '追高' }, 'ui'))
    expect(created).toMatchObject({ ok: true, message: 'Tag "追高" created' })
  })

  it('整库导入、重置的结果同样翻', async () => {
    i18n.loadAndActivate({ locale: 'en', messages: en })
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), newId: () => String(++counter) })
    await ledger.ready
    const refused = backupOutcome(await ledger.importAll('not a backup'))
    expect(refused.ok).toBe(false)
    expect(refused.message).not.toMatch(/[一-鿿]/)
  })

  it('英文：带数量的句子按单复数写（ICU plural），中文源文不变', () => {
    const deleted = (length: number) => ({ id: 'ledger.delete.done', message: '删除 {length} 条', values: { length } })
    i18n.loadAndActivate({ locale: 'en', messages: en })
    expect(translateMessage(deleted(1))).toBe('Deleted 1 record')
    expect(translateMessage(deleted(3))).toBe('Deleted 3 records')
    // 嵌套：外层句子里的数量词也各自按数量变
    const imported = (added: number, skipped: number) => ({
      id: 'ledger.import.added',
      message: '{pending}新增 {added} 笔{skipped}{conflicts}',
      values: {
        pending: '',
        added,
        skipped: { id: 'ledger.import.skippedDuplicates', message: '，跳过重复 {skipped} 笔', values: { skipped } },
        conflicts: '',
      },
    })
    expect(translateMessage(imported(1, 1))).toBe('Added 1 trade, skipped 1 duplicate')
    expect(translateMessage(imported(2, 5))).toBe('Added 2 trades, skipped 5 duplicates')
    i18n.loadAndActivate({ locale: 'zh-CN', messages: zh })
    expect(translateMessage(deleted(1))).toBe('删除 1 条')
  })
})
