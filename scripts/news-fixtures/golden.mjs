// SPDX-License-Identifier: AGPL-3.0-only
// 新闻夹具的样本库内容（XartLab/KATANAview#2189 规格第 5、13 节）：写进 newsnow 的库，再由 record-news-fixtures.mjs 录下服务的响应。
// 金样例（605990.XSHG 的几天）按规格第 5 节的表；凑满一屏的 30 行以上用 newsnow 自己的测试夹具 test/fixtures/enrich-sample.json
// （真采集的财经快讯标题，2026-11-22 采，标注见它的 meta）。时间是设定的，不是原来的发布时间。
// 所有「标注」（影响类型、方向、要点、题材）都是这里写进库的，**不是模型的输出**：库里没配模型。

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 北京时间的时刻写成带时区的 ISO（Date.parse 认）。 */
const bj = (day, time) => `${day}T${time}:00+08:00`

/** 金样例的标的：模拟 A 股池里有 K 线的 605990.XSHG（词典里没有它，标的是直接写进库的）。 */
export const GOLDEN_SYMBOL = '605990.XSHG'
const NAME = '模拟沪主板'

/** 同一事件由两个来源报道（走 newsnow 的去重分组，成「2 源」）。 */
const goldenItems = () => [
  // 11-23（周一）盘中：公告 · 利好 · 两个来源
  {
    source: 'ths',
    id: 'golden-1a',
    at: bj('2026-11-23', '10:12'),
    title: `${NAME}：控股股东拟增持不低于1亿元`,
    url: 'https://example.com/golden/1a',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '公告', direction: 'positive', gist: '控股股东拟增持不低于1亿元', themes: ['增持'] },
  },
  {
    source: 'jin10',
    id: 'golden-1b',
    at: bj('2026-11-23', '10:14'),
    title: `${NAME}：控股股东拟增持不低于1亿元`,
    url: 'https://example.com/golden/1b',
    symbols: [GOLDEN_SYMBOL],
  },
  // 11-24（周二）四条：公告 2（利好）、市场情绪 1（利空）、没标 1
  {
    source: 'ths',
    id: 'golden-2a',
    at: bj('2026-11-24', '09:50'),
    title: `${NAME}：披露前三季度业绩预增公告，净利润同比预增60%至80%`,
    url: 'https://example.com/golden/2a',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '公告', direction: 'positive', gist: '前三季度净利润预增60%至80%', themes: ['业绩预增'] },
  },
  {
    source: 'cls-telegraph',
    id: 'golden-2b',
    at: bj('2026-11-24', '10:30'),
    title: `${NAME}：中标某省级项目，合同金额约2.3亿元`,
    url: 'https://example.com/golden/2b',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '公告', direction: 'positive', gist: '中标省级项目，合同约2.3亿元', themes: ['中标'] },
  },
  {
    source: 'jin10',
    id: 'golden-2c',
    at: bj('2026-11-24', '13:20'),
    title: `${NAME}午后快速回落，成交放大`,
    url: 'https://example.com/golden/2c',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '市场情绪', direction: 'negative', gist: '午后快速回落，成交放大', themes: [] },
  },
  {
    source: 'ths',
    id: 'golden-2d',
    at: bj('2026-11-24', '14:10'),
    title: `${NAME}：互动平台回复投资者关于新产线进展的提问`,
    url: 'https://example.com/golden/2d',
    symbols: [GOLDEN_SYMBOL],
  },
  // 11-24 15:40（收盘后）：对齐到 11-25，时段「盘后」
  {
    source: 'ths',
    id: 'golden-3',
    at: bj('2026-11-24', '15:40'),
    title: `${NAME}所在行业协会发布年度景气报告`,
    url: 'https://example.com/golden/3',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '行业与题材', direction: 'neutral', gist: '行业协会发布年度景气报告', themes: ['行业景气'] },
  },
  // 11-26（周四）：公司经营 · 中性；与另一只白酒股的消息、一条 AI 题材、一条没有题材的，合起来给「当日事件」按题材分组
  {
    source: 'ths',
    id: 'golden-4',
    at: bj('2026-11-26', '10:05'),
    title: `${NAME}披露三季度经营数据`,
    url: 'https://example.com/golden/4',
    symbols: [GOLDEN_SYMBOL],
    tags: { impact: '公司经营', direction: 'neutral', gist: '披露三季度经营数据', themes: ['白酒'] },
  },
  {
    source: 'cls-telegraph',
    id: 'golden-5',
    at: bj('2026-11-26', '11:02'),
    title: '贵州茅台：召开三季度业绩说明会，回应渠道库存与价格问题',
    url: 'https://example.com/golden/5',
    tags: { impact: '公司经营', direction: 'neutral', gist: '召开三季度业绩说明会', themes: ['白酒'] },
  },
  {
    source: 'jin10',
    id: 'golden-6',
    at: bj('2026-11-26', '13:35'),
    title: '多家算力公司披露智算中心建设进展，AI服务器订单持续增长',
    url: 'https://example.com/golden/6',
    tags: { impact: '行业与题材', direction: 'positive', gist: '智算中心建设推进，服务器订单增长', themes: ['AI'] },
  },
  {
    source: 'ths',
    id: 'golden-7',
    at: bj('2026-11-26', '14:20'),
    title: '央行今日开展逆回购操作，净投放资金',
    url: 'https://example.com/golden/7',
    tags: { impact: '政策与监管', direction: 'neutral', gist: '央行开展逆回购操作', themes: [] },
  },
  {
    source: 'ths',
    id: 'golden-8',
    at: bj('2026-11-26', '14:40'),
    title: '三季度宏观数据解读：工业增加值与社会消费品零售总额同步回升',
    url: 'https://example.com/golden/8',
  },
]

const IMPACT_RULES = [
  [/公告|增持|减持|回购|预增|预亏|中标|定增|解禁|分红|年报|季报|业绩/, '公告'],
  [/央行|证监会|国务院|发改委|监管|政策|部委|交易所/, '政策与监管'],
  [/美联储|CPI|美股|原油|黄金|美元|关税|欧洲|日本|海外/, '外盘与宏观'],
  [/涨停|跌停|北向|主力|成交|收盘|盘面|板块/, '市场情绪'],
  [/签约|订单|合作|发布|投产|产品|融资|上市/, '公司经营'],
]
const POSITIVE = /增持|回购|预增|中标|增长|上涨|突破|大涨|新高|签约|合作/
const NEGATIVE = /减持|处罚|亏损|下跌|立案|暴跌|下滑|违约|跌停/

/** 凑满一屏用的真标题：按固定规则写标注，每 7 条留一条不标，每 5 条一条没有题材。 */
function fillerItems(newsnowDir) {
  const { samples } = JSON.parse(readFileSync(join(newsnowDir, 'test/fixtures/enrich-sample.json'), 'utf8'))
  const sources = ['ths', 'jin10', 'cls-telegraph']
  const picked = samples
    .filter((sample) => sources.includes(sample.source) || sample.source === 'wallstreetcn-quick')
    .slice(0, 56)
  return picked.map((sample, index) => {
    const minutes = 9 * 60 + 35 + index * 5 // 11-27 09:35 起，每 5 分钟一条，最晚约 14:10，都在收盘前
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0')
    const mm = String(minutes % 60).padStart(2, '0')
    const impact = IMPACT_RULES.find(([pattern]) => pattern.test(sample.title))?.[1] ?? '行业与题材'
    const direction = POSITIVE.test(sample.title) ? 'positive' : NEGATIVE.test(sample.title) ? 'negative' : 'neutral'
    return {
      // 来源按排位轮着用（样本里的来源有的不在内置列表的财经分类里，统一成三个财经快讯源）
      source: sources[index % sources.length],
      id: `filler-${String(index).padStart(2, '0')}`,
      at: bj('2026-11-27', `${hh}:${mm}`),
      title: sample.title,
      url: `https://example.com/filler/${index}`,
      tags:
        index % 7 === 6
          ? undefined
          : { impact, direction, gist: sample.title.slice(0, 40), themes: index % 5 === 4 ? [] : [impact] },
    }
  })
}

/** 写库计划：按时间先后排好（先进库的先成组的主条目）。 */
export function buildPlan(newsnowDir) {
  const items = [...goldenItems(), ...fillerItems(newsnowDir)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return { symbol: GOLDEN_SYMBOL, items }
}
