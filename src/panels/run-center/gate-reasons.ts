// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { gateReasonKind } from '@katanaview/market/wire/engine'

/**
 * 回撤闸 `missing` 里每一种原因下一步做什么。原因本身照引擎原话显示；认不出的原因不猜。
 * `settable` = 引擎支持从面板改线（快照带 enabled）。
 */
export function gateReasonHint(reason: string, settable: boolean): string | null {
  switch (gateReasonKind(reason)) {
    case 'mode':
      return t`此模式不判断回撤，改配置也没用。`
    case 'equity':
      return t`拿不到总权益，判不出回撤。查网关上报，不用改配置。`
    case 'workspace':
      return t`启动引擎时用 KATANA_WORKSPACE 指向工作区。`
    case 'unset':
      return settable
        ? t`还没设线。在运行页的回撤闸下面设置。`
        : t`线在 katana.toml 的 [risk.drawdown]，改完重启引擎。`
    case 'broken':
      return settable
        ? t`回撤线读不出来：改正文件或在下方重存。`
        : t`回撤线读不出来，改正后重启引擎。`
    default:
      return null
  }
}
