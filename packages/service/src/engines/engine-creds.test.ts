// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { okxSecretsFile, okxSecretsFrom, stateRootFor, syncOkxSecrets, type OkxSecrets } from './engine-creds.ts'
import { createConnectionStore } from '../exchanges/okx/account/credentials.ts'
import { createFileVault } from '../secrets/vault.ts'

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

const directory = mkdtempSync(join(tmpdir(), 'katana-engine-creds-'))


const SECRETS: OkxSecrets = {
  env: 'demo',
  apiKey: 'key-"quoted"\\value',
  apiSecret: 's3cret',
  apiPassphrase: 'pass word',
}
describe('引擎起进程前的 OKX 约定密钥文件（#3198 判据 2）', () => {
  it('状态根：KATANA_STATE_ROOT 覆盖优先；否则 k-atana 的默认算法（data/DATA 存在用它，否则 DATA）', () => {
    expect(stateRootFor(join(directory, 'katana'), { KATANA_STATE_ROOT: '/state' })).toBe('/state')
    expect(stateRootFor(join(directory, 'katana'), {})).toBe(join(directory, 'katana', 'DATA'))
    mkdirSync(join(directory, 'katana', 'data', 'DATA'), { recursive: true })
    expect(stateRootFor(join(directory, 'katana'), {})).toBe(join(directory, 'katana', 'data', 'DATA'))
  })

  it('文件名：<状态根>/secrets/okx-<demo|live>.toml（k-atana credentials.py 的 credentials_file）', () => {
    expect(okxSecretsFile('/k', 'demo', {})).toBe(join('/k', 'DATA', 'secrets', 'okx-demo.toml'))
    expect(okxSecretsFile('/k', 'live', {})).toBe(join('/k', 'DATA', 'secrets', 'okx-live.toml'))
    expect(okxSecretsFile('/k', 'demo', { KATANA_STATE_ROOT: '/s' })).toBe(join('/s', 'secrets', 'okx-demo.toml'))
  })

  it('写了约定文件：三行 toml，值转义；写完不留临时文件', () => {
    syncOkxSecrets(join(directory, 'katana'), [SECRETS], {})
    const target = join(directory, 'katana', 'DATA', 'secrets', 'okx-demo.toml')
    expect(readFileSync(target, 'utf8')).toBe(
      'api_key = "key-\\"quoted\\"\\\\value"\napi_secret = "s3cret"\napi_passphrase = "pass word"\n',
    )
    expect(readdirSync(join(directory, 'katana', 'DATA', 'secrets'))).toEqual(['okx-demo.toml'])
    if (process.platform !== 'win32') expect(statSync(target).mode & 0o777).toBe(0o600)
  })

  it('同一个环境有两个以上连接：不写（选哪个没法保证），警告只带连接 id 不带值', () => {
    const seen: string[] = []
    syncOkxSecrets(
      join(directory, 'katana'),
      [
        { ...SECRETS, id: 'c1' },
        { ...SECRETS, apiKey: 'other', id: 'c2' },
      ],
      {},
      (message) => seen.push(message),
    )
    expect(existsSync(join(directory, 'katana', 'DATA', 'secrets', 'okx-demo.toml'))).toBe(false)
    expect(seen).toEqual([expect.stringContaining('c1, c2')])
    for (const message of seen) {
      expect(message).not.toContain('s3cret')
      expect(message).not.toContain('pass word')
    }
  })

  it('内容没变不重写（文件上的 mtime 不动）', () => {
    syncOkxSecrets(join(directory, 'katana'), [SECRETS], {})
    const target = join(directory, 'katana', 'DATA', 'secrets', 'okx-demo.toml')
    const before = statSync(target).mtimeMs
    syncOkxSecrets(join(directory, 'katana'), [SECRETS], {})
    expect(statSync(target).mtimeMs).toBe(before)
  })

  it('没有记录不写、也不动已经有人放好的文件', () => {
    const secrets = join(directory, 'katana', 'DATA', 'secrets')
    mkdirSync(secrets, { recursive: true })
    writeFileSync(join(secrets, 'okx-demo.toml'), 'api_key = "human"')
    syncOkxSecrets(join(directory, 'katana'), [], {})
    expect(readFileSync(join(secrets, 'okx-demo.toml'), 'utf8')).toBe('api_key = "human"')
    expect(existsSync(join(secrets, 'okx-live.toml'))).toBe(false)
  })

  it('值不进日志：成功不说话，失败只说路径', () => {
    const seen: string[] = []
    const log = (message: string) => seen.push(message)
    syncOkxSecrets(join(directory, 'katana'), [SECRETS], {}, log)
    expect(seen).toEqual([])
    // 状态根落在文件上（目录被文件占着）：写失败，日志里只有路径
    const blocked = join(directory, 'blocked')
    writeFileSync(blocked, '')
    syncOkxSecrets(blocked, [SECRETS], {}, log)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain(join(blocked, 'DATA', 'secrets', 'okx-demo.toml'))
    for (const message of seen) {
      expect(message).not.toContain('s3cret')
      expect(message).not.toContain('pass word')
    }
  })
  it('okxSecretsFrom：保险箱里读得动的 okx 连接换成 OkxSecrets（passphrase 换名成 apiPassphrase）', () => {
    const vault = createFileVault({ directory: join(directory, 'vault'), masterKey: Buffer.alloc(32, 7) })
    const store = createConnectionStore(vault)
    store.save('c1', { provider: 'okx', env: 'demo', credentials: { apiKey: 'a', apiSecret: 'b', passphrase: 'c' } })
    expect(okxSecretsFrom(store)()).toEqual([
      { id: 'c1', env: 'demo', apiKey: 'a', apiSecret: 'b', apiPassphrase: 'c' },
    ])
  })
})
