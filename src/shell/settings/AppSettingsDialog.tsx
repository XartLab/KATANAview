// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'
import { SETTINGS_PAGES, settingsPageGroups, settingsSearchable } from './settings-pages'
import { lastSettingsPage, rememberSettingsPage } from './settings-memory'
import { searchPages } from './settings-search'

// 「菜单 › 设置…」：一个大窗口，左栏分页、左栏顶上搜索（#397、#398）。结构照 macOS 系统设置（搜索框在侧栏顶上，搜的是所有页）。
// 左栏的页按钮跟面板设置栏的竖排页签栏同一套皮肤，底栏右边一个「完成」（#1832）。
// 页登记在 settings-pages.ts；搜索按设置项的标题与说明过滤，命中的页在左栏标出，右边只留命中的项；当前页没有命中就跳到第一个有命中的页。
// 打开时落在指定的页（initialPage），没指定就是上次看的那一页（settings-memory.ts，会话内记住，第一次是「通用」）；搜索框与命中每次从头来（父组件关了就卸载）。
export function AppSettingsDialog({
  controller,
  initialPage,
  entry,
  onClose,
}: {
  controller: ConsoleController
  /** 打开时落在哪一页（页 id）；认不出就是第一页。 */
  initialPage?: string
  /** 翻译页打开后选中哪条文案（文案 id）。 */
  entry?: string
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  const [selected, setSelected] = useState(initialPage ?? lastSettingsPage())
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  const hits = searchPages(settingsSearchable(i18n), query)
  const pageGroups = settingsPageGroups(SETTINGS_PAGES)
  const picked = SETTINGS_PAGES.find((page) => page.id === selected) ?? SETTINGS_PAGES[0]
  const current = searching && !hits.has(picked.id) ? SETTINGS_PAGES.find((page) => hits.has(page.id)) : picked
  const visible = current ? hits.get(current.id) : undefined
  useEffect(() => rememberSettingsPage(picked.id), [picked.id])
  return (
    <ConsoleDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t`设置`}
      plain
      description={t({
        message: '修改整个应用的设置，改动即时生效；左栏选页，左栏顶上搜索所有页。',
        context: 'tooltip',
      })}
      width={current?.wide ? 1100 : 760}
      height={current?.wide ? 680 : 540}
      className="kc-settings kc-app-settings"
      footer={<Button onClick={onClose}>{t`完成`}</Button>}
    >
      <div className="kc-settings-body">
        <nav className="kc-settings-nav" aria-label={t`设置页`}>
          <div className="kc-app-settings-search">
            <TextInput
              aria-label={t`搜索设置`}
              placeholder={t`搜索设置`}
              value={query}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {pageGroups.map((group) => (
            <div key={group.id} role="group" aria-label={i18n._(group.name)}>
              <p className="kc-settings-nav-group" aria-hidden="true">
                {i18n._(group.name)}
              </p>
              {group.pages.map((page) => (
                <button
                  type="button"
                  key={page.id}
                  className="k-rail-item"
                  aria-current={page.id === current?.id ? 'true' : undefined}
                  data-hit={searching && hits.has(page.id) ? 'true' : undefined}
                  onClick={() => setSelected(page.id)}
                >
                  <page.icon size={16} aria-hidden="true" />
                  <span>{i18n._(page.title)}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <section className="kc-settings-panel" aria-label={current ? i18n._(current.title) : t`设置`}>
          {current && visible ? (
            <>
              <header className="kc-settings-page-head">
                <h3>{i18n._(current.title)}</h3>
              </header>
              <div className="kc-settings-content">
                <current.Page controller={controller} show={(itemId) => visible.has(itemId)} entry={entry} />
              </div>
            </>
          ) : (
            <p className="kc-settings-empty" role="status">
              {t`没有匹配的设置`}
            </p>
          )}
        </section>
      </div>
    </ConsoleDialog>
  )
}
