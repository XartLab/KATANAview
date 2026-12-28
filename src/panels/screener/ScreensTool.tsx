// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import type { PanelContext } from '../kit/types'
import { activeScreen, screenEntries } from './screener-menus'

/** 方案菜单：名字就是触发器（照 TradingView 筛选器左上角的方案名 ▾）。 */
export function ScreensTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const screens = useSelector(host.store, (state) => state.prefs.screens)
  const name = activeScreen(screens, ctx)?.name ?? t`未保存的方案`
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t`筛选方案：${name}`}
      label={
        <>
          <b>{name}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={screenEntries(ctx, host, screens)}
    />
  )
}
