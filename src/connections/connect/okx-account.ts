// SPDX-License-Identifier: AGPL-3.0-only
// OKX 模拟盘账户（只读，#405）在界面一侧的东西：账户数据的订阅。不碰 React 与 DOM。
// 三盏灯的算法在 connection-state.ts，填 / 查 / 删密钥的调用在 connection-vault.ts（#1458 之前这里写死一个连接 id demo-main，已经没有了）。

import { applyAccountEvent, emptyAccountState, type AccountState } from '@katanaview/market/wire/account'
import { translateDeep, type Translated } from '../../i18n/translate-message'
import type { ServiceSources } from '../sources/service-sources'

export const OKX_SERVICE_SOURCE = 'service:okx'

// ---- 账户数据的订阅 ----

export type OkxAccountView = {
  /** 收到第一个快照之前是 null。 */
  state: Translated<AccountState> | null
  /** 账户通道现在连着、数据是新的。 */
  live: boolean
  /** 不 live 时的原因。 */
  message?: string
}

export type OkxAccountStore = {
  get(): OkxAccountView
  /** 第一个订阅者进来时开始订阅服务的账户通道，最后一个走了就停。 */
  subscribe(listener: () => void): () => void
}

const EMPTY: OkxAccountView = { state: null, live: false }

/**
 * 跟着数据源清单走：账户能力可用（ok）才订阅通道；不可用（没配置、被拒、断线）就退订并清掉数据——断线后不留着旧数据装作是新的；
 * 恢复后清单变了，重新订阅、拿新的快照。
 */
export function createOkxAccountStore(
  sources: Pick<ServiceSources, 'subscribe' | 'account'>,
  id: string = OKX_SERVICE_SOURCE,
  /** 同时连着几个账户时看哪个连接的；不给就是服务合起来的那一份（只连一个时就是它）。 */
  connection?: string,
): OkxAccountStore {
  let view: OkxAccountView = EMPTY
  const listeners = new Set<() => void>()
  let feed: ReturnType<ServiceSources['account']> = null
  // 线上的状态（带消息描述符）；对外的 view.state 是翻成界面语言的拷贝。
  let wire: AccountState | null = null
  let stopFeed: (() => void) | null = null
  let stopSources: (() => void) | null = null

  const publish = (next: OkxAccountView) => {
    view = next
    for (const listener of listeners) listener()
  }

  const attach = () => {
    const next = sources.account(id)
    if (next === feed) return
    stopFeed?.()
    stopFeed = null
    feed = next
    if (!next) {
      if (view !== EMPTY) publish(EMPTY)
      return
    }
    // 先换成「正在连」的空视图，再订阅：订阅回调里的状态以它为底。
    wire = null
    publish({ state: null, live: false })
    stopFeed = next.subscribe(
      (event) => {
        wire = applyAccountEvent(wire ?? emptyAccountState(), event)
        publish({ ...view, state: translateDeep(wire) })
      },
      (live, message) => {
        publish({ state: view.state, live, ...(message === undefined ? {} : { message }) })
      },
      connection,
    )
  }

  return {
    get: () => view,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        stopSources = sources.subscribe(attach)
        attach()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          stopSources?.()
          stopSources = null
          stopFeed?.()
          stopFeed = null
          feed = null
          wire = null
          view = EMPTY
        }
      }
    },
  }
}
