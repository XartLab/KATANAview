// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { EMPTY_SECRETS, providerChoices, secretsComplete, secretsEmpty } from './connection-list'

describe('添加表单的纯函数', () => {
  it('提供方：已知的在前，服务报的去重加在后面', () => {
    expect(
      providerChoices([
        { id: 'sim', name: '模拟行情' },
        { id: 'okx', name: 'OKX（本机服务）' },
      ]).map((item) => item.id),
    ).toEqual(['okx', 'okx-public', 'binance', 'qmt', 'alpaca', 'sim'])
  })
  it('密钥：只看这个提供方要的字段；全空才算没换', () => {
    expect(secretsComplete(['apiKey', 'apiSecret'], { ...EMPTY_SECRETS, apiKey: 'a', apiSecret: 'b' })).toBe(true)
    expect(secretsComplete(['apiKey', 'passphrase'], { ...EMPTY_SECRETS, apiKey: 'a' })).toBe(false)
    expect(secretsEmpty(EMPTY_SECRETS)).toBe(true)
    expect(secretsEmpty({ ...EMPTY_SECRETS, passphrase: 'x' })).toBe(false)
  })
})
