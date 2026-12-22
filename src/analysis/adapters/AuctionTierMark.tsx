// SPDX-License-Identifier: AGPL-3.0-only
import type { AuctionTier } from '@katanaview/market/cn-auction-score'

// 竞价评分的档位标记（#2762）：四格信号条，强信号亮四格、较强三格、一般关注两格、偏弱一格、数据不足一格不亮（虚线）。
// 档位色是一套单色相（蓝）的明度，8px 的色块上前两档几乎分不出（第一轮走查截图）；格数把次序说出来，不只靠颜色深浅。
// 只是装饰，名字在旁边的字、悬停与读屏里（aria-hidden）。通用的「分档条」，应搬到 KatanaUI（PR 正文列着）。

const LEVEL: Record<AuctionTier, number> = { strong: 4, firm: 3, watch: 2, weak: 1, thin: 0 }

export function AuctionTierMark({ tier }: { tier: AuctionTier }) {
  return (
    <span className="kc-as-mark" data-tier={tier} aria-hidden>
      {[1, 2, 3, 4].map((step) => (
        <span key={step} data-on={step <= LEVEL[tier] || undefined} />
      ))}
    </span>
  )
}
