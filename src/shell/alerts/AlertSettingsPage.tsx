// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { TOAST_MAX, TOAST_POSITIONS, TOAST_SECONDS, type ToastPosition } from '../../panels/kit/alerts/alert-prefs'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { desktopPermission } from './alert-notify'
import type { SettingsPageProps } from '../settings/settings-types'

// 「设置 › 告警」（#535）：照 TradingView 图表设置的 Alerts 一节（告警线颜色、只显示生效的告警、弹窗自动收起，
// 2026-10-22 读自其帮助中心 43000707656、43000748166、43000737982）与 ATAS 的桌面通知（Common Settings 的 Show、Duration、
// Max. Count、Position，8.0.12 加左右两侧；#747）。ATAS 的位置只分左右，我们按四个角给。跟账户走，所有工作区共用。
// 设置项的 id 在 settings-pages.ts 的登记表里。

/** 主题的琥珀色（--signal-amber）：没自己选颜色时取色框里显示它。 */
const THEME_AMBER = '#ffc03a'

const PERMISSION_HINT = {
  granted: msg`触发时也弹一条系统通知，页面在后台也看得到`,
  default: msg`打开时浏览器会问一次能不能发通知`,
  denied: msg`浏览器拒绝了通知：在浏览器的网站设置里允许以后再开`,
  unsupported: msg`这个浏览器不支持系统通知`,
} satisfies Record<ReturnType<typeof desktopPermission>, unknown>

const POSITION_NAMES = {
  'bottom-right': msg`右下`,
  'bottom-left': msg`左下`,
  'top-right': msg`右上`,
  'top-left': msg`左上`,
} satisfies Record<ToastPosition, unknown>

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
            {t`提醒线颜色`}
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
              aria-label={t`提醒线颜色`}
              value={prefs.lineColor ?? THEME_AMBER}
              onChange={(event) => controller.setAlertPrefs({ lineColor: event.target.value })}
            />
          </span>
        </div>
      )}
      {show('onlyActive') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`只画生效的提醒`}
            <small>{prefs.onlyActive ? t`停止、已触发、已过期的不画` : t`不生效的也画，颜色淡、不能拖`}</small>
          </span>
          <Toggle
            checked={prefs.onlyActive}
            label={t`只画生效的提醒`}
            onChange={(on) => controller.setAlertPrefs({ onlyActive: on })}
          />
        </div>
      )}
      {show('autoHide') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`提示自动收起`}
            <small>{prefs.autoHide ? t`${prefs.toastSeconds} 秒后收起` : t`一直留着，点 × 或「全部关掉」才收`}</small>
          </span>
          <Toggle
            checked={prefs.autoHide}
            label={t`提示自动收起`}
            onChange={(on) => controller.setAlertPrefs({ autoHide: on })}
          />
        </div>
      )}
      {show('toastSeconds') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`提示显示时长`}
            <small>{prefs.autoHide ? t`一条提示显示几秒` : t`自动收起关着，这项不起作用`}</small>
          </span>
          <NumberInput
            size="sm"
            width={80}
            label={t`提示显示时长`}
            unit={t`秒`}
            min={TOAST_SECONDS.min}
            max={TOAST_SECONDS.max}
            value={prefs.toastSeconds}
            disabled={!prefs.autoHide}
            onValue={(toastSeconds) => controller.setAlertPrefs({ toastSeconds })}
          />
        </div>
      )}
      {show('toastMax') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`最多同时显示`}
            <small>{t`再来新的，最旧的一条先收起；触发记录照旧留着`}</small>
          </span>
          <NumberInput
            size="sm"
            width={80}
            label={t`最多同时显示`}
            unit={t`条`}
            min={TOAST_MAX.min}
            max={TOAST_MAX.max}
            value={prefs.toastMax}
            onValue={(toastMax) => controller.setAlertPrefs({ toastMax })}
          />
        </div>
      )}
      {show('toastPosition') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">{t`提示位置`}</span>
          <Segmented
            label={t`提示位置`}
            value={prefs.toastPosition}
            options={TOAST_POSITIONS.map((position) => [position, i18n._(POSITION_NAMES[position])] as const)}
            onValue={(value) => controller.setAlertPrefs({ toastPosition: value as ToastPosition })}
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
