import { SIM_EPOCH } from '@katanaview/market'

// 市场回放面板里时刻的写法与校验（UTC）：起始时刻输入框用 datetime-local（YYYY-MM-DDTHH:mm），读数写成 YYYY-MM-DD HH:mm:ss。

const MINUTE = 60_000

/** 输入框的默认值：一小时前，按分钟取整。 */
export const defaultStart = (now: number) => Math.floor((now - 3_600_000) / MINUTE) * MINUTE

/** 时刻 → 输入框的值（UTC，到分钟）。 */
export const toInput = (time: number) => new Date(time).toISOString().slice(0, 16)

/** 输入框的值 → 时刻；不是合法的时刻返回 null。 */
export function fromInput(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const time = Date.parse(`${value}:00Z`)
  return Number.isFinite(time) ? time : null
}

/** 起始时刻能不能用：要在模拟市场的起点之后、现在之前；不能用时给原因。 */
export function startProblem(start: number | null, now: number): string | null {
  if (start === null) return '写成「年-月-日 时:分」'
  if (start < SIM_EPOCH) return `模拟市场从 ${toInput(SIM_EPOCH).replace('T', ' ')} 开始，不能更早`
  if (start >= now) return '要早于现在'
  return null
}

/** 读数：YYYY-MM-DD HH:mm:ss（UTC）。 */
export const clockText = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')

/** 进度：从起点到现在走了多少（0–1）。 */
export const progressOf = (start: number, time: number, now: number) =>
  now <= start ? 1 : Math.min(1, Math.max(0, (time - start) / (now - start)))
