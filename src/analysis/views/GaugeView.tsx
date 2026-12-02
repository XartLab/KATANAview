// SPDX-License-Identifier: AGPL-3.0-only
import { GaugeBar } from '@katana-ui/react'
import { StaleNote } from '../../ui/StaleNote'
import type { Formatted } from '../format'

/**
 * 进度条加一句解释（#443）：照 TradingView 的进度条与长桥的「情绪」。上面一行名字、数和档位词，中间一条进度条（标出数的位置），
 * 下面一句说明这个数是怎么来的（看板的格子里不摊开这句，见 board.css；悬停整块看得到）。share 是数在 min 到 max 之间的位置（0 到 1）；取不到时（share 为 null）不画标记，数那里写原因。
 * 画法在 @katana-ui/react 的 GaugeBar（#1884 提进去），这里只接分析视图的数据与既有的类名。
 * 停住的值（决策记录 0037）：条照最后一次的数画，下面一行写「停在 14:32 · 原因」，跟读数卡、组件卡的仪表同一个 StaleNote，
 * 不然旧数填的条看着像现价（#669 第二轮独立审查）。
 */
export function GaugeView({
  label,
  value,
  share,
  level,
  note,
}: {
  label: string
  value: Formatted
  share: number | null
  level?: string
  note?: string
}) {
  return (
    <div className="kc-an-gauge-hover" title={note}>
      <GaugeBar
        label={label}
        value={value.text}
        unavailable={value.unavailable}
        share={share}
        level={level && <span className="kc-an-badge is-neutral">{level}</span>}
        note={note}
        classes={{
          root: 'kc-an-gauge',
          head: 'kc-an-gauge-head',
          label: 'kc-an-readout-label',
          value: 'kc-an-gauge-value',
          track: 'kc-an-gauge-track',
          fill: 'kc-an-gauge-fill',
          note: 'kc-an-gauge-note',
        }}
      />
      {value.stale && <StaleNote className="is-inline" at={value.stale.at} reason={value.stale.reason} />}
    </div>
  )
}
