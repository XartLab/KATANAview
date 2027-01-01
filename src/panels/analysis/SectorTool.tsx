// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { PanelContext } from '../kit/types'

// 分析组件工具条上的板块（#444）：工具的定义里用到 /sector 才显示（spec.tsx 的 available）。
// 带同步的设置，在表里点一个题材写进来，同组的分析组件一起换；空串是没选（不筛），点 × 清掉。

export function SectorTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const value = String(ctx.settings.sector)
  return (
    <span className="kc-tool-channel" title={t`板块：在表里点一个题材换，同组的分析组件一起换`}>
      <span className="kc-tool-channel-label kc-tool-hint">{t`联动板块`}</span>
      <b>{value || t`全部`}</b>
      {value ? (
        <Button
          variant="icon"
          size="icon"
          className="kc-tool-channel-clear"
          aria-label={t`清除板块`}
          onClick={() => ctx.dispatch({ type: 'set', key: 'sector', value: '' })}
        >
          <X size={12} aria-hidden />
        </Button>
      ) : null}
    </span>
  )
}
