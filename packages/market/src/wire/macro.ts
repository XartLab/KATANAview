// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition } from './dataset.ts'

// 宏观数据的标准数据集（#634，决策记录 0030）：编号、参数、字段与单位只在这里定义一处，不属于某一家；哪个连接能提供就在能力声明里写上。
// 名字和列名用英文源文（决策记录 0034）。事件时间一律是 UTC 毫秒，界面按显示时区写（#193）。

/** 重要度，由低到高；importance 参数是「至少到这一档」。 */
export const IMPORTANCE_LEVELS = ['low', 'medium', 'high'] as const
export type Importance = (typeof IMPORTANCE_LEVELS)[number]

/**
 * 经济日历：一个事件（数据公布、央行决议、官员讲话、国债拍卖）一行，按时间从早到晚。
 * - time 是计划的公布时刻（UTC）；availableAt 是这一行（含公布值）最早能被当成已知的时刻，不早于 time，也不早于取到它的时刻；
 *   没有确切时刻的（全天、待定）源不给，这个数据集不收。
 * - previous / forecast / actual 是数，单位在同一行的 unit 里（%、K、M、B、T；没有单位的指数写 null），没有的是 null；forecast 是市场一致预期。
 *   一行里几个数的单位对不上时，对不上的那个是 null，不换算、不猜。
 * - country 是 ISO 3166-1 alpha-2，欧元区写 EU，源给的国家认不得时是 null；countryName 是源原样的名字。
 * - 参数：从「今天往前 back 天」那天（UTC 日期）起，取 days 天；country 空是全部；importance 是至少到哪一档，不写是全部。
 *   back 最大 15、days 最大 16：界面最多给 7 与 14，上限多出的 1 与 2 是留给前端按显示时区两头各多取一个 UTC 日用的（#1202）。
 *   数字参数也认写成文字的数字（界面的下拉给的是文字）。
 */
export const MACRO_CALENDAR = {
  id: 'macro.calendar',
  name: 'Economic calendar',
  shape: 'event',
  params: z
    .object({
      back: z.coerce.number().int().min(0).max(15).optional(),
      days: z.coerce.number().int().min(1).max(16).optional(),
      country: z.string().max(8).optional(),
      importance: z.enum(IMPORTANCE_LEVELS).optional(),
    })
    .strict(),
  fields: [
    { name: 'time', label: 'Time', type: 'time', role: 'time' },
    { name: 'country', label: 'Country', type: 'text', role: 'category' },
    { name: 'countryName', label: 'Country name', type: 'text', role: 'label' },
    { name: 'event', label: 'Event', type: 'text', role: 'label' },
    { name: 'importance', label: 'Importance', type: 'text', role: 'category' },
    { name: 'previous', label: 'Previous', type: 'number', role: 'value' },
    { name: 'forecast', label: 'Forecast', type: 'number', role: 'value' },
    { name: 'actual', label: 'Actual', type: 'number', role: 'value' },
    { name: 'unit', label: 'Unit', type: 'text', role: 'category' },
    { name: 'availableAt', label: 'Available at', type: 'time', role: 'time' },
  ],
} as const satisfies DatasetDefinition

/** 宏观数据的全部标准数据集。 */
export const MACRO_DATASETS: readonly DatasetDefinition[] = [MACRO_CALENDAR]
