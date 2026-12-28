// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { CategoryId } from '../../workspace/backup/backup-format'
import type { SkipReason } from '../../workspace/backup/backup-entries'
import type { IdentifyFailure, SourceKind } from '../../workspace/backup/import-identify'
import type { CategoryProblem, RowState } from '../../workspace/backup/import-plan'

// 「设置 › 导入与备份」上的文字（#2925）：类别名、认不出文件的原因、整类不导的原因、跳过的原因、本机服务回的错误码。调用时取当时的语言。

export function categoryName(id: CategoryId): string {
  switch (id) {
    case 'workspaces':
      return t`工作区`
    case 'prefs':
      return t`偏好`
    case 'watchlists':
      return t`自选`
    case 'alerts':
      return t`价格告警`
    case 'monitorRules':
      return t`监控规则`
    case 'tasks':
      return t`无人值守任务`
    case 'sources':
      return t`数据源配置`
    case 'extensions':
      return t`扩展清单`
    case 'ledger':
      return t`交易台账`
    case 'secrets':
      return t`密钥`
  }
}

export function sourceKindName(kind: SourceKind): string {
  switch (kind) {
    case 'backup':
      return t`备份包`
    case 'workspace':
      return t`工作区文件`
    case 'source':
      return t`数据源配置`
    case 'ledger':
      return t`台账备份`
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
    case 'notBackup':
      return t`不是 KATANA 的备份包`
    case 'version':
      return version !== undefined && version > 1
        ? t`这个备份来自更新的版本（格式 ${version}），请先升级`
        : t`备份格式 ${version ?? '?'} 不受支持`
    case 'tooLarge':
      return t`包解压后超过 64 MiB，没有读`
    case 'unknown':
      return t`认不出这个文件`
  }
}

export function problemText(problem: CategoryProblem): string {
  switch (problem.kind) {
    case 'hashMismatch':
      return t`校验不通过，包坏了或被改过`
    case 'missing':
      return t`包里缺这一类的文件`
    case 'invalid':
      return t`内容读不出来`
    case 'unavailable':
      return t`本机服务没连上`
    case 'locked':
      return t`输入备份口令后才能看`
    case 'badPassphrase':
      return t`口令不对`
  }
}

export function skipText(state: RowState): string {
  switch (state.status) {
    case 'same':
      return t`本机已有，内容相同`
    case 'duplicate':
      return t`文件里重复`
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
    case 'adapterAccount':
      return t`交易所账户，不从文件导`
    case 'install':
      return t`没装，到「扩展」页安装`
  }
}

/** 本机服务回的错误码（密钥的导出导入），写成人话。 */
export function serviceErrorText(code: string): string {
  switch (code) {
    case 'offline':
      return t`本机服务没连上`
    case 'passphrase_required':
      return t`要先输入口令`
    case 'passphrase_short':
      return t`口令至少 8 个字符`
    case 'bad_passphrase':
      return t`口令不对`
    case 'vault_unavailable':
      return t`保险箱用不了，只有桌面版能存密钥`
    default:
      return t`本机服务没接受（${code}）`
  }
}
