// 成交带类面板（逐笔成交带、Bid/Ask Tape……）的时间写法。

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** 本地时间 HH:MM:SS，可带毫秒（照 ATAS 的「显示毫秒」）。 */
export function formatTime(time: number, milliseconds = false): string {
  const date = new Date(time)
  const seconds = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return milliseconds ? `${seconds}.${pad(date.getMilliseconds(), 3)}` : seconds
}
