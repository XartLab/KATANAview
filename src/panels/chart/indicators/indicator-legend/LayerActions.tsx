// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Eye, Settings2, X } from 'lucide-react'
import type { LegendRowActions } from './legend-contract'

/** 图例行悬停出的三个按钮：设置、显示 / 隐藏、移除。 */
export function LayerActions({
  id,
  hidden,
  settings,
  actions,
}: {
  id: string
  hidden: boolean
  settings: string
  actions: LegendRowActions
}) {
  const { t } = useLingui()
  return (
    <span className="kc-legend-actions">
      <Button
        variant="icon"
        size="icon"
        className="k-icon-btn"
        aria-label={settings}
        title={settings}
        onClick={() => actions.onSettings(id)}
      >
        <Settings2 />
      </Button>
      <Button
        variant="icon"
        size="icon"
        className="k-icon-btn"
        aria-label={hidden ? t`显示` : t`隐藏`}
        title={hidden ? t({ message: '显示', context: 'tooltip' }) : t({ message: '隐藏', context: 'tooltip' })}
        onClick={() => actions.onToggle(id, !hidden)}
      >
        <Eye />
      </Button>
      <Button
        variant="icon"
        size="icon"
        className="k-icon-btn"
        aria-label={t`移除`}
        title={t({ message: '移除', context: 'tooltip' })}
        onClick={() => actions.onRemove(id)}
      >
        <X />
      </Button>
    </span>
  )
}
