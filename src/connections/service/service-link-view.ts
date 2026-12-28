// SPDX-License-Identifier: AGPL-3.0-only
// 行情通道的状态怎么说（本机服务的状态弹出层用）。在主线程渲染，不进 Worker 的依赖图（service-link 只留状态与链路）。
import { t } from '@lingui/core/macro'
import { textOf } from '../../i18n/text'
import type { ServiceLinkState } from './service-link'

export type ServiceLinkView = {
  led: 'off' | 'on' | 'ok' | 'warn' | 'danger'
  label: string
  detail: string
}

/** 行情通道怎么说（本机服务的状态弹出层用；idle 是没有服务，不列这一行）。 */
export function describeServiceLink(state: ServiceLinkState): ServiceLinkView | null {
  switch (state.status) {
    case 'idle':
      return null
    case 'waiting':
      return { led: 'on', label: t`行情通道待用`, detail: t`有数据源用到本机服务时才连` }
    case 'connecting':
      return { led: 'on', label: t`行情通道连接中`, detail: t`正在连接本机服务的行情通道…` }
    case 'up':
      return { led: 'ok', label: t`行情通道已连上`, detail: t`服务版本 ${state.version}` }
    case 'retrying':
      return { led: 'warn', label: t`行情通道已断开`, detail: t`${textOf(state.message)}，稍后自动重连` }
    case 'incompatible':
      return { led: 'danger', label: t`行情通道版本不符`, detail: textOf(state.message) }
    case 'rejected':
      return { led: 'danger', label: t`行情通道被本机服务拒绝`, detail: textOf(state.message) }
  }
}
