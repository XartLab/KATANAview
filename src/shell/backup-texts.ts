// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { CategoryId } from '../workspace/backup/backup-format'
import type { SkipReason } from '../workspace/backup/backup-entries'
import type { IdentifyFailure, SourceKind } from '../workspace/backup/import-identify'
import type { CategoryProblem, RowState } from '../workspace/backup/import-plan'

// 「设置 › 备份与导入」上的文字（#2777）：类别名、说明、认不出文件的原因、跳过的原因。调用时取当时的语言。

export function categoryName(id: CategoryId): string {
  switch (id) {
    case 'workspaces':
      return t`工作区与布局`
    case 'watchlists':
      return t`自选`
    case 'alerts':
      return t`价格告警`
    case 'monitorRules':
      return t`监控规则`
    case 'tasks':
      return t`无人值守任务`
    case 'sources':
      return t`按配置接的数据源`
    case 'ledger':
      return t`交易台账`
    case 'secrets':
      return t`密钥与令牌`
  }
}

export function categoryHint(id: CategoryId): string {
  switch (id) {
    case 'workspaces':
      return t({ message: '每个工作区的分格、面板、联动组与面板设置', context: 'tooltip' })
    case 'watchlists':
      return t({ message: '自选列表、分组与排序', context: 'tooltip' })
    case 'alerts':
      return t({ message: '价格告警的条件、频率、到期与备注', context: 'tooltip' })
    case 'monitorRules':
      return t({ message: '本机服务里的健康规则（错误数、延迟阈值）', context: 'tooltip' })
    case 'tasks':
      return t({ message: '本机服务里的定时与事件任务，不带运行记录', context: 'tooltip' })
    case 'sources':
      return t({ message: '自定义数据源的配置原文（.yaml），不带 token', context: 'tooltip' })
    case 'ledger':
      return t({ message: '整库：账户、成交、委托、资金流水与复盘；导入时按账户追加成交', context: 'tooltip' })
    case 'secrets':
      return t({ message: '只写名字和「需重填」占位，值从不进包；导入后到对应的地方重填', context: 'tooltip' })
  }
}

export function sourceKindName(kind: SourceKind): string {
  switch (kind) {
    case 'backup':
      return t`整包备份`
    case 'workspace':
      return t`工作区文件`
    case 'source':
      return t`数据源配置`
    case 'ledger':
      return t`台账整库`
    case 'category':
      return t`单类备份`
  }
}

export function identifyFailureText(reason: IdentifyFailure, version?: number): string {
  switch (reason) {
    case 'empty':
      return t`文件是空的`
    case 'notJson':
      return t`JSON 读不出来，文件可能不完整`
    case 'notZip':
      return t`ZIP 读不出来，文件可能不完整`
    case 'noManifest':
      return t`ZIP 里没有 manifest.json，不是 KATANA 的备份包`
    case 'notBackup':
      return t`清单不是 KATANA 的备份格式`
    case 'version':
      return t`备份包是第 ${version ?? '?'} 版格式，这一版只认第 1 版，不做转换`
    case 'tooLarge':
      return t`包解压后超过 64 MiB，没有读`
    case 'unknown':
      return t`认不出这个文件：只收 KATANA 导出的备份包 ZIP、工作区 JSON、数据源 .yaml、台账 JSON`
  }
}

export function problemText(problem: CategoryProblem): string {
  switch (problem.kind) {
    case 'hashMismatch':
      return t`校验不通过：这一类的文件跟清单记的 SHA-256 不一样，包坏了或被改过，这一类不导`
    case 'missing':
      return t`包里缺这一类的文件，这一类不导`
    case 'invalid':
      return t`这一类的内容读不出来，或条数跟清单不一样，这一类不导`
    case 'unavailable':
      return t`本机这一类读不到（本机服务没连上，或这台本机没有这项），这一类不导`
  }
}

export function skipText(state: RowState): string {
  switch (state.status) {
    case 'same':
      return t`本机已有，内容一样`
    case 'duplicate':
      return t`文件里重复，只导第一条`
    case 'skip':
      return skipReasonText(state.reason)
    default:
      return ''
  }
}

function skipReasonText(reason: SkipReason): string {
  switch (reason) {
    case 'invalid':
      return t`读不出这一条`
    case 'refill':
      return t`需重填`
    case 'adapterAccount':
      return t`由适配器写的账户`
  }
}
