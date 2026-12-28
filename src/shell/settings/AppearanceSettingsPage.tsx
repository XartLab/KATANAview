// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useSyncExternalStore } from 'react'
import { AGENT_REPLY_LANGUAGES, decodeAgentReplyLanguage } from '../../i18n/agent-language'
import { catalogs } from '../../i18n/i18n'
import { BUILTIN_LOCALE_NAMES, decodeLanguage } from '../../i18n/locale'
import { type MessageClass } from '../../i18n/message-class'
import { packsStore } from '../../connections/service/packs'
import { THEMES, isTheme, isUpDown, packPalettes } from '../../styles/appearance'
import { Select } from '../../ui/Select'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 外观」（#370、#371、#382、#456）：主题、涨跌颜色、界面语言与减少透明度。TradingView 的网页版把 Light / Dark 开关放在左上角按钮的下拉菜单里
// （2026-10-17 读自 https://in.tradingview.com/support/solutions/43000478062 ）；OpenMarket 的界面里没有主题入口（2026-10-17 实测）。
// 我们多一个「减少透明度」，所以和声音、时区一样是设置窗口的一页（原来是「菜单 › 外观」一个小对话框，内容与行为不变）。
// 跟账户走，所有工作区和标签页共用；切换只换根节点上的 data-theme，不重排、不重建画布。设置项的 id 在 settings-pages.ts 的登记表里。
const UPDOWN_OPTIONS = [
  ['auto', msg`跟市场`],
  ['intl', msg`绿涨红跌`],
  ['cn', msg`红涨绿跌`],
] as const

export function AppearanceSettingsPage({ controller, show }: SettingsPageProps) {
  const { t, i18n } = useLingui()
  // 用户新建、删除语言时语言选项跟着变
  useSyncExternalStore(catalogs.subscribe, catalogs.version, catalogs.version)
  // 扩展登记的配色随登记表变（装、卸载）：订阅清单，重画时再读 packPalettes()。
  useSyncExternalStore(packsStore.subscribe, packsStore.get, packsStore.get)
  const palettes = packPalettes()
  const appearance = useSelector(controller.store, (state) => state.prefs.appearance)
  const language = useSelector(controller.store, (state) => state.prefs.language)
  const inspect = useSelector(controller.store, (state) => state.prefs.inspect)
  const translate = useSelector(controller.store, (state) => state.prefs.translate)
  const agentReplyLanguage = useSelector(controller.store, (state) => state.prefs.agentReplyLanguage)
  const replyOptions = AGENT_REPLY_LANGUAGES.map(
    (id) => [id, id === 'follow' ? t`跟随界面` : BUILTIN_LOCALE_NAMES[id]] as const,
  )
  const translateRows: readonly (readonly [MessageClass, string, string, string])[] = [
    [
      'interface',
      'translateInterface',
      t`翻译界面`,
      t({ message: '菜单、按钮、标签。关了显示中文原文，提示和新建的名字不受影响。', context: 'tooltip' }),
    ],
    [
      'tooltip',
      'translateTooltip',
      t`翻译提示`,
      t({ message: '悬停提示和说明文字。关了显示中文原文，界面和新建的名字不受影响。', context: 'tooltip' }),
    ],
    [
      'newdata',
      'translateNewData',
      t`翻译新建数据的名字`,
      t({
        message: '新建的工作区、连接等的默认名。没改过名的跟着界面语言变，改过的照你写的显示；关了显示中文。',
        context: 'tooltip',
      }),
    ],
  ]
  return (
    <div className="kc-settings-rows">
      {show('theme') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`主题`}</span>
            <span className="kc-appearance-hint">
              {t({
                message:
                  'Graphite 是冷灰中性暗色，菜单、对话框、顶栏用毛玻璃；Paper 是纸面暖白的浅色，版式跟 Graphite 一样；Console 是原来的暖黑。',
                context: 'tooltip',
              })}
            </span>
          </div>
          <Segmented
            label={t`主题`}
            value={appearance.theme}
            options={THEMES}
            onValue={(theme) => {
              if (isTheme(theme)) controller.setAppearance({ theme })
            }}
          />
        </div>
      )}
      {show('palette') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`扩展配色`}</span>
            <span className="kc-appearance-hint">
              {palettes.length > 0
                ? t({
                    message: '盖在当前主题上的一套颜色，来自已装的扩展；选「无」回到主题自己的颜色。',
                    context: 'tooltip',
                  })
                : t({
                    message: '还没有扩展带配色；在「设置 › 扩展」里装带配色的扩展后，这里就能选。',
                    context: 'tooltip',
                  })}
            </span>
          </div>
          <Select
            label={t`扩展配色`}
            value={appearance.palette ?? ''}
            options={[
              ['', t`无`],
              ...palettes.map((palette) => [palette.key, `${palette.name}（${palette.pack}）`] as const),
            ]}
            width={220}
            disabled={palettes.length === 0}
            onValue={(value) => controller.setAppearance({ palette: value === '' ? null : value })}
          />
        </div>
      )}
      {show('updown') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`涨跌颜色`}</span>
            <span className="kc-appearance-hint">
              {t({
                message:
                  '跟市场（默认）：A 股看板红涨绿跌，其余绿涨红跌。选了另外两项，所有面板和图表都照它换，逐笔成交与市场深度里的主动买、买盘跟着涨的颜色走；错误提示的红不变。',
                context: 'tooltip',
              })}
            </span>
          </div>
          <Segmented
            label={t`涨跌颜色`}
            value={appearance.updownChoice}
            options={UPDOWN_OPTIONS.map(([value, label]) => [value, i18n._(label)] as const)}
            onValue={(updownChoice) => {
              if (isUpDown(updownChoice)) controller.setAppearance({ updownChoice })
            }}
          />
        </div>
      )}
      {show('language') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`界面语言`}</span>
            <span className="kc-appearance-hint">
              {t({ message: '跟随系统时按浏览器的语言，认不出的用中文。切换不刷新页面。', context: 'tooltip' })}
            </span>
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
      {translateRows.map(
        ([name, id, title, hint]) =>
          show(id) && (
            <div className="kc-appearance-row" key={id}>
              <div className="kc-appearance-text">
                <span className="kc-appearance-title">{title}</span>
                <span className="kc-appearance-hint">{hint}</span>
              </div>
              <Toggle checked={translate[name]} label={title} onChange={(on) => controller.setTranslate(name, on)} />
            </div>
          ),
      )}
      {show('agentReplyLanguage') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`Agent 回复语言`}</span>
            <span className="kc-appearance-hint">
              {t({
                message:
                  '告诉 Agent 回复你时用哪种语言，Agent 经 window.katana 读到。跟随界面时界面是什么语言就用什么语言；不改界面。',
                context: 'tooltip',
              })}
            </span>
          </div>
          <Segmented
            label={t`Agent 回复语言`}
            value={agentReplyLanguage}
            options={replyOptions}
            onValue={(value) => controller.setAgentReplyLanguage(decodeAgentReplyLanguage(value))}
          />
        </div>
      )}
      {show('inspect') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`检查模式`}</span>
            <span className="kc-appearance-hint">
              {t({
                message:
                  '给做翻译的人：开了以后界面语言里多一个「文案 id」，选它每段文字都显示成对应的文案 id（⟦#ab12cd⟧ 或 ⟦study.rsi.title⟧），看得出每段字是哪一条文案。',
                context: 'tooltip',
              })}
            </span>
          </div>
          <Toggle checked={inspect} label={t`检查模式`} onChange={(next) => controller.setInspect(next)} />
        </div>
      )}
      {show('transparency') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`减少透明度`}</span>
            <span className="kc-appearance-hint">
              {t({
                message: '毛玻璃变成实色。系统开了「降低透明度」时不管这里怎么设都是实色；Console 本来就没有玻璃。',
                context: 'tooltip',
              })}
            </span>
          </div>
          <Toggle
            checked={appearance.reduceTransparency}
            label={t`减少透明度`}
            onChange={(reduceTransparency) => controller.setAppearance({ reduceTransparency })}
          />
        </div>
      )}
    </div>
  )
}
