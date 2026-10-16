// 双条（RebalanceDesk 卡）：上条当前实心，下条目标空心，同一刻度；在途部分用虚线段叠在实心之后（= Projected）。
// 不做饼图 / 环图对比，双条是唯一形态。目标是 Plans 层，所以空心（product.md §3）。

const width = (weight: number | null, scale: number): string =>
  `${Math.min(100, Math.max(0, ((weight ?? 0) / scale) * 100))}%`

export function DoubleBar({
  actual,
  projected,
  target,
  scale,
}: {
  actual: number | null
  projected: number | null
  target: number | null
  scale: number
}) {
  const low = Math.min(actual ?? 0, projected ?? actual ?? 0)
  const high = Math.max(actual ?? 0, projected ?? actual ?? 0)
  return (
    <span className="kc-rb-bars" aria-hidden="true">
      <span className="kc-rb-track">
        {actual !== null && <i className="kc-rb-solid" style={{ width: width(actual, scale) }} />}
        {high > low && (
          <i className="kc-rb-flight" style={{ left: width(low, scale), width: `${((high - low) / scale) * 100}%` }} />
        )}
      </span>
      <span className="kc-rb-track">
        {target !== null && <i className="kc-rb-hollow" style={{ width: width(target, scale) }} />}
      </span>
    </span>
  )
}
