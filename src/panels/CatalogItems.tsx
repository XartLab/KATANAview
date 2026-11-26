// SPDX-License-Identifier: AGPL-3.0-only
import { MenuItemHint, MenuItemLabel, useMenuParts } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { inputClass } from '../ui/TextInput'
import { Pin } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Settings } from './kit/types'
import { catalogOff, type CatalogEntry, type CatalogItem, type PanelKind } from './catalog'
import { useCatalogHost } from './catalog-host'
import { catalogSettings } from './catalog-settings'
import { catalogKey, catalogSections, type CatalogSection } from './catalog-view'
import { isBuilt } from './registry'

/** 一行里正文项以外的小钮（已开、图钉）：不在 ↑ ↓ 的顺序里，← → 在它们之间走。 */
const ROW_EXTRAS = '.kc-catalog-open, .kc-pin-item'

/**
 * 新面板目录 → 一张带搜索、按组分段的列表（#1832，#2280）。「+ → 新面板」、空格子「选择一个面板」、面板菜单「添加 / 替换面板」共用，所以最多两层菜单。
 * 顶上一个搜索框（打字过滤，↓ 进列表，Enter 选中第一项）；下面一组一段（组头与项分开画，同市场的组在前，见 catalog-view.ts），列表超高由弹层滚动。
 * 工作区里已经开着的项右边标「已开」，点它聚焦到那一格；点项本身照旧新开一份。未实装的项默认收在最后的「显示未实装（N）」里。
 * 「新面板」「添加面板」两个入口（draggable）的项可以拖进某个格子（落点同拖面板标题的五个区，pane-drag.ts）：拖起来菜单就收起，Esc 取消。
 * 过滤自己做：Radix 菜单没有内建的搜索框，它的「按字母跳项」会抢走输入框里的按键，所以按键在这里截住。
 * 搜索框的占位与「没有匹配」的文案照 TradingView 指标对话框的搜索（占位 Search、无结果 No results，2026-11-13 凭记忆，待核对）。
 */
export function CatalogItems({
  entries,
  onPick,
  pinned,
  onPin,
  label,
  draggable = false,
}: {
  entries: readonly CatalogEntry[]
  /** 菜单的名字。搜索框不是菜单项，放进 role=menu 里 axe 报 aria-required-children（critical），所以外面那层弹层容器调用方设成 role="presentation"，
   * role=menu 落在下面的列表上，名字也挂在它上面；搜索框与列表并列。 */
  label: string
  /** 选中一项：面板种类，和（内置分析工具入口才有的）初始设置。 */
  onPick: (kind: PanelKind, settings?: Settings) => void
  pinned?: readonly PanelKind[]
  onPin?: (kind: PanelKind) => void
  /** 项能不能拖进格子，由入口定：拖进去是新开一份，所以只有「新面板」「添加面板」给拖；「替换面板」「选择一个面板」是换掉、填上这一格，
   * 拖出去另开一份就跟入口的意思混了（#2285 审查后主会话定，2026-11-23）。 */
  draggable?: boolean
}) {
  const { t } = useLingui()
  const Menu = useMenuParts()
  const host = useCatalogHost()
  const ids = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [showUnbuilt, setShowUnbuilt] = useState(false)
  // 弹层挂载后 Radix 会把焦点给菜单本身，晚一帧把焦点给搜索框，用户一打开就能打字。
  useEffect(() => {
    const id = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(id)
  }, [])
  const market = host?.market ?? 'all'
  const { sections, unbuilt } = useMemo(
    () => catalogSections(entries, { market, query, isBuilt }),
    [entries, market, query],
  )
  const row = (item: CatalogItem): ReactNode => {
    const at = host?.open.get(catalogKey(item))
    // 不适用当前市场的、单例已经有一份的：照样列出来，置灰不可选，悬停 / 聚焦写原因（#2348，OKX 的做法）。
    const off = catalogOff(item, market, at !== undefined)
    const reason = off === 'market' ? t`组件不适用于当前市场` : off === 'singleton' ? t`已添加此组件` : undefined
    const reasonId = `${ids}-off-${catalogKey(item)}`
    const isPinned = pinned?.includes(item.kind) ?? false
    const pinTip = isPinned
      ? t({ message: '取消固定', context: 'tooltip' })
      : t({ message: '固定到工具栏', context: 'tooltip' })
    const drag = draggable && !off ? host?.drag : null
    return (
      <div className="kc-tool-menu-row" key={catalogKey(item)}>
        <Menu.Item
          onSelect={(event) => {
            // 置灰的项不关菜单、不新开：用 aria-disabled 而不是 Radix 的 disabled，这样键盘还能走到它读到原因。
            if (off) event.preventDefault()
            else onPick(item.kind, catalogSettings(item))
          }}
          aria-disabled={off ? true : undefined}
          aria-describedby={off ? reasonId : undefined}
          data-catalog-off={off ?? undefined}
          onPointerDown={
            drag
              ? (event) => {
                  const body = event.currentTarget.ownerDocument.body
                  // 拖起来就收起菜单：在菜单外面「按一下」，Radix 照点到外面的规矩关掉整个菜单（连同上一级）。
                  // 不用 Esc：KatanaUI 的二级菜单按 Esc 只关自己（closeSubOnEscape）；不用 element.click()：按住鼠标、指针被画布捕获时
                  // Chrome 里 Radix 收不到这次选中，菜单不关（2026-11-23 实测）。
                  drag(event.nativeEvent, item, () =>
                    body.dispatchEvent(
                      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', isPrimary: true }),
                    ),
                  )
                }
              : undefined
          }
          data-catalog-drag={drag ? '' : undefined}
        >
          <MenuItemLabel>{item.name}</MenuItemLabel>
          {!isBuilt(item.kind) && <MenuItemHint>{t`未实装`}</MenuItemHint>}
          {reason && (
            <MenuItemHint id={reasonId} className="kc-catalog-reason">
              {reason}
            </MenuItemHint>
          )}
          {item.pack && (
            <MenuItemHint>{item.pack.builtin ? t`内置` : `${item.pack.id} ${item.pack.version ?? ''}`}</MenuItemHint>
          )}
        </Menu.Item>
        {at && host && (
          <Menu.Item
            bare
            className="kc-catalog-open"
            onSelect={() => host.reveal(at)}
            aria-label={t`跳到已开的${item.name}`}
            title={t({ message: '已开在工作区里，点一下跳过去', context: 'tooltip' })}
          >
            <span className="kc-catalog-open-dot" aria-hidden="true" />
            {t`已开`}
          </Menu.Item>
        )}
        {onPin && !item.tool && (
          <Menu.CheckboxItem
            bare
            className="kc-pin-item"
            checked={isPinned}
            onCheckedChange={() => onPin(item.kind)}
            onSelect={(event) => event.preventDefault()}
            aria-label={isPinned ? t`取消固定：${item.name}` : t`固定到工具栏：${item.name}`}
            title={pinTip}
          >
            <Pin />
          </Menu.CheckboxItem>
        )}
      </div>
    )
  }
  const group = (section: CatalogSection, index: number, key: string): ReactNode => {
    if (section.name === null) return <Menu.Group key={key}>{section.items.map(row)}</Menu.Group>
    const head = `${ids}-${index}`
    return (
      <Menu.Group key={key} className="kc-catalog-group" aria-labelledby={head}>
        <Menu.Label id={head} className="kc-catalog-head">
          <span>{section.name}</span>
          <span className="kc-catalog-count">{section.items.length}</span>
        </Menu.Label>
        {section.items.map(row)}
      </Menu.Group>
    )
  }
  // 置灰的项（data-catalog-off）：↑ ↓ 走得到（读得到原因），Enter 选「第一项」时跳过它们。
  const items = (selectable = false) => [
    ...(list.current?.querySelectorAll<HTMLElement>(
      `[role="menuitem"]:not([data-disabled]):not(.kc-catalog-open)${selectable ? ':not([data-catalog-off])' : ''}`,
    ) ?? []),
  ]
  // 行尾的小钮（已开、固定）不在 ↑ ↓ 的顺序里（main 上的行为，Base UI 的图钉不进方向键顺序）。Radix 的菜单把它们当普通菜单项收进来了，
  // 又没有「跳过」的选项（方向键由每个菜单项自己的 onKeyDown 处理，所以在捕获阶段先截住），所以 ↑ ↓ 在这里自己走一遍只含正文项的顺序（到头回绕，同 Radix）；→ 从正文项进行尾的小钮，← 回来，Enter / 空格按下它。
  const onArrow = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || target === input.current) return
    const row = target.closest('.kc-tool-menu-row')
    const main = row?.querySelector<HTMLElement>('[role="menuitem"]:not(.kc-catalog-open)') ?? null
    const stops = row ? [main, ...row.querySelectorAll<HTMLElement>(ROW_EXTRAS)].filter((item) => item !== null) : []
    const at = stops.indexOf(target)
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && at >= 0) {
      const next = stops[at + (event.key === 'ArrowRight' ? 1 : -1)]
      if (!next) return
      event.preventDefault()
      event.stopPropagation()
      next.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rows = items()
      const current = rows.indexOf(target)
      const from = current >= 0 ? current : main ? rows.indexOf(main) : -1
      if (from < 0 || rows.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      rows[(from + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
    }
  }
  const empty = sections.length === 0 && unbuilt.length === 0
  const count = unbuilt.length
  return (
    <div
      className="kc-catalog"
      // 焦点落在列表项上（鼠标扫过就会）时再打字：把焦点拉回搜索框，字进输入框，不触发 Radix 的按字母跳项。
      onKeyDownCapture={(event) => {
        if (event.target === input.current) return
        onArrow(event)
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          input.current?.focus({ preventScroll: true })
          event.stopPropagation()
        }
      }}
    >
      <div className="kc-catalog-search">
        <input
          ref={input}
          className={inputClass({ size: 'sm' })}
          placeholder={t`搜索面板`}
          aria-label={t`搜索面板`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              items()[0]?.focus()
            } else if (event.key === 'Enter') {
              event.preventDefault()
              items(true)[0]?.click()
            }
            // 其余按键留在输入框里：不让它冒到菜单，Radix 的按字母跳项会把焦点抢走。
            if (event.key !== 'Escape') event.stopPropagation()
          }}
        />
      </div>
      <div ref={list} role="menu" aria-label={label} aria-orientation="vertical">
        {sections.map((section, index) => group(section, index, section.name ?? ''))}
        {unbuilt.length > 0 && showUnbuilt && group({ name: t`未实装`, items: unbuilt }, sections.length, 'unbuilt')}
        {unbuilt.length > 0 && (
          <Menu.Item
            className="kc-catalog-more"
            onSelect={(event) => {
              event.preventDefault()
              setShowUnbuilt((value) => !value)
            }}
          >
            <MenuItemLabel>{showUnbuilt ? t`收起未实装（${count}）` : t`显示未实装（${count}）`}</MenuItemLabel>
          </Menu.Item>
        )}
      </div>
      {empty && <div className="kc-catalog-empty">{t`没有匹配的面板`}</div>}
    </div>
  )
}
