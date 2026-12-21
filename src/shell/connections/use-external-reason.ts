// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { datasetName } from '../../connections/sources/dataset-names'
import { externalSourceName } from '../../connections/agent/agent-trust'
import { knownDataset } from '../../connections/sources/sources'

/**
 * 为什么这次先问（#713）：Agent 读过外部内容，写成「读过外部内容：新闻」，给待确认卡片与试穿条用。
 * 没读过（或没有记录）是 null。名字照 connections/agent-trust.ts 登记的；没登记的用服务报的名字，再没有就是编号。
 */
export function useExternalReason(ids: readonly string[] | undefined): string | null {
  const { i18n, t } = useLingui()
  if (!ids || ids.length === 0) return null
  const names = ids
    .map((id) =>
      externalSourceName(i18n, id, knownDataset(id) ? datasetName(i18n, id, knownDataset(id)?.spec.name) : undefined),
    )
    .join(t({ message: '、', context: '列举' }))
  return t`读过外部内容：${names}`
}
