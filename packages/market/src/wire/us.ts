// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition } from './dataset.ts'

// 美股的标准数据集（#1995，决策记录 0044 的延伸）：编号、参数、字段与单位只在这里定义一处，哪个连接能提供就在能力声明里写上（describeDataset）。
// 名字和列名用英文源文（决策记录 0034），由应用按字段名翻。

/**
 * 美股交易日历与时段：一行一个交易日，常规时段与盘前盘后扩展时段（美东当地时间 HH:MM）。
 * date 是交易日（YYYY-MM-DD，美东）；open / close 是常规时段（半日市 close 是 13:00）；preOpen / postClose 是扩展时段的起止
 * （Alpaca 日历的 session_open / session_close，常见 04:00 与 20:00）。时间用美东当地时间的文字，不换成毫秒：夏令时的换算在使用的一侧按 America/New_York 做。
 */
export const US_SESSIONS = {
  id: 'us.sessions',
  name: 'US trading sessions',
  shape: 'table',
  params: z
    .object({
      from: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      to: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
  fields: [
    { name: 'date', label: 'Trading day', type: 'text', role: 'key' },
    { name: 'preOpen', label: 'Pre-market opens', type: 'text', unit: 'ET HH:MM', role: 'label' },
    { name: 'open', label: 'Regular opens', type: 'text', unit: 'ET HH:MM', role: 'label' },
    { name: 'close', label: 'Regular closes', type: 'text', unit: 'ET HH:MM', role: 'label' },
    { name: 'postClose', label: 'After-hours closes', type: 'text', unit: 'ET HH:MM', role: 'label' },
  ],
} as const satisfies DatasetDefinition
