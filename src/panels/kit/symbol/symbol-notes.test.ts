// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { decodeSymbolNotes, MAX_NOTE_LENGTH, MAX_NOTES, writeSymbolNote } from './symbol-notes'

beforeAll(() => activateLocale('zh-CN'))

describe('品种笔记（#703）', () => {
  it('写、改、清空就删', () => {
    const one = writeSymbolNote({}, 'X.SIM', '突破前高再看')
    expect(one).toEqual({ 'X.SIM': '突破前高再看' })
    const changed = writeSymbolNote(one as never, 'X.SIM', '改了')
    expect(changed).toEqual({ 'X.SIM': '改了' })
    expect(writeSymbolNote(changed as never, 'X.SIM', '  ')).toEqual({})
  })

  it('超长、满了、代码不对回原因', () => {
    expect(typeof writeSymbolNote({}, 'X.SIM', 'a'.repeat(MAX_NOTE_LENGTH + 1))).toBe('string')
    expect(typeof writeSymbolNote({}, '', 'a')).toBe('string')
    const full = Object.fromEntries(Array.from({ length: MAX_NOTES }, (_, i) => [`S${i}.SIM`, 'n']))
    expect(typeof writeSymbolNote(full, 'NEW.SIM', 'n')).toBe('string')
    expect(writeSymbolNote(full, 'S0.SIM', 'm')).toMatchObject({ 'S0.SIM': 'm' })
  })

  it('读存档：形状不对的丢掉', () => {
    expect(decodeSymbolNotes({ 'X.SIM': 'ok', 'Y.SIM': '', 'Z.SIM': 3, ['L'.repeat(40)]: 'long' })).toEqual({
      'X.SIM': 'ok',
    })
    expect(decodeSymbolNotes(null)).toEqual({})
    expect(decodeSymbolNotes(['x'])).toEqual({})
  })
})
