// SPDX-License-Identifier: MIT
// 工具的参数：格式在运行器里先校验，不合格就拒，不往下发（规格 XartLab/KATANAview#2189 第 3 节）。
// 值只进查询串（URLSearchParams），不进路径。真不真实的日期由服务判，服务回 400 时原因写进错误。
import { z } from 'zod'
import { ITEM_LENGTH_MAX, KEYWORDS_MAX, KEYWORD_LENGTH_MAX, LIMIT_MAX } from './client.mjs'

// 要拒掉的正是控制字符（规格：impact、theme 不许有控制字符），所以正则里写它们
// oxlint-disable-next-line no-control-regex
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/
const TRADE_DATE = /^\d{4}-\d{2}-\d{2}$/

/** 逗号分隔的列表，总长 ≤ 512，每一项 ≤ 100（服务按项限，超了回 400：先拒掉），不许有控制字符。 */
const commaList = () =>
  z
    .string()
    .max(512)
    .regex(NO_CONTROL, 'control characters are not allowed')
    .refine((value) => value.split(',').every((item) => item.trim().length <= ITEM_LENGTH_MAX), {
      message: `each item must be at most ${ITEM_LENGTH_MAX} characters`,
    })

/** 来源编号：ASCII；用户订阅源是 user:<slug>，带 * 的是前缀（user:*）。 */
const sourceList = () =>
  z
    .string()
    .max(512)
    .regex(/^[a-z0-9_:*-]+(,[a-z0-9_:*-]+)*$/i)
/**
 * 分类：「同 source 的写法」再放开非 ASCII 字母数字——分类名里有「财经」（预置源与用户源写中文，内置源写 finance，#2273 第 5 条），
 * 只收 ASCII 就取不到这一类了。
 */
const categoryList = () =>
  z
    .string()
    .max(512)
    .regex(/^[\p{L}\p{N}_:*-]+(,[\p{L}\p{N}_:*-]+)*$/u)
/** 影响类型、题材：逗号分隔的名称（名称里可以有空格与中文）。 */
const directionList = () =>
  z
    .string()
    .max(512)
    .regex(/^(positive|negative|neutral)(,(positive|negative|neutral))*$/)
const symbolList = () =>
  z
    .string()
    .max(512)
    .regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{3,12}(,[a-z0-9][a-z0-9.-]*\.[a-z]{3,12})*$/i)
const tradeDate = () => z.string().regex(TRADE_DATE, 'YYYY-MM-DD')
const market = () => z.enum(['cn', 'us', 'crypto'])
/** 关键词：空白分隔，≤ 5 个词、每词 ≤ 64 字；整串 ≤ 100（服务把 q 当一项限长）。 */
const keywords = () =>
  z
    .string()
    .max(ITEM_LENGTH_MAX)
    .regex(NO_CONTROL, 'control characters are not allowed')
    .refine((value) => value.split(/\s+/).filter(Boolean).length <= KEYWORDS_MAX, {
      message: `at most ${KEYWORDS_MAX} words`,
    })
    .refine((value) => value.split(/\s+/).every((word) => word.length <= KEYWORD_LENGTH_MAX), {
      message: `each word at most ${KEYWORD_LENGTH_MAX} characters`,
    })

export const feedParams = {
  limit: z.number().int().min(1).max(LIMIT_MAX).optional(),
  /** 只要这几个来源，逗号分隔（新闻服务的来源编号，如 jin10,cls-telegraph）。 */
  source: sourceList().optional(),
  category: categoryList().optional(),
  /** 只要带这些标的的新闻，逗号分隔，写成「代码.场所」（600519.XSHG、AAPL.XNAS、BTCUSDT.BINANCE）；服务按条目或它所在组的任一成员命中。 */
  symbol: symbolList().optional(),
  /** 关键词，空白分隔，标题里要有每一个词。 */
  q: keywords().optional(),
  /** 排序时间的范围，毫秒 epoch；from 含、to 不含，from 须早于 to（服务不合就回 400，原因进错误信息）。 */
  from: z.number().int().min(0).optional(),
  to: z.number().int().min(0).optional(),
  /** 市场：只要按这个市场对齐过交易日的；交易日条件在关心交易日的地方都显式带上。 */
  market: market().optional(),
  tradeDate: tradeDate().optional(),
  tradeDateFrom: tradeDate().optional(),
  tradeDateTo: tradeDate().optional(),
  impact: commaList().optional(),
  direction: directionList().optional(),
  theme: commaList().optional(),
  /** 上一页返回的 nextCursor，原样传回。 */
  cursor: z
    .string()
    .max(1024)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
}

export const daysParams = {
  market: market(),
  symbol: symbolList().optional(),
  /** 区间含端点，服务限 800 天。 */
  tradeDateFrom: tradeDate(),
  tradeDateTo: tradeDate(),
  impact: commaList().optional(),
  direction: directionList().optional(),
  theme: commaList().optional(),
  source: sourceList().optional(),
  category: categoryList().optional(),
  q: keywords().optional(),
}

export const themesParams = {
  market: market(),
  tradeDate: tradeDate(),
  symbol: symbolList().optional(),
  impact: commaList().optional(),
  direction: directionList().optional(),
}
