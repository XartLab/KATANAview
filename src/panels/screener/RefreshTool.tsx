// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { usePanelRefresh } from '../../connections/service/use-refresh-settings'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { PanelContext } from '../kit/types'
import { refreshEntries, refreshLabel } from './screener-menus'

/** 自动刷新的档位。 */
export function RefreshTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const auto = usePanelRefresh('screener')
  const label = auto ? refreshLabel(ctx.settings.refresh) : refreshLabel('off')
  return (
    <DropdownTool
      className="kc-tool-text"
      title={auto ? t`自动刷新：${label}` : t`自动刷新：在设置里关了`}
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
