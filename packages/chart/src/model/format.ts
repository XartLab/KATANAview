// 坐标轴与标签上的数字、倒计时文字。

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const two = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`
}

/** 副图数值：大数用 K / M / B，其余按精度。 */
export function formatValue(value: number, precision: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e4) {
    for (const [unit, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
      if (abs >= unit) return `${Number((value / unit).toFixed(2))}${suffix}`
    }
  }
  return value.toFixed(precision)
}
