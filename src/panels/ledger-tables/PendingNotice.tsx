// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelContext } from '../kit/types'

// 表上方的「Agent 补录了 N 笔，待你确认」提示条：交易表和交易日志共用；点「查看…」打开待确认批次对话框（PendingDialog）。

export function PendingNotice({ ctx, count }: { ctx: PanelContext; count: number }) {
  const { t } = useLingui()
  if (count === 0) return null
  return (
    <div className="kc-lt-pending" role="status">
      <span>{t`Agent 补录了 ${plural(count, { other: '# 笔' })}，待你确认`}</span>
      <Button size="sm" variant="primary" onClick={() => ctx.openPanelDialog('pending')}>
        {t`查看…`}
      </Button>
    </div>
  )
}
