// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  MAX_SOURCES,
  type CardStatus,
  type ReadFailure,
  type StrippedField,
} from '../../connections/sources/custom-source-transfer'

// 数据源批量导出导入（#3015）界面上的话：去掉的凭据在哪、整包读不了的原因、每张卡的状态。导出与导入两块共用。

/** 键路径里只是层级的那几段（datasets、records、history、url、query）不写，留下数据集或 schema 的名字。 */
const STRUCTURAL = new Set(['datasets', 'records', 'history', 'url', 'query'])

/** 去掉的一项在它那一组里怎么说：URL 参数 apikey、固定参数 token、URL 用户名与密码。 */
function strippedItem(item: StrippedField): string {
  switch (item.where) {
    case 'url':
      return t`URL 参数 ${item.name}`
    case 'query':
      return t`固定参数 ${item.name}`
    default:
      return t`URL 用户名与密码`
  }
}

/** 去掉的几项按数据集（或记录型 schema）归成一句：cn.indices：URL 参数 apikey、固定参数 token；bars：URL 用户名与密码。 */
export function strippedSummary(items: readonly StrippedField[]): string {
  const groups = new Map<string, string[]>()
  for (const item of items) {
    const owner = item.path.filter((part) => !STRUCTURAL.has(part)).join(' › ') || t`顶层`
    const text = strippedItem(item)
    const list = groups.get(owner) ?? []
    if (!list.includes(text)) list.push(text)
    groups.set(owner, list)
  }
  return [...groups].map(([owner, list]) => t`${owner}：${list.join('、')}`).join(t`；`)
}

/** 整个文件读不了的原因。 */
export function readFailureText(reason: ReadFailure, extra: { version?: number; count?: number }): string {
  switch (reason) {
    case 'empty':
      return t`文件是空的`
    case 'tooLarge':
      return t`文件太大：ZIP 最多 4 MiB，单个 .yaml 最多 1 MiB`
    case 'notZip':
      return t`认不出这个文件：要 .zip 或 .yaml`
    case 'backup':
      return t`这是整包备份，到「设置 › 导入与备份」导入`
    case 'other':
      return t`这个 ZIP 不是数据源配置包`
    case 'version':
      return t`配置包的版本是 ${extra.version ?? '?'}，这一版只认 1`
    case 'tooMany':
      return t`包里有 ${extra.count ?? '?'} 份配置，一次最多 ${MAX_SOURCES} 份，请分开打包`
    default:
      return t`包里没有数据源配置（.yaml）`
  }
}

/** 卡右上角的标签：几个字说清能不能导。 */
export function statusLabel(status: CardStatus | undefined): string {
  switch (status) {
    case 'new':
      return t`新建`
    case 'exists':
      return t`撞名`
    case 'reserved':
      return t`内置 id`
    case 'duplicate':
      return t`包内重名`
    case 'badId':
      return t`标识不合规`
    case 'checking':
    case undefined:
      return t`检查中`
    default:
      return t`不能导入`
  }
}

export const statusTone = (status: CardStatus | undefined) =>
  status === 'new'
    ? ('ok' as const)
    : status === 'exists' || status === 'reserved' || status === 'duplicate' || status === 'badId'
      ? ('warn' as const)
      : status === 'invalid' || status === 'unreadable'
        ? ('danger' as const)
        : ('neutral' as const)
