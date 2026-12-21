// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n } from '@lingui/core'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { datasetName } from '../../connections/sources/dataset-names'
import { datasetCandidates } from '../../connections/sources/sources'
import { serviceSources } from '../../connections/sources/service-sources'
import { renderProblem } from '../../i18n/problem'
import type { PageIssue } from '../../analysis/user-page'

// 设置 › 自建页面（#2783）的编辑器用的小工具：能选哪些数据集、校验问题按 path 归到表单上的哪一项。

export type DatasetChoice = {
  id: string
  name: string
  spec: DatasetSpec
  usable: boolean
  /** 取它必须给参数（板块类型、板块名这类，参数的 JSON Schema 里有 required）：自建页面还不能填参数，这种不能选。 */
  needsParams: boolean
}

/** 参数的 JSON Schema 里有没有必填项。 */
export const needsParams = (spec: DatasetSpec): boolean =>
  Array.isArray(spec.params.required) && spec.params.required.length > 0

/**
 * 服务报过的数据集（同一个编号由几个来源提供时列一次），表格形状的排前面、要参数的排最后：三种模板都是按行的表，时间序列、事件、热力格的数据集也能拼，
 * 但多半不是想要的。usable 是现在有没有连接提供它（没连上的照样能选、能存，预览里写缺什么）。
 */
export function datasetChoices(i18n: I18n, connections: readonly string[]): DatasetChoice[] {
  const seen = new Map<string, DatasetChoice>()
  for (const info of serviceSources.infos())
    for (const spec of info.datasets ?? []) {
      if (seen.has(spec.id)) continue
      const usable = datasetCandidates(spec.id, connections).some((item) => item.usable)
      seen.set(spec.id, {
        id: spec.id,
        name: datasetName(i18n, spec.id, spec.name),
        spec,
        usable,
        needsParams: needsParams(spec),
      })
    }
  // 能选的排前面：表格形状、不要参数的先列，再按编号。
  const rank = (choice: DatasetChoice) => (choice.needsParams ? 2 : (choice.spec.shape ?? 'table') === 'table' ? 0 : 1)
  return [...seen.values()].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** 校验问题按 path 归好：表单上每一项只取自己的那几条（path 等于它，或以「它.」开头）。 */
export function issuesAt(i18n: I18n, issues: readonly PageIssue[], path: string): string[] {
  return issues
    .filter((issue) => issue.path === path || issue.path.startsWith(`${path}.`))
    .map((issue) => renderProblem(issue.problem, i18n))
}
