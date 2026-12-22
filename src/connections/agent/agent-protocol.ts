// SPDX-License-Identifier: AGPL-3.0-only
// 给 Agent 看的协议文字（它被拒时收到的话）：照中文原文，不随界面语言变（同 checkIdentity），所以这里不调 t。
// 整个文件都是协议文字，不查 no-cjk-literal。
/* oxlint-disable katana-i18n/no-cjk-literal -- 给 Agent 看的协议文字，不翻 */
import type { Decision, Resource } from './agent-permissions'

const RESOURCE_ZH: Record<Resource, string> = {
  state: '读界面状态',
  tradeRead: '读交易数据',
  panels: '改面板与工作区',
  watch: '改自选与提醒',
  ledgerWrite: '台账补录',
  orders: '提交订单',
}
const WHERE_ZH = '在「连接」里的 Agent 权限中开启'

export function deniedMessage(decision: Decision, who: string): string {
  const resource = decision.resource ? RESOURCE_ZH[decision.resource] : ''
  if (decision.reason === 'cross')
    return `这个调用会改到所有工作区，而 ${who} 只被授权了指定的工作区；${WHERE_ZH}「全部工作区」`
  if (decision.reason === 'scope') return `目标不在 ${who} 被授权的工作区范围内；${WHERE_ZH}`
  return `${who} 没有「${resource}」的权限；${WHERE_ZH}`
}
