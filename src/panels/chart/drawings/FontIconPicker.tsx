// SPDX-License-Identifier: AGPL-3.0-only AND MIT
import { Tabs, TabsList, TabsTrigger } from '@katana-ui/react'
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/FontIconPicker.tsx 改写，取自 28b5ede（2026-10-22）。
// 照抄的：贴着绘图栏右边的一块面板，从上到下三层——类别条、分节的字形格、底部的页签（表情 / 贴图 / 图标）；
// 贴图页没有类别条；点一个字形就选定它并关掉，下一次单击图表把它落成 font-icon 绘图；Esc 和点外面关。
// 改动：1. Solid 的信号换成 useState，「createMemo」换成渲染时算；2. 外观用我们的 token（panel.css 的 kc-glyph-*），不搬 OpenTrader 的 CSS；
// 3. 文案翻成中文（目录里的英文类别名按 id 对中文名，目录文件本身原样）。

import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { EMOJI_CATEGORIES } from './emoji-catalog'
import { ICON_CATEGORIES, STICKERS } from './font-icons-catalog'

export type FontIconTab = 'emoji' | 'sticker' | 'icon'

type Cell = { key: string; value: string; svg: boolean }

/** 字形格里一格：SVG 标记画成图（来自随包的目录，不是用户输入），Unicode 表情当文字。 */
function Glyph({ value, svg }: { value: string; svg: boolean }) {
  // 目录是随包搬来的固定数据（font-icons-catalog.ts），没有用户输入。
  return svg ? <span className="kc-glyph-svg" dangerouslySetInnerHTML={{ __html: value }} /> : <>{value}</>
}

export function FontIconPicker({
  initialTab,
  onClose,
  onPick,
}: {
  /** 先打开哪一页（绘图栏里点的是哪个工具）。 */
  initialTab: FontIconTab
  onClose: () => void
  /** 选定的字形：表情字符，或 `<svg>` 标记。 */
  onPick: (glyph: string) => void
}) {
  const { t } = useLingui()
  const [tab, setTab] = useState<FontIconTab>(initialTab)
  const [emojiCat, setEmojiCat] = useState(EMOJI_CATEGORIES[0].id)
  const [iconCat, setIconCat] = useState(ICON_CATEGORIES[0].id)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    root.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      if (opener?.isConnected) opener.focus()
    }
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown, true)
    }
  }, [onClose])

  const names: Record<string, string> = {
    smileys: t`笑脸与人`,
    animals: t`动物与自然`,
    food: t`食物与饮料`,
    activities: t`活动`,
    travel: t`旅行与地点`,
    objects: t`物品`,
    symbols: t`符号`,
    flags: t`旗帜`,
    arrows: t`箭头`,
    currency: t`货币`,
    'gestures-and-smileys': t`手势与笑脸`,
    nature: t`自然`,
    'symbols-and-flags': t`符号与旗帜`,
  }
  const nameOf = (id: string, fallback: string) => names[id] ?? fallback

  const categories =
    tab === 'emoji'
      ? EMOJI_CATEGORIES.map((c) => ({ id: c.id, label: nameOf(c.id, c.label), symbol: c.symbol, svg: false }))
      : tab === 'icon'
        ? ICON_CATEGORIES.map((c) => ({
            id: c.id,
            label: nameOf(c.id, c.label),
            symbol: c.glyphs[0]?.svg ?? '',
            svg: true,
          }))
        : []
  const activeCat = tab === 'emoji' ? emojiCat : iconCat
  const cells: Cell[] =
    tab === 'emoji'
      ? (EMOJI_CATEGORIES.find((c) => c.id === emojiCat)?.glyphs ?? []).map((g, i) => ({
          key: `e${i}`,
          value: g,
          svg: false,
        }))
      : tab === 'sticker'
        ? STICKERS.map((s) => ({ key: `s-${s.name}`, value: s.svg, svg: true }))
        : (ICON_CATEGORIES.find((c) => c.id === iconCat)?.glyphs ?? []).map((g) => ({
            key: `i-${iconCat}-${g.name}`,
            value: g.svg,
            svg: true,
          }))
  const heading = categories.find((c) => c.id === activeCat)?.label ?? t`贴图`
  const tabs: [FontIconTab, string][] = [
    ['emoji', t`表情`],
    ['sticker', t`贴图`],
    ['icon', t`图标`],
  ]

  return (
    <div ref={root} className="kc-glyph-picker" role="dialog" aria-label={t`图标与表情`}>
      {categories.length > 0 && (
        <div className="kc-glyph-cats">
          {categories.map((cat) => (
            <button
              type="button"
              key={cat.id}
              title={cat.label}
              aria-label={cat.label}
              aria-pressed={cat.id === activeCat}
              className="kc-glyph-cat"
              onClick={() => (tab === 'emoji' ? setEmojiCat(cat.id) : setIconCat(cat.id))}
            >
              <Glyph value={cat.symbol} svg={cat.svg} />
            </button>
          ))}
        </div>
      )}
      <div className="kc-glyph-list">
        <div className="k-label">{heading}</div>
        <div className={`kc-glyph-grid is-${tab}`}>
          {cells.map((cell) => (
            <button
              type="button"
              key={cell.key}
              className="kc-glyph-cell"
              aria-label={cell.svg ? t`图标` : cell.value}
              onClick={() => {
                onPick(cell.value)
                onClose()
              }}
            >
              <Glyph value={cell.value} svg={cell.svg} />
            </button>
          ))}
        </div>
      </div>
      <Tabs bare value={tab} onValueChange={(next) => setTab(next as FontIconTab)}>
        <TabsList variant="bare" className="kc-glyph-tabs" aria-label={t`类型`}>
          {tabs.map(([id, label]) => (
            <TabsTrigger bare key={id} value={id} className="kc-glyph-tab">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}
