// SPDX-License-Identifier: AGPL-3.0-only
import type { Formatted } from '../format'

/**
 * 进度条加一句解释（#443）：照 TradingView 的进度条与长桥的「情绪」。上面一行名字、数和档位词，中间一条进度条（标出数的位置），
 * 下面一句说明这个数是怎么来的（看板的格子里不摊开这句，见 board.css；悬停整块看得到）。share 是数在 min 到 max 之间的位置（0 到 1）；取不到时（share 为 null）不画标记，数那里写原因。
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
    <figure className="kc-an-gauge" title={note}>
      <figcaption className="kc-an-gauge-head">
        <span className="kc-an-readout-label">{label}</span>
        <span className={`kc-an-gauge-value${value.unavailable ? ' is-unavailable' : ''}`}>{value.text}</span>
        {level && <span className="kc-an-badge is-neutral">{level}</span>}
      </figcaption>
      <div className="kc-an-gauge-track" aria-hidden="true">
        {share !== null && <span className="kc-an-gauge-fill" style={{ width: `${share * 100}%` }} />}
      </div>
      {note && <p className="kc-an-gauge-note">{note}</p>}
    </figure>
  )
}
