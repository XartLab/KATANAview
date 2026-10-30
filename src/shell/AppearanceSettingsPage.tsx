// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { catalogs } from '../i18n/i18n'
import { decodeLanguage } from '../i18n/locale'
import { THEMES, isTheme, isUpDown } from '../styles/appearance'
import { Segmented } from '../ui/Segmented'
import { Toggle } from '../ui/Toggle'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 外观」（#370、#371、#382、#456）：主题、涨跌颜色、界面语言与减少透明度。TradingView 的网页版把 Light / Dark 开关放在左上角按钮的下拉菜单里
// （2026-10-17 读自 https://in.tradingview.com/support/solutions/43000478062 ）；OpenMarket 的界面里没有主题入口（2026-10-17 实测）。
// 我们多一个「减少透明度」，所以和声音、时区一样是设置窗口的一页（原来是「菜单 › 外观」一个小对话框，内容与行为不变）。
// 跟账户走，所有工作区和标签页共用；切换只换根节点上的 data-theme，不重排、不重建画布。设置项的 id 在 settings-pages.ts 的登记表里。
const UPDOWN_OPTIONS = [
  ['intl', '绿涨红跌'],
  ['cn', '红涨绿跌'],
] as const

export function AppearanceSettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const language = useSelector(controller.store, (state) => state.prefs.language)
  const inspect = useSelector(controller.store, (state) => state.prefs.inspect)
  return (
    <div className="kc-settings-rows">
      {show('theme') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">主题</span>
            <span className="kc-appearance-hint">
              Graphite 是冷灰中性暗色，菜单、对话框、顶栏用毛玻璃；Console 是原来的暖黑。
            </span>
          </div>
          <Segmented
            label="主题"
            value={appearance.theme}
            options={THEMES}
            onValue={(theme) => {
              if (isTheme(theme)) controller.setAppearance({ theme })
            }}
          />
        </div>
      )}
      {show('updown') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">涨跌颜色</span>
            <span className="kc-appearance-hint">
              绿涨红跌（默认）或红涨绿跌（A
              股、东方财富、同花顺的习惯）。所有面板和图表一起换，逐笔成交与市场深度里的主动买、买盘跟着涨的颜色走；错误提示的红不变。
            </span>
          </div>
          <Segmented
            label="涨跌颜色"
            value={appearance.updown}
            options={UPDOWN_OPTIONS}
            onValue={(updown) => {
              if (isUpDown(updown)) controller.setAppearance({ updown })
            }}
          />
        </div>
      )}
      {show('language') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`界面语言`}</span>
            <span className="kc-appearance-hint">{t`跟随系统时按浏览器的语言，认不出的用中文。切换不刷新页面。`}</span>
          </div>
          <Segmented
            label={t`界面语言`}
            value={language}
            options={[
              ['system', t`跟随系统`],
              ...catalogs.locales(inspect).map(({ tag, name }) => [tag, name] as const),
            ]}
            onValue={(value) => controller.setLanguage(decodeLanguage(value))}
          />
        </div>
      )}
      {show('inspect') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`检查模式`}</span>
            <span className="kc-appearance-hint">
              {t`给做翻译的人：开了以后界面语言里多一个「文案 id」，选它每段文字都显示成对应的文案 id（⟦#ab12cd⟧ 或 ⟦study.rsi.title⟧），看得出每段字是哪一条文案。`}
            </span>
          </div>
          <Toggle checked={inspect} label={t`检查模式`} onChange={(next) => controller.setInspect(next)} />
        </div>
      )}
      {show('transparency') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">减少透明度</span>
            <span className="kc-appearance-hint">
              毛玻璃变成实色。系统开了「降低透明度」时不管这里怎么设都是实色；Console 本来就没有玻璃。
            </span>
          </div>
          <Toggle
            checked={appearance.reduceTransparency}
            label="减少透明度"
            onChange={(reduceTransparency) => controller.setAppearance({ reduceTransparency })}
          />
        </div>
      )}
    </div>
  )
}
