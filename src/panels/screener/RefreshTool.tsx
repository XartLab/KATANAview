// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { PanelContext } from '../kit/types'
import { refreshEntries, refreshLabel } from './screener-menus'

/** 自动刷新的档位。 */
export function RefreshTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const label = refreshLabel(ctx.settings.refresh)
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t`自动刷新：${label}`}
      label={
        <>
          {t`刷新`} {label}
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={refreshEntries(ctx)}
    />
  )
}
