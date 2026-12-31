// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'

export function useInsightLabels() {
  const { t } = useLingui()
  return {
    explain: t`分析`,
    stop: t`停止`,
    retry: t`重试`,
    loading: t`正在分析`,
    error: t`分析失败`,
    empty: t`暂无可用读数`,
  }
}
