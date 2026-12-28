// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { createOkxAccountStore, type OkxAccountStore, type OkxAccountView } from '../../connections/connect/okx-account'
import { serviceSources } from '../../connections/sources/service-sources'

// 应用里共用的那一个账户订阅（#405）：有组件在看（连接窗、告警提示）才订阅服务的账户通道。
export const okxAccount: OkxAccountStore = createOkxAccountStore(serviceSources)

export function useOkxAccount(store: OkxAccountStore = okxAccount): OkxAccountView {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** 服务报的数据源清单（变了重新渲染）。 */
export function useServiceSourceInfos(): readonly SourceInfo[] {
  return useSyncExternalStore(serviceSources.subscribe, serviceSources.infos, serviceSources.infos)
}
