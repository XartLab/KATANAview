// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../ui/Button'
import { Toggle } from '../ui/Toggle'
import { desktopPermission } from './alert-notify'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 告警」（#535）：照 TradingView 图表设置的 Alerts 一节（告警线颜色、只显示生效的告警、弹窗自动收起，
// 2026-10-22 读自其帮助中心 43000707656、43000748166、43000737982）与 ATAS 的桌面通知（Show）。跟账户走，所有工作区共用。
// 设置项的 id 在 settings-pages.ts 的登记表里。

/** 主题的琥珀色（--signal-amber）：没自己选颜色时取色框里显示它。 */
const THEME_AMBER = '#ffc03a'

const PERMISSION_HINT = {
  granted: msg`触发时也弹一条系统通知，页面在后台也看得到`,
  default: msg`打开时浏览器会问一次能不能发通知`,
  denied: msg`浏览器拒绝了通知：在浏览器的网站设置里允许以后再开`,
  unsupported: msg`这个浏览器不支持系统通知`,
} satisfies Record<ReturnType<typeof desktopPermission>, unknown>

export function AlertSettingsPage({ controller, show }: SettingsPageProps) {
  const { i18n, t } = useLingui()
  const prefs = useSelector(controller.store, (state) => state.prefs.alertPrefs)
  // 权限只在开关时会变（或者用户去浏览器设置里改），记在这里让提示跟上。
  const [permission, setPermission] = useState(desktopPermission)
  const toggleDesktop = async (on: boolean) => {
    if (!on) return controller.setAlertPrefs({ desktop: false })
    const next = permission === 'default' ? await Notification.requestPermission() : permission
    setPermission(next)
    if (next === 'granted') controller.setAlertPrefs({ desktop: true })
  }
  return (
    <div className="kc-settings-rows">
      {show('lineColor') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`告警线颜色`}
            <small>{prefs.lineColor ?? t`跟主题（琥珀色）`}</small>
          </span>
          <span className="kc-field-color">
            {prefs.lineColor && (
              <Button size="sm" onClick={() => controller.setAlertPrefs({ lineColor: null })}>
                {t`跟主题`}
              </Button>
            )}
            <input
              type="color"
              aria-label={t`告警线颜色`}
              value={prefs.lineColor ?? THEME_AMBER}
              onChange={(event) => controller.setAlertPrefs({ lineColor: event.target.value })}
            />
          </span>
        </div>
      )}
      {show('onlyActive') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`只画生效的告警`}
            <small>{prefs.onlyActive ? t`停止、已触发、已过期的不画` : t`不生效的也画，颜色淡、不能拖`}</small>
          </span>
          <Toggle
            checked={prefs.onlyActive}
            label={t`只画生效的告警`}
            onChange={(on) => controller.setAlertPrefs({ onlyActive: on })}
          />
        </div>
      )}
      {show('autoHide') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`提示自动收起`}
            <small>{prefs.autoHide ? t`10 秒后收起` : t`一直留着，点 × 或「全部关掉」才收`}</small>
          </span>
          <Toggle
            checked={prefs.autoHide}
            label={t`提示自动收起`}
            onChange={(on) => controller.setAlertPrefs({ autoHide: on })}
          />
        </div>
      )}
      {show('desktop') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`系统通知`}
            <small>{i18n._(PERMISSION_HINT[permission])}</small>
          </span>
          <Toggle
            checked={prefs.desktop && permission === 'granted'}
            disabled={permission === 'unsupported' || permission === 'denied'}
            label={t`系统通知`}
            onChange={(on) => void toggleDesktop(on)}
          />
        </div>
      )}
    </div>
  )
}
