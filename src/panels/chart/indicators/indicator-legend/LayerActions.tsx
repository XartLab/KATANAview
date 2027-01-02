// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Braces, Eye, Settings2, X } from 'lucide-react'
import { iconButtonClass } from '../../../../ui/IconButton'
import type { LegendRowActions } from './legend-contract'

/** 图例行悬停出的按钮：设置、打开代码（自己写的脚本才有）、显示 / 隐藏、移除。 */
export function LayerActions({
  id,
  hidden,
  settings,
  scriptId,
  actions,
}: {
  id: string
  hidden: boolean
  settings: string
  scriptId?: string
  actions: LegendRowActions
}) {
  const { t } = useLingui()
  return (
    <span className="kc-legend-actions">
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={settings}
        title={settings}
        onClick={() => actions.onSettings(id)}
      >
        <Settings2 />
      </button>
      {scriptId && (
        <button
          type="button"
          className={iconButtonClass()}
          aria-label={t`打开代码`}
          title={t`打开代码`}
          onClick={() => actions.onCode(id, scriptId)}
        >
          <Braces />
        </button>
      )}
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={hidden ? t`显示` : t`隐藏`}
        title={hidden ? t({ message: '显示', context: 'tooltip' }) : t({ message: '隐藏', context: 'tooltip' })}
        onClick={() => actions.onToggle(id, !hidden)}
      >
        <Eye />
      </button>
      <button
        type="button"
        className={iconButtonClass()}
        aria-label={t`移除`}
        title={t({ message: '移除', context: 'tooltip' })}
        onClick={() => actions.onRemove(id)}
      >
        <X />
      </button>
    </span>
  )
}
