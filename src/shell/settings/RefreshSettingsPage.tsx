// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import {
  SECONDS_MAX,
  SECONDS_MIN,
  refreshSettings,
  type PanelRefreshKey,
  type RefreshPatch,
} from '../../connections/service/refresh-settings'
import { useRefreshSettings } from '../../connections/service/use-refresh-settings'
import { Slider } from '../../ui/Slider'
import { Toggle } from '../../ui/Toggle'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 行情刷新」（#2926）：实时行情开关与两个轮询间隔、面板自动刷新的总开关与逐个开关、分时与日 K 的传输压缩。
// 照 TSP 的「实时监控」「网络设置」页（只看思路）。设置存在本机服务里（轮询在那边跑），这里读写同一份；改了马上生效，没有保存按钮。
// 间隔拖动时只改显示，松手再存。运行中心、DOM 资金费率、通达信灯这类基础设施轮询不受这里管。设置项的 id 在 settings-pages.ts 的登记表里。

const PANELS: readonly PanelRefreshKey[] = ['screener', 'hot', 'news', 'details', 'columns']

export function RefreshSettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const { settings, persistent, link } = useRefreshSettings()
  const [dragging, setDragging] = useState<{ key: 'quoteSeconds' | 'barSeconds'; value: number } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const ready = link === 'online'

  const save = async (patch: RefreshPatch) => {
    const result = await refreshSettings.save(patch)
    setFailure(result.ok ? null : result.message)
  }
  const names: Record<PanelRefreshKey, string> = {
    screener: t`屏幕`,
    hot: t`自选热榜`,
    news: t`新闻`,
    details: t`品种详情`,
    columns: t`涨跌列`,
  }
  const interval = (key: 'quoteSeconds' | 'barSeconds', label: string) => {
    const shown = dragging?.key === key ? dragging.value : settings[key]
    return (
      <span className="kc-refresh-slider">
        <Slider
          value={shown}
          min={SECONDS_MIN}
          max={SECONDS_MAX}
          label={label}
          onValue={(value) => setDragging({ key, value })}
          onCommit={(value) => {
            setDragging(null)
            void save({ [key]: value })
          }}
        />
        <output className="kc-refresh-value">{t`${shown} 秒`}</output>
      </span>
    )
  }

  return (
    <div className="kc-settings-rows">
      {!ready && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            <small role="status">{link === 'pending' ? t`正在读…` : t`本机服务没连上：连上以后才能看和改。`}</small>
          </span>
        </div>
      )}
      {show('realtime') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`实时行情`}
            <small>{t`关了不再定时取，面板留着最后的值`}</small>
          </span>
          {ready && (
            <Toggle checked={settings.realtime} label={t`实时行情`} onChange={(on) => void save({ realtime: on })} />
          )}
        </div>
      )}
      {show('quote') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`行情间隔`}
            <small>{t`盘中取实时行情的间隔`}</small>
          </span>
          {ready && interval('quoteSeconds', t`行情间隔`)}
        </div>
      )}
      {show('bars') && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            {t`分钟线间隔`}
            <small>{t`盘中取分钟线的间隔`}</small>
          </span>
          {ready && interval('barSeconds', t`分钟线间隔`)}
        </div>
      )}
      {show('panels') && (
        <section className="kc-refresh-section" aria-label={t`面板自动刷新`}>
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`面板自动刷新`}
              <small>{t`关了的面板只在打开时取一次`}</small>
            </span>
            {ready && (
              <Toggle
                checked={settings.panels.all}
                label={t`面板自动刷新`}
                onChange={(on) => void save({ panels: { all: on } })}
              />
            )}
          </div>
          {ready &&
            PANELS.map((key) => (
              <div key={key} className="kc-alert-row kc-refresh-sub">
                <span className="kc-alert-label">{names[key]}</span>
                <Toggle
                  checked={settings.panels[key]}
                  label={names[key]}
                  disabled={!settings.panels.all}
                  onChange={(on) => void save({ panels: { [key]: on } })}
                />
              </div>
            ))}
        </section>
      )}
      {show('compress') && (
        <section className="kc-refresh-section" aria-label={t`传输压缩`}>
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`传输压缩`}
              <small>{t`分时与日 K 发给页面时压缩，本机使用可以关`}</small>
            </span>
          </div>
          {ready && (
            <>
              <div className="kc-alert-row kc-refresh-sub">
                <span className="kc-alert-label">{t`分时`}</span>
                <Toggle
                  checked={settings.compress.intraday}
                  label={t`分时压缩`}
                  onChange={(on) => void save({ compress: { intraday: on } })}
                />
              </div>
              <div className="kc-alert-row kc-refresh-sub">
                <span className="kc-alert-label">{t`日 K`}</span>
                <Toggle
                  checked={settings.compress.daily}
                  label={t`日 K 压缩`}
                  onChange={(on) => void save({ compress: { daily: on } })}
                />
              </div>
            </>
          )}
        </section>
      )}
      {failure !== null && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            <small role="alert">{failure}</small>
          </span>
        </div>
      )}
      {ready && !persistent && (
        <div className="kc-alert-row">
          <span className="kc-alert-label">
            <small>{t`本机服务没有数据目录：设置只在这次运行里有效`}</small>
          </span>
        </div>
      )}
    </div>
  )
}
