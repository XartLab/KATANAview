// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'

// A 股盘面关注度与资讯的标准数据集（#1801）：个股人气榜与飙升榜、财经快讯。字段与单位只在这里定义。
// 人气榜的列照同花顺热榜（dq.10jqka.com.cn 热榜接口，2026-11-12 读自真实响应）：名次、涨跌幅、热度、名次变化、几天几板标签、概念标签；
// 快讯的列照东方财富 7×24 快讯（np-weblist.eastmoney.com 的 getFastNewsList，2026-11-12 读自真实响应）。名字与列名用英文（决策记录 0034）。
// 标签、概念、标题、正文都是上游写的文字，读它的 Agent 按外部内容对待（前端 agent-trust.ts 登记）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** 人气榜（popularity：一小时热度排名）或飙升榜（soaring：一小时里热度升得最快的）。 */
export const CN_HOT_LISTS = ['popularity', 'soaring'] as const
export type CnHotList = (typeof CN_HOT_LISTS)[number]

export const cnHotStocksParams = z.object({ list: z.enum(CN_HOT_LISTS) }).strict()
export type CnHotStocksParams = z.infer<typeof cnHotStocksParams>

/**
 * 个股人气榜：一只一行，按上游的名次，rank 从 1 起。
 * heat 是上游给的热度值（人气榜是热度，飙升榜是热度的升幅，上游没写算法，只能比大小）；rankChange 是名次比上一期升了几名（降是负数）。
 * tag 是上游的人气标签（「3天2板」「首板涨停」「持续上榜」，可能没有）；concepts 是上游给的概念标签，用「、」连起来。
 */
export const CN_HOT_STOCKS: DatasetDefinition<typeof cnHotStocksParams> = {
  id: 'cn.hotStocks',
  name: 'Hot stocks',
  shape: 'table',
  params: cnHotStocksParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    field('heat', 'Heat', 'number', 'value'),
    field('rankChange', 'Rank change', 'number', 'value'),
    field('tag', 'Tag', 'text', 'label'),
    field('concepts', 'Concepts', 'text', 'label'),
  ],
}

/**
 * 财经快讯：一条一行，新的在前。没有参数，给最近的一批（一次多少条见提供它的连接的说明）。
 * time 是上游写的发布时刻；important 是上游标了重点（标题标红）的；symbols 是上游关联的 A 股（ref，用「,」连起来，可能为空）。
 */
export const CN_NEWS: DatasetDefinition = {
  id: 'cn.news',
  name: 'Market news',
  shape: 'event',
  params: z.object({}).strict(),
  fields: [
    field('id', 'Id', 'text', 'key'),
    field('time', 'Time', 'time', 'time'),
    field('title', 'Title', 'text', 'label'),
    field('summary', 'Summary', 'text', 'label'),
    field('important', 'Important', 'boolean', 'category'),
    field('symbols', 'Symbols', 'text', 'category'),
  ],
}
