// SPDX-License-Identifier: AGPL-3.0-only
import type { DataGridTexts } from '@katana-ui/react/blocks'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

/**
 * 表「没画出来」的提示文案：compact 分量只留前几行时写「另有 N 行」，列放不下被收起时表头右端写「+N 列」，展开后写「收起」。
 * KatanaUI 的 DataGrid 默认是英文（+N cols），中文由调用方传（KatanaUI 约定）；两处接表的地方（分析表、面板表）共用这一份。
 * 不静默截断的出处：docs/agents/invariants.md「不悄悄截断」。
 */
export function useGridCountTexts(): Pick<DataGridTexts, 'moreRows' | 'moreColumns' | 'collapseColumns'> {
  const { t } = useLingui()
  return {
    moreRows: (hidden) => t`另有 ${plural(hidden, { other: '# 行' })}`,
    moreColumns: (hidden) => t`+${hidden} 列`,
    collapseColumns: t({ message: '收起', context: '表头的列胶囊' }),
  }
}
