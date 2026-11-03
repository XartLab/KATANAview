// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { TextInput } from '../../ui/TextInput'
import type { PanelContext } from '../kit/types'

// 工具条上的搜索框（#235）：只搜消息，输入时直接改面板的 query 设置。

export function LogSearch({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  return (
    <TextInput
      size="sm"
      className="kc-logs-search"
      type="search"
      aria-label={t`搜索消息`}
      placeholder={t`搜索消息`}
      value={String(ctx.settings.query)}
      maxLength={200}
      onChange={(event) => ctx.dispatch({ type: 'set', key: 'query', value: event.target.value })}
    />
  )
}
