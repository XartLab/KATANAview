// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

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

/** date 不写是当前小时榜；往日只有收盘后存过档的那张。 */
export const cnHotStocksParams = z.object({ list: z.enum(CN_HOT_LISTS), date: cnTradeDateParams.shape.date }).strict()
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
 * 财经快讯：一件事一行，新的在前。没有参数，给最近的一批（一次多少条见提供它的连接的说明）。
 * time 是上游写的发布时刻；important 是上游标了重点的（几家报的，有一家标了就算）；symbols 是上游关联的 A 股（ref）；
 * subjects 是上游挂的题材（也可能夹着栏目名）；sources 是报过它的来源（提供方编号），标题取自的那家在前。这三个用「,」连起来，前两个可能为空。
 * 几家标题一样的合成一行（换了说法的各占一行），标题与正文取哪一家的见 data-engine 的 ashare/news.rs。哪家没取到，表的 source.incomplete 写明。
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
    field('subjects', 'Themes', 'text', 'category'),
    field('sources', 'Sources', 'text', 'category'),
  ],
}

/**
 * 重点资讯：几家快讯（同 cn.news 的来源）与公告（cn.announcements 的最新一批）归并成一件件的事，新的在前。归并与分层在 data-engine（ashare/news.rs）。
 * time、title、summary 是代表那一条的（来源最优先的，同级取最新）；firstTime 是最早那一条的时刻。symbols 用「,」连起来，names 与它一一对应（公告带的公司名，不知道的是空）。
 * sources 是报过它的来源，写成「news:提供方」「announcements:提供方」，标题取自的那家在前；count 是合了几条。
 * keywords 是命中的监管、政策关键字，reasons 是 flagged（来源标了重点）、regulation、policy 里命中的，都用「,」连起来，空是普通。
 * 哪一家没取到时照样给别的，表的 source.incomplete 写缺了谁。
 */
export const CN_KEY_NEWS: DatasetDefinition = {
  id: 'cn.keyNews',
  name: 'Key news',
  shape: 'event',
  params: z.object({}).strict(),
  fields: [
    field('id', 'Id', 'text', 'key'),
    field('time', 'Time', 'time', 'time'),
    field('firstTime', 'First reported', 'time', 'value'),
    field('title', 'Title', 'text', 'label'),
    field('summary', 'Summary', 'text', 'label'),
    field('symbols', 'Symbols', 'text', 'category'),
    field('names', 'Names', 'text', 'label'),
    field('sources', 'Sources', 'text', 'category'),
    field('count', 'Reports', 'number', 'value'),
    field('keywords', 'Keywords', 'text', 'category'),
    field('reasons', 'Reasons', 'text', 'category'),
  ],
}
