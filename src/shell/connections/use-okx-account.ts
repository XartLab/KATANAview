// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { createOkxAccountStore, type OkxAccountStore, type OkxAccountView } from '../../connections/connect/okx-account'
import { serviceSources } from '../../connections/sources/service-sources'

// 应用里共用的那一个账户订阅（#405）：有组件在看（连接窗、告警提示）才订阅服务的账户通道。
export const okxAccount: OkxAccountStore = createOkxAccountStore(serviceSources)

/** 指明连接的那些订阅，一个连接一份；没人看了订阅自己退掉，这里只留个空壳。 */
const byConnection = new Map<string, OkxAccountStore>()
function storeOf(connection: string): OkxAccountStore {
  const found = byConnection.get(connection)
  if (found) return found
  const made = createOkxAccountStore(serviceSources, undefined, connection)
  byConnection.set(connection, made)
  return made
}

/** connection：只看这个连接的账户；不给是服务合起来的那一份（告警、账户通道活没活着）。 */
export function useOkxAccount(connection?: string): OkxAccountView {
  const store = connection === undefined ? okxAccount : storeOf(connection)
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** 服务报的数据源清单（变了重新渲染）。 */
export function useServiceSourceInfos(): readonly SourceInfo[] {
  return useSyncExternalStore(serviceSources.subscribe, serviceSources.infos, serviceSources.infos)
}
