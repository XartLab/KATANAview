// SPDX-License-Identifier: AGPL-3.0-only
// OKX 账户测试共用的夹具（#405，放在 dev/ 里：它要引假 OKX）：起假 OKX、内存保险箱，用真的 okx-api 实现的私有 REST / WebSocket 连假 OKX，
// 造账户管理器。日志（管理器的、okx-api 的）都收进 logs，测试拿它们去搜密钥。
import { applyAccountEvent, emptyAccountState, type AccountEvent, type AccountState } from '@katanaview/market/wire'
import { createOkxAccountManager, type OkxAccountManager } from '../exchanges/okx/account/manager.ts'
import { vaultNameOf, type OkxCredentials } from '../exchanges/okx/account/credentials.ts'
import { createOkxPrivateRest } from '../exchanges/okx/account/rest.ts'
import { createOkxPrivateStream } from '../exchanges/okx/account/stream.ts'
import { createMemoryVault } from './memory-vault.ts'
import { startFakeOkx, type FakeOkx } from './fake-okx.ts'
import type { SecretVault } from '../secrets/vault.ts'

/** 夹具里「上次填过」的那个连接的 id。 */
export const RIG_CONNECTION = 'demo-main'

export type AccountRig = {
  fake: FakeOkx
  vault: SecretVault & { names(): string[] }
  manager: OkxAccountManager
  /** 管理器与 okx-api 吐出来的全部日志文字。 */
  logs: string[]
  /** 订阅账户通道，按线上同一个折叠函数合出现在的状态，并收下所有事件与状态变化。 */
  watch(): AccountWatch
  close(): Promise<void>
}

export type AccountWatch = {
  state: () => AccountState
  events: AccountEvent[]
  statuses: { live: boolean; message?: string }[]
  stop(): void
}

export async function createAccountRig(
  options: { vault?: SecretVault & { names(): string[] }; credentials?: OkxCredentials | null; fake?: FakeOkx } = {},
): Promise<AccountRig> {
  const fake = options.fake ?? (await startFakeOkx())
  const vault = options.vault ?? createMemoryVault()
  const logs: string[] = []
  const manager = createOkxAccountManager({
    vault,
    makeRest: (credentials, env) => createOkxPrivateRest({ credentials, env, baseUrl: fake.url, timeoutMs: 2000 }),
    makeStream: (credentials) =>
      createOkxPrivateStream({ credentials, wsUrl: fake.wsUrl, reconnectMs: 20, log: (message) => logs.push(message) }),
    retryMs: () => 20,
    log: (message) => logs.push(message),
  })
  if (options.credentials !== null && options.credentials !== undefined) {
    // 直接放进保险箱，模拟「上次填过」：一个叫 demo-main 的模拟盘连接
    vault.write(vaultNameOf(RIG_CONNECTION), { provider: 'okx', env: 'demo', credentials: options.credentials })
  }
  return {
    fake,
    vault,
    manager,
    logs,
    watch() {
      let state = emptyAccountState()
      const events: AccountEvent[] = []
      const statuses: AccountWatch['statuses'] = []
      const stop = manager.feed.subscribe(
        (event) => {
          events.push(event)
          state = applyAccountEvent(state, event)
        },
        (live, message) => statuses.push(message === undefined ? { live } : { live, message }),
      )
      return { state: () => state, events, statuses, stop }
    },
    async close() {
      manager.close()
      if (!options.fake) await fake.close()
    },
  }
}
