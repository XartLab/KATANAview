// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

/**
 * 分布柱的档名：DistributionBars 每档只有约两三个字的宽（11 档挤在一条柱区里，16 列的格子里每档约 20px），档名超出就被件的省略号截成「-…」「0…」。
 * 区间档（「-7~-5%」）上下两行写两端（「-7~」「-5」），开口档去掉百分号（「<-7」「>7」），完整写法放悬停；不是数字区间的（跌停、平、涨停）原样。
 * 开口档与两个字的档名（跌停、涨停）也拆成两段（「<」「-7」、「跌」「停」）：平时排一行，柱区窄到放不下时（analysis.css 的 .kc-an-bin.is-fold）
 * 改成上下两行，跟区间档一样高，不出省略号（#2870）。
 * 件的 label 是 ReactNode，所以在这里换，不改件（档名的省略号是 KatanaUI 的样式）。
 */
export function binLabel(label: string): ReactNode {
  const range = /^(-?\d+)~(-?\d+)%$/.exec(label)
  if (range)
    return (
      <span className="kc-an-bin" title={label}>
        <span>{range[1]}~</span>
        <span>{range[2]}</span>
      </span>
    )
  const open = /^([<>])(-?\d+)%$/.exec(label)
  if (open)
    return (
      <span className="kc-an-bin is-fold" title={label}>
        <span>{open[1]}</span>
        <span>{open[2]}</span>
      </span>
    )
  const word = /^(\p{Script=Han})(\p{Script=Han})$/u.exec(label)
  if (word)
    return (
      <span className="kc-an-bin is-fold">
        <span>{word[1]}</span>
        <span>{word[2]}</span>
      </span>
    )
  return label
}
