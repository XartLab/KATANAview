// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { textEditResult, textHint } from './drawing-text'

describe('文字编辑的收场', () => {
  it('新图形：打了字，Enter 与 Esc 都收下；一个字没打（含全是空白）就删掉，不留空图形', () => {
    expect(textEditResult(true, 'commit', '', 'ABC')).toBe('set')
    expect(textEditResult(true, 'cancel', '', 'ABC')).toBe('set')
    expect(textEditResult(true, 'commit', '', '')).toBe('remove')
    expect(textEditResult(true, 'cancel', '', '  \n ')).toBe('remove')
  })

  it('已有的图形：确认改字，没改不动；Esc 放弃改动；可以改成空', () => {
    expect(textEditResult(false, 'commit', 'ABC', 'XYZ')).toBe('set')
    expect(textEditResult(false, 'commit', 'ABC', 'ABC')).toBe('keep')
    expect(textEditResult(false, 'cancel', 'ABC', 'XYZ')).toBe('keep')
    expect(textEditResult(false, 'commit', 'ABC', '')).toBe('set')
  })

  it('每种文字类图形有自己的提示字，认不得的退回「文字」', () => {
    expect(textHint('callout').message).toBe('标注内容')
    expect(textHint('trend-line').message).toBe('文字')
  })
})
