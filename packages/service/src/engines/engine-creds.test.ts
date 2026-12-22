// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createConnectionStore } from '../exchanges/okx/account/credentials.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { credentialsReply, okxSecretsFrom } from './engine-creds.ts'

describe('交给引擎的 OKX 密钥', () => {
  it('从保险箱现读，回给引擎的是一行 JSON', () => {
    const store = createConnectionStore(createMemoryVault())
    const source = okxSecretsFrom(store)
    expect(source()).toEqual([])
    store.save('d1', {
      provider: 'okx',
      env: 'demo',
      credentials: { apiKey: 'fake-key', apiSecret: 'fake"secret', passphrase: 'fake-pass' },
      uid: '7700123456',
    })
    const line = credentialsReply('demo', source(), undefined)
    expect(line.endsWith('\n') && line.indexOf('\n') === line.length - 1).toBe(true)
    expect(JSON.parse(line)).toEqual({
      api_key: 'fake-key',
      api_secret: 'fake"secret',
      api_passphrase: 'fake-pass',
      account_uid: '7700123456',
    })
  })
})
