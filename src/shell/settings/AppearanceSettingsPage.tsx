// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useSyncExternalStore } from 'react'
import { AGENT_REPLY_LANGUAGES, decodeAgentReplyLanguage } from '../../i18n/agent-language'
import { catalogs } from '../../i18n/i18n'
import { BUILTIN_LOCALE_NAMES, decodeLanguage } from '../../i18n/locale'
import { type MessageClass } from '../../i18n/message-class'
import { packsStore } from '../../connections/service/packs'
import { THEMES, isTheme, packPalettes } from '../../styles/appearance'
import { DEFAULT_CUSTOM_COLORS, SCHEME_IDS, schemeChoice, schemeOf } from '../../styles/trade-colors'
import { Button } from '../../ui/Button'
import { CustomColorRow } from './CustomColorRow'
import { SCHEME_NAMES } from './scheme-names'
import { Select } from '../../ui/Select'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 外观」（#370、#371、#382、#456）：主题、涨跌颜色、界面语言与减少透明度。TradingView 的网页版把 Light / Dark 开关放在左上角按钮的下拉菜单里
// （2026-10-17 读自 https://in.tradingview.com/support/solutions/43000478062 ）；OpenMarket 的界面里没有主题入口（2026-10-17 实测）。
// 我们多一个「减少透明度」，所以和声音、时区一样是设置窗口的一页（原来是「菜单 › 外观」一个小对话框，内容与行为不变）。
// 跟账户走，所有工作区和标签页共用；切换只换根节点上的 data-theme，不重排、不重建画布。设置项的 id 在 settings-pages.ts 的登记表里。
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
      t({ message: '菜单、按钮、标签跟随界面语言', context: 'tooltip' }),
    ],
    ['tooltip', 'translateTooltip', t`翻译提示`, t({ message: '悬停提示跟随界面语言', context: 'tooltip' })],
    [
      'newdata',
      'translateNewData',
      t`翻译新建数据的名字`,
      t({
        message: '新建名称默认跟界面语言',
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
                message: 'Graphite 冷灰暗色 · Paper 浅色 · Console 暖黑',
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
                    message: '扩展配色，选无恢复主题色',
                    context: 'tooltip',
                  })
                : t({
                    message: '还没有配色扩展，去扩展里安装',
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
            <span className="kc-appearance-title">{t`配色`}</span>
          </div>
          <Segmented
            label={t`配色`}
            value={schemeOf(appearance)}
            options={SCHEME_IDS.map((id) => [id, i18n._(SCHEME_NAMES[id])] as const)}
            onValue={(value) => {
              const scheme = SCHEME_IDS.find((id) => id === value)
              if (scheme) controller.setAppearance(schemeChoice(scheme))
            }}
          />
          <Button
            size="sm"
            variant="link"
            disabled={appearance.tradeColors === null && appearance.updownChoice === 'auto'}
            onClick={() =>
              controller.setAppearance({
                updownChoice: 'auto',
                tradeColors: null,
                customColors: DEFAULT_CUSTOM_COLORS,
              })
            }
          >
            {t`恢复默认`}
          </Button>
          {schemeOf(appearance) === 'custom' && (
            <CustomColorRow
              value={appearance.customColors}
              onValue={(customColors) => controller.setAppearance({ customColors })}
            />
          )}
        </div>
      )}
      {show('language') && (
        <div className="kc-appearance-row">
          <div className="kc-appearance-text">
            <span className="kc-appearance-title">{t`界面语言`}</span>
            <span className="kc-appearance-hint">{t({ message: '跟随系统语言，不刷新页面', context: 'tooltip' })}</span>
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
                message: 'Agent 回复语言（跟随界面或选定）',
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
                message: '显示文案 id，方便核对译文',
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
                message: '关掉毛玻璃，显示实色',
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
