// SPDX-License-Identifier: AGPL-3.0-only
import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown } from 'lucide-react'
import { Button, buttonClass } from '../../ui/Button'
import { MenuEntries } from './MenuEntries'
import { pageReset, type SettingsObject, type SettingsTab } from './settings-model'
import { templateEntries } from './TemplatesDialog'
import type { PanelContext } from './types'

// 设置栏的底栏（#1832，照 TradingView 设置窗的底栏）：左边「模板 ▾」「恢复默认」（当前页），右边「撤销本次修改」「完成」。
// 撤销本次修改 = 把这个面板的设置整份换回打开设置栏那一刻的样子（store 记的快照，走 panelAction 的 settingsRevert），栏保持开着；
// 没有改动时置灰。完成 = 关栏。栏窄到 320 时两组放不下一行，自己折成两行（flex-wrap），不丢按钮。

export function SettingsFooter({
  ctx,
  object,
  tab,
}: {
  ctx: PanelContext
  object: SettingsObject
  tab: SettingsTab | null
}) {
  const { t } = useLingui()
  const reset = pageReset(ctx.spec, ctx.instance.config, object, tab)
  return (
    <footer className="kc-dock-foot">
      <div className="kc-dock-foot-group">
        <Menu.Root modal={false}>
          <Menu.Trigger className={buttonClass({ size: 'sm' })} aria-label={t`模板`}>
            {t`模板`}
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="kc-menu-positioner" side="top" align="start" sideOffset={2}>
              <Menu.Popup className="k-pop" aria-label={t`模板`}>
                <MenuEntries entries={templateEntries(ctx)} />
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <Button size="sm" disabled={reset === null} onClick={() => reset && ctx.dispatch(reset)}>
          {t`恢复默认`}
        </Button>
      </div>
      <div className="kc-dock-foot-group">
        <Button
          size="sm"
          disabled={!ctx.settingsDock?.changed}
          onClick={() => ctx.dispatch({ type: 'settingsRevert' })}
        >
          {t`撤销本次修改`}
        </Button>
        <Button size="sm" variant="primary" onClick={() => ctx.dispatch({ type: 'settings', target: null })}>
          {t`完成`}
        </Button>
      </div>
    </footer>
  )
}
