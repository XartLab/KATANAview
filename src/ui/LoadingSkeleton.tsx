// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { skeletonWidths } from './loading-gate'

/**
 * 骨架本身：bg-200 的点阵圆角条，不脉冲（安静）；读屏读 label。出现的时机由 LoadingWait 管。
 * rows：撑满面板主体时每行占一个表格行高（样式里按 --row-base 排），行数是量出来的。
 */
export function LoadingSkeleton({ label, lines, rows = false }: { label?: string; lines: number; rows?: boolean }) {
  const { t } = useLingui()
  return (
    <div className={`k-loading${rows ? ' is-rows' : ''}`} role="status" aria-busy="true">
      <span className="kc-visually-hidden">{label ?? t`正在载入`}</span>
      {skeletonWidths(lines).map((width, i) => (
        <span key={i} className="k-loading-line" aria-hidden="true" style={{ width: `${width}%` }} />
      ))}
    </div>
  )
}
