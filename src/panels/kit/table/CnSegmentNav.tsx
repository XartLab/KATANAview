// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { CN_SEGMENTS, type CnSegment } from '@katanaview/market/catalog'
import { translateText } from '../../../i18n/translate-message'

// A 股语境里的快捷筛选（#2235，规则见 search-market.ts）：全部 · 沪 · 深 · 北 · 指数 · ETF，最后一个按钮回到通用的检索入口（加密货币等别的市场）。
// 样式沿用检索里分类页签的（symbol.css 的 .kc-ss-cats / .kc-qs-cats），调用的一方传 className。

export function CnSegmentNav({
  className,
  value,
  onValue,
  onOther,
}: {
  className: string
  value: CnSegment | null
  onValue: (segment: CnSegment | null) => void
  /** 离开 A 股语境，换回通用的检索入口。 */
  onOther: () => void
}) {
  const { t } = useLingui()
  return (
    <nav className={className} aria-label={t`A 股分类`}>
      <button type="button" aria-pressed={value === null} onClick={() => onValue(null)}>
        {t`全部`}
      </button>
      {CN_SEGMENTS.map(([id, label]) => (
        <button type="button" key={id} aria-pressed={value === id} onClick={() => onValue(id)}>
          {translateText(label)}
        </button>
      ))}
      <button type="button" onClick={onOther}>
        {t`其他市场`}
      </button>
    </nav>
  )
}
