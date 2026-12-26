// SPDX-License-Identifier: AGPL-3.0-only
// 三家快讯（jin10.ts、cls.ts、eastmoney-news.ts）共用的文字与时间换算。三家的共同写法（2026-12-26 各取 50 条看到的）：
// 正文开头常把标题写成【标题】，后面接一句「金十数据12月25日讯，」「财联社12月25日电，」「《科创板日报》25日讯，」；没有标题的条目整条只有一段正文。
// 报头日期去掉再比标题，不然同一件事两家的标题字面差一截，归并不到一起。

const BEIJING = 8 * 3_600_000
/** 没有标题、第一句又太长时取前多少字当标题：看板一行放不下更长的。 */
const HEADLINE = 80

/** 北京时间 YYYY-MM-DD HH:MM:SS → 毫秒 epoch；认不出是 null。 */
export function beijingTime(text: unknown): number | null {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return null
  const time = Date.parse(`${text.replace(' ', 'T')}Z`) - BEIJING
  return Number.isFinite(time) ? time : null
}

const ENTITIES: Readonly<Record<string, string>> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

/** 网页片段 → 纯文字：换行的标签留一个空格，别的标签去掉，常见实体换回来。 */
export const plainNews = (html: unknown): string =>
  typeof html === 'string'
    ? html
        .replace(/<br\s*\/?>|<\/p>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name])
        .replace(/\s+/g, ' ')
        .trim()
    : ''

/** 比两处标题是不是同一句：空白与标点不算（东方财富标题写「，」、正文的【】里写空格）。 */
const bare = (text: string) => text.replace(/[\s\p{P}]/gu, '')

/** 上游给的标题（可能没有）与正文 → 标题与正文：正文里不重复标题，去掉报头日期；没有标题时拿第一句当标题。 */
export function splitNews(given: string, content: string): { title: string; summary: string } {
  let title = given.trim()
  let body = content.trim()
  const lead = /^【([^】]+)】/.exec(body)
  if (lead && (!title || bare(lead[1]) === bare(title))) {
    title ||= lead[1].trim()
    body = body.slice(lead[0].length).trim()
  }
  body = body.replace(/^(?:金十数据|财联社|《科创板日报》)(?:\d{1,2}月)?\d{1,2}日[讯电][，,]\s*/, '')
  if (title) return { title, summary: body === title ? '' : body }
  const first = /^[^。！？]+/.exec(body)?.[0] ?? body
  if (first.length <= HEADLINE) return { title: first, summary: body.slice(first.length + 1).trim() }
  return { title: `${body.slice(0, HEADLINE)}…`, summary: body }
}
