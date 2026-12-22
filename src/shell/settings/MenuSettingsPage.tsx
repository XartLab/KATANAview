// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Eye, EyeOff } from 'lucide-react'
import { panelName } from '../../panels/registry'
import { Select } from '../../ui/Select'
import { activeWorkspace } from '../../workspace/model'
import { MENU_BADGE_SOURCES } from '../menus/menu-badges'
import { PinnedTools } from '../menus/PinnedTools'
import { SortableList } from '../SortableList'
import {
  reorderTopMenu,
  setTopMenuBadge,
  setTopMenuHidden,
  topMenuRows,
  type BadgeMode,
  type TopMenuRow,
} from '../menus/top-menu'
import { topMenuStore, useTopMenu } from '../menus/top-menu-store'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 菜单」（#2784，TSP T04）：顶栏上固定的面板，拖动（或键盘）排序、显示 / 隐藏、开数字徽标（关 / 显示 / 静音），右边实时预览顶栏。
// 改了就生效（同设置窗的别的页），所有工作区共用；固定哪些面板仍按工作区各自记（「新建」菜单里的图钉），这里列的是当前工作区固定的。
// 照 TSP 的 MenuSettings（shy3130/tick-stock-panel，MIT，读自 ef7a9c9c 的 frontend/src/pages/settings/MenuSettings.tsx）：拖动手柄、眼睛按钮、
// 监控页的数字提示开关。比它好的：所见即所得（右边的顶栏预览跟着变，徽标是真数）、每个有计数源的项都能开徽标、徽标有上限 99+ 且能静音、键盘也能排。

export function MenuSettingsPage({ controller, show }: SettingsPageProps) {
  const { t, i18n } = useLingui()
  const pinned = useSelector(controller.store, (state) => activeWorkspace(state.workspace).pinned)
  const prefs = useTopMenu()
  if (!show('order') && !show('badges')) return null
  const rows = topMenuRows(pinned, prefs)
  const hiddenCount = rows.filter((row) => row.hidden).length
  const badgeOptions = (what: string): (readonly [BadgeMode, string])[] => [
    ['off', t`不带徽标`],
    ['on', t`徽标：${what}`],
    ['muted', t`徽标：静音`],
  ]
  const badgeControl = (kind: string, name: string, badge: TopMenuRow['badge']) => {
    const source = MENU_BADGE_SOURCES[kind]
    return source ? (
      <Select
        value={badge}
        label={t`${name} 的数字徽标`}
        options={badgeOptions(i18n._(source.what))}
        onValue={(mode) => topMenuStore.set(setTopMenuBadge(topMenuStore.get(), kind, mode as BadgeMode))}
      />
    ) : (
      <span className="kc-menu-nobadge" title={t({ message: '这个面板没有可数的东西', context: 'tooltip' })}>
        {t`没有可数的`}
      </span>
    )
  }
  const empty = (
    <p className="kc-menu-empty" role="status">
      {t`这个工作区还没有固定到顶栏的面板。在顶栏「新建」里打开面板目录，点面板右边的图钉固定，最多 6 个。`}
    </p>
  )
  // 两项设置（settings-pages.ts 登记的 order、badges）各一节：搜索只命中其中一项时只画那一节。
  // 两节都在时徽标的下拉放在排序列表的行里；只有「数字徽标」一节时，列一张不能拖的表，只能改徽标。
  return (
    <div className="kc-menu-settings">
      {show('order') && (
        <section className="kc-menu-section" aria-label={t`顶栏菜单项`}>
          <h4>{t`顶栏菜单项`}</h4>
          <p className="k-help">
            {t`顶栏上固定的面板：拖动左边的手柄排序（键盘：空格拿起、方向键移动、空格放下），眼睛按钮显示或隐藏。改了就生效，所有工作区共用。`}
          </p>
          <div className="kc-menu-preview">
            <span className="kc-menu-preview-label">{t`预览：顶栏`}</span>
            <div className="kc-menu-preview-bar">
              <span className="kc-menu-mark" aria-hidden="true">
                K<span className="kc-menu-slash">/</span>
              </span>
              {rows.length - hiddenCount > 0 ? (
                <PinnedTools pinned={pinned} preview />
              ) : (
                <span className="kc-menu-preview-empty">{rows.length === 0 ? t`没有固定的面板` : t`全部隐藏了`}</span>
              )}
            </div>
          </div>
          {rows.length === 0 ? (
            empty
          ) : (
            <SortableList
              items={rows.map((row) => row.kind)}
              label={t`顶栏菜单项`}
              nameOf={(kind) => panelName(kind)}
              onReorder={(next) => topMenuStore.set(reorderTopMenu(topMenuStore.get(), next))}
            >
              {(kind) => {
                const row = rows.find((item) => item.kind === kind)!
                const name = panelName(kind)
                return (
                  <div className="kc-menu-row" data-hidden={row.hidden ? 'true' : undefined}>
                    <span className="kc-menu-name" title={name}>
                      {name}
                      {row.hidden && <small>{t`已隐藏`}</small>}
                    </span>
                    {show('badges') ? badgeControl(kind, name, row.badge) : <span />}
                    <button
                      type="button"
                      className="kc-menu-eye"
                      aria-pressed={!row.hidden}
                      aria-label={row.hidden ? t`显示${name}` : t`隐藏${name}`}
                      title={
                        row.hidden
                          ? t({ message: '在顶栏显示', context: 'tooltip' })
                          : t({ message: '从顶栏隐藏（仍固定着）', context: 'tooltip' })
                      }
                      onClick={() => topMenuStore.set(setTopMenuHidden(topMenuStore.get(), kind, !row.hidden))}
                    >
                      {row.hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                    </button>
                  </div>
                )
              }}
            </SortableList>
          )}
        </section>
      )}
      {show('badges') && (
        <section className="kc-menu-section" aria-label={t`数字徽标`}>
          <h4>{t`数字徽标`}</h4>
          <p className="k-help">
            {t`收件箱数未读消息，提醒数未读的提醒，运行中心数今天的监控事件；最多写到 99+，0 和读不到时不画。「静音」时数字照写，颜色不抢眼。`}
          </p>
          {!show('order') &&
            (rows.length === 0 ? (
              empty
            ) : (
              <ul className="kc-menu-badges">
                {rows.map((row) => {
                  const name = panelName(row.kind)
                  return (
                    <li key={row.kind} className="kc-menu-row">
                      <span className="kc-menu-name">{name}</span>
                      {badgeControl(row.kind, name, row.badge)}
                      <span />
                    </li>
                  )
                })}
              </ul>
            ))}
        </section>
      )}
    </div>
  )
}
