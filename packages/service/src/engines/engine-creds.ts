// SPDX-License-Identifier: AGPL-3.0-only
// 「策略引擎」起进程前，把连接里存的 OKX 密钥写进 k-atana 的约定文件（#3198 判据 2）。
// k-atana 的 backend/app/venues/crypto/okx/credentials.py（2026-12-22 读）只认两个来源：环境变量（OKX_API_*；decisions 0062
// 第 6 条——环境变量只是覆盖、永远不是必需）和约定文件 <KATANA_STATE_ROOT>/secrets/okx-<demo|live>.toml
// （键 api_key / api_secret / api_passphrase，engine creds import 写的也是这份）。KATANAview 的密钥在
// 保险箱里（conn-<id>，exchanges/okx/account/credentials.ts），服务在起引擎前把它写成约定文件，引擎就不
// 需要环境变量。用户配了哪个环境的 OKX 连接就写哪个环境的文件；没配的环境不动既有文件（可能是人手放的），
// 删连接也不删文件（k-atana 那边读它）。
// 状态根跟 k-atana resolve_state_root（backend/app/refdata/paths.py，2026-12-22 读）同一算法：
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createConnectionStore, type ConnectionStore } from '../exchanges/okx/account/credentials.ts'

/** 连接里的一条 OKX 密钥：环境与三段（保险箱 ConnectionRecord.credentials 的形状）；id 只用于同环境多条时的警告，不是密钥。 */
export type OkxSecrets = { env: 'demo' | 'live'; apiKey: string; apiSecret: string; apiPassphrase: string; id?: string }

/** k-atana 引擎跑在哪个状态根下（与 resolve_state_root 同一算法）。 */
export function stateRootFor(folder: string, envVars: Record<string, string | undefined> = process.env): string {
  const override = envVars.KATANA_STATE_ROOT?.trim()
  if (override) return override
  const canonical = join(folder, 'data', 'DATA')
  return existsSync(canonical) ? canonical : join(folder, 'DATA')
}

/** k-atana 读的约定文件（credentials.py 的 credentials_file）。 */
export const okxSecretsFile = (
  folder: string,
  env: OkxSecrets['env'],
  envVars: Record<string, string | undefined> = process.env,
): string => join(stateRootFor(folder, envVars), 'secrets', env === 'live' ? 'okx-live.toml' : 'okx-demo.toml')

/** toml 字符串字面量（同 k-atana credentials.py 的 _toml_string）。 */
const tomlString = (value: string) => '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'

const write = (target: string, body: string): void => {
  mkdirSync(dirname(target), { recursive: true })
  const temporary = `${target}.tmp`
  writeFileSync(temporary, body, { mode: 0o600 })
  renameSync(temporary, target)
  try {
    // Windows 上没有这条；约定文件要他人读不了，k-atana creds import 同样尽力而为。
    chmodSync(target, 0o600)
  } catch {
    // 尽力而为：权限不挡住写。
  }
}

/**
 * 起引擎前同步一次：每个环境取第一条记录（连接列表顺序稳定），写成约定文件。
 * 没有记录的环境什么都不写；写失败记日志（只有路径与原因）继续，引擎侧查不到密钥时会列出查过的位置。
 */
export function syncOkxSecrets(
  folder: string,
  records: readonly OkxSecrets[],
  envVars: Record<string, string | undefined> = process.env,
  log: (message: string, error?: unknown) => void = () => {},
): void {
  for (const env of ['demo', 'live'] as const) {
    const mine = records.filter((item) => item.env === env)
    if (mine.length === 0) continue
    // 同一个环境有两个以上连接时选哪个没人能保证（真钱按账户算）：不写，让引擎按「密钥没找到」响亮失败。
    if (mine.length > 1) {
      log(`OKX ${env} 有 ${mine.length} 个连接 (${mine.map((item) => item.id ?? '?').join(', ')})，说不准该用哪个，没有写约定密钥文件`)
      continue
    }
    const record = mine[0]!
    const target = okxSecretsFile(folder, env, envVars)
    const body = `api_key = ${tomlString(record.apiKey)}\napi_secret = ${tomlString(record.apiSecret)}\napi_passphrase = ${tomlString(record.apiPassphrase)}\n`
    try {
      // 内容没变不重写：少一次 mtime 抖动，人手放的同一份文件也不会被翻新。
      if (existsSync(target) && readFileSync(target, 'utf8') === body) continue
      write(target, body)
    } catch (error) {
      log(`OKX 约定密钥文件写不下: ${target}`, error)
    }
  }
}

/** 从保险箱的连接列表取 OKX 密钥（exchanges/okx/account/credentials.ts 的 ConnectionStore）：读得动的才交出来，只读不缓存。 */
export const okxSecretsFrom = (store: ConnectionStore) => (): readonly OkxSecrets[] =>
  store.list().flatMap((row) => {
    if (row.state !== 'ok' || row.provider !== 'okx') return []
    const loaded = store.load(row.id)
    return loaded.state === 'ok'
      ? [
          {
            id: row.id,
            env: loaded.record.env,
            apiKey: loaded.record.credentials.apiKey,
            apiSecret: loaded.record.credentials.apiSecret,
            apiPassphrase: loaded.record.credentials.passphrase,
          },
        ]
      : []
  })
