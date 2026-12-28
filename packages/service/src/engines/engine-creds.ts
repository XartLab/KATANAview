// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这些原因写给引擎、由它原样打到 stderr 上，和引擎自己的中文报错同一行；服务端还没有界面语言可读（同 alerts/webhook.ts） */
// 把 OKX 密钥交给本机服务起的引擎（#3198 判据 2）：只经 stdin 管道，不落盘、不进参数与环境变量、不进日志。
// 引擎要哪个环境的密钥，就在 stderr 写一行 `KATANA-CREDENTIALS-REQUEST demo|live`（k-atana
// backend/app/venues/crypto/okx/credentials.py），这里回一行 JSON：三段密钥，或 {"error": 原因}。
// 引擎进程重起后会再要一次，所以每次都从保险箱现读。

import type { ConnectionStore } from '../exchanges/okx/account/credentials.ts'

/** 连接里的一条 OKX 密钥（保险箱 ConnectionRecord.credentials 的形状）；id 不是密钥。 */
export type OkxSecrets = {
  id: string
  env: 'demo' | 'live'
  apiKey: string
  apiSecret: string
  apiPassphrase: string
  /** 保存连接时记下的账户 uid。 */
  uid?: string | undefined
}

const ENV_WORD = { demo: '模拟盘', live: '实盘' } as const

/**
 * 回给引擎的那一行（带换行）。只交一个连接、只交引擎要的那个环境：
 * 「策略引擎」连接里选了账户就只认它（环境不符就拒），没选且这个环境只有一个就用它，有多个要人选。
 */
export function credentialsReply(
  env: OkxSecrets['env'],
  records: readonly OkxSecrets[],
  account: string | undefined,
): string {
  const refuse = (error: string) => JSON.stringify({ error }) + '\n'
  let picked: OkxSecrets
  if (account !== undefined) {
    const chosen = records.find((item) => item.id === account)
    if (!chosen) return refuse('「策略引擎」连接里选的 OKX 账户读不到：删掉了，或保险箱打不开。重新选一个')
    if (chosen.env !== env)
      return refuse(`「策略引擎」连接里选的是 OKX ${ENV_WORD[chosen.env]}账户，引擎要的是${ENV_WORD[env]}密钥`)
    picked = chosen
  } else {
    const mine = records.filter((item) => item.env === env)
    if (mine.length === 0) return refuse(`没有 OKX ${ENV_WORD[env]}连接：先在「连接」里加一个`)
    if (mine.length > 1)
      return refuse(`有 ${mine.length} 个 OKX ${ENV_WORD[env]}连接：在「策略引擎」连接里选一个交给引擎`)
    picked = mine[0]!
  }
  const { apiKey, apiSecret, apiPassphrase, uid } = picked
  // 引擎凭 account_uid 核对这把密钥属于那个账户（engine.toml 的 expected_subaccount 同一道检查），这条路上一律要带。
  if (uid === undefined) return refuse('这个 OKX 连接还没记下账户 UID：在连接设置里重新填一次密钥')
  return (
    JSON.stringify({ api_key: apiKey, api_secret: apiSecret, api_passphrase: apiPassphrase, account_uid: uid }) + '\n'
  )
}

/** 从保险箱的连接列表取 OKX 密钥：读得动的才交出来，只读不缓存。 */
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
            uid: loaded.record.uid,
          },
        ]
      : []
  })
