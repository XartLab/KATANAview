// SPDX-License-Identifier: AGPL-3.0-only
import { SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { PanelContext } from '../kit/types'

// 工具条上的搜索框（#235）：只搜消息，输入时直接改面板的 query 设置。

export function LogSearch({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  return (
    <SearchField
      size="sm"
      className="kc-logs-search w-40"
      label={t`搜索消息`}
      labels={{ clear: t`清空搜索` }}
      value={String(ctx.settings.query)}
      maxLength={200}
      onValueChange={(value) => ctx.dispatch({ type: 'set', key: 'query', value })}
    />
  )
}
