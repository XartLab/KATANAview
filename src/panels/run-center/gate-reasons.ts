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
      return t`这个执行模式不做实时回撤判断，改线或改配置都不会让它起作用。`
    case 'equity':
      return t`引擎拿不到账户总权益，所以判不出回撤。查网关是否还在上报、版本是否带总权益，不用改配置。`
    case 'workspace':
      return t`启动引擎时用 KATANA_WORKSPACE 指向工作区目录。`
    case 'unset':
      return settable
        ? t`还没设线。在运行页的回撤闸下面设置。`
        : t`这条线写在引擎工作区 katana.toml 的 [risk.drawdown]（warn_pct、stop_pct），改完重启引擎。`
    case 'broken':
      return settable
        ? t`工作区 katana.toml 里的回撤线读不出来。改正文件，或在运行页的回撤闸下面重新保存。`
        : t`工作区 katana.toml 里的回撤线读不出来，改正后重启引擎。`
    default:
      return null
  }
}
