// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { providerInfo } from './connection'
import { draftComplete, draftEmpty, draftValues, EMPTY_DRAFT, providerChoices } from './connection-list'

describe('添加表单的纯函数', () => {
  it('提供方：已知的在前，服务报的去重加在后面', () => {
    expect(
      providerChoices([
        { id: 'sim', name: '模拟行情' },
        { id: 'okx', name: 'OKX（本机服务）' },
      ]).map((item) => item.id),
    ).toEqual(['okx', 'binance', 'qmt', 'bit', 'alpaca', 'tdx-local', 'engine', 'sim'])
  })
  it('表单：只看必填项；全空才算没换；可选项没填不交给服务', () => {
    const okx = providerInfo('okx').fields
    expect(draftComplete(okx, { apiKey: 'a', apiSecret: 'b', passphrase: 'c' })).toBe(true)
    expect(draftComplete(okx, { apiKey: 'a' })).toBe(false)
    const engine = providerInfo('engine').fields
    expect(draftComplete(engine, { folder: 'D:/k-atana' })).toBe(true)
    expect(draftValues(engine, { folder: ' D:/k-atana ', config: '', python: 'py' })).toEqual({
      folder: 'D:/k-atana',
      python: 'py',
    })
    expect(draftEmpty(EMPTY_DRAFT)).toBe(true)
    expect(draftEmpty({ passphrase: 'x' })).toBe(false)
  })
})
