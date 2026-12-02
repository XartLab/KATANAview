// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

/**
 * 分布柱的档名：DistributionBars 每档只有约两三个字的宽（11 档挤在一条柱区里，16 列的格子里每档约 20px），档名超出就被件的省略号截成「-…」「0…」。
 * 区间档（「-7~-5%」）上下两行写两端，开口档去掉百分号（「<-7」「>7」），完整写法放悬停；不是数字区间的（跌停、平、涨停）原样。
 * 件的 label 是 ReactNode，所以在这里换，不改件（档名的省略号是 KatanaUI 的样式）。
 */
export function binLabel(label: string): ReactNode {
  const range = /^(-?\d+)~(-?\d+)%$/.exec(label)
  if (range)
    return (
      <span className="kc-an-bin" title={label}>
        <span>{range[1]}</span>
        <span>{range[2]}</span>
      </span>
    )
  const open = /^([<>]-?\d+)%$/.exec(label)
  return open ? <span title={label}>{open[1]}</span> : label
}
