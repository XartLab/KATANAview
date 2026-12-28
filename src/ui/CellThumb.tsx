// SPDX-License-Identifier: AGPL-3.0-only

// 分格缩略图（#2723 模板库）：按真实的分格几何画小矩形，格子里写放的面板或工具短名；格子太小（容器查询量出来的）就不写字。
// 只画布局，不放截图、不放样本 K 线（产品底线：不画假数据）。格子的坐标是单位正方形里的比例，外框的宽高比由调用方定。
// 通用件：应搬到 KatanaUI（PR 里列着）。

/** 一格：单位正方形里的比例（左上角、宽高），label 是格子里的短名，可空。 */
type ThumbRect = { x: number; y: number; width: number; height: number; label?: string }

const percent = (value: number) => `${(value * 100).toFixed(3)}%`

export function CellThumb({ cells, size = 'md' }: { cells: readonly ThumbRect[]; size?: 'md' | 'sm' }) {
  return (
    <span className={`kc-cell-thumb${size === 'sm' ? ' is-sm' : ''}`} aria-hidden="true">
      {cells.map((cell, index) => (
        <span
          key={index}
          className="kc-cell-thumb-cell"
          style={{
            left: percent(cell.x),
            top: percent(cell.y),
            width: percent(cell.width),
            height: percent(cell.height),
          }}
        >
          <span className="kc-cell-thumb-box">
            {size === 'md' && cell.label ? <span className="kc-cell-thumb-label">{cell.label}</span> : null}
          </span>
        </span>
      ))}
    </span>
  )
}
