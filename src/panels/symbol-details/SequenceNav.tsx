// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import type { SequencePosition } from '../kit/symbol/symbol-sequence'

// 品种详情顶上的「上一只 / 下一只」（#2720，TSP W16）：左边写列表名，右边一组「‹ 第 3 / 48 只 ›」（照 TSP NavPager 把两个钮和计数放在一起）。顺序是来源列表此刻显示的顺序（kit/symbol-sequence.ts）；
// 到头停住，那一边的钮禁用（不循环）。键盘 [ 与 ] 由详情面板在自己那一格里接（SymbolDetailsBody）。
export function SequenceNav({ position, onGo }: { position: SequencePosition; onGo: (symbol: string) => void }) {
  const { t } = useLingui()
  const { previous, next, index, total, name } = position
  const at = index + 1
  return (
    <nav className="kc-sd-nav" aria-label={t`在「${name}」里切换品种`}>
      <span className="kc-sd-nav-list" title={name}>
        {name}
      </span>
      <IconButton
        label={t`上一只`}
        title={t`上一只（[）`}
        disabled={previous === null}
        onClick={() => previous !== null && onGo(previous)}
      >
        <ChevronLeft />
      </IconButton>
      <span className="kc-sd-nav-count" aria-live="polite">
        {t`第 ${at} / ${total} 只`}
      </span>
      <IconButton
        label={t`下一只`}
        title={t`下一只（]）`}
        disabled={next === null}
        onClick={() => next !== null && onGo(next)}
      >
        <ChevronRight />
      </IconButton>
    </nav>
  )
}
