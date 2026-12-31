// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 内置工具的分类与放进看板时的默认大小（#2194，学 OpenBB Workspace 的 widget 元数据里的 category 与默认格子大小，
// 2026-11-21 读自 #2194 的补充评论引的 widgets.json 文档；只学「分类」与「默认大小」两个字段，没抄代码与文字）。
// 分类给看板的组件库分组用；默认大小给「添加组件」新开一格时用。写在一张表里，不写在每个工具的定义上：
// 定义是 Agent 与存档也在用的写法，分类与格子大小只是看板这一层的事。
// 没有登记的工具（不是 A 股的）不分到 A 股的类里，组件库把它们收在最后的「通用」；没写大小的用看板的默认格（8 列 6 行）。
// 刷新与过期时间没有放这里：它们是数据集自己声明的（DatasetSpec.refresh，看板来源行的「30 秒刷新」就是它），工具里没有第二个旋钮可调。

export type ToolCategory = 'market' | 'limit' | 'theme' | 'rank' | 'flow' | 'news' | 'pre' | 'global' | 'screen'

/** 组件库里的分组与次序：照复盘吧看盘的先看大盘、再看涨停与题材、再看榜单资金的顺序。 */
export const TOOL_CATEGORIES: readonly { id: ToolCategory; name: () => string }[] = [
  { id: 'market', name: () => t`大盘与情绪` },
  { id: 'limit', name: () => t`涨停与连板` },
  { id: 'theme', name: () => t`题材与板块` },
  { id: 'rank', name: () => t`榜单与异动` },
  { id: 'flow', name: () => t`资金与龙虎榜` },
  { id: 'news', name: () => t`资讯与稿件` },
  { id: 'pre', name: () => t`盘前与外盘` },
  { id: 'global', name: () => t`全球与期货` },
  { id: 'screen', name: () => t`选股与回顾` },
]

/** category 不写：不归 A 股的哪一类（组件库收在「通用」），只登记默认大小。 */
type Meta = { category?: ToolCategory; size?: { w: number; h: number } }

const meta = (category: ToolCategory, size?: Meta['size']): Meta => ({ category, ...(size ? { size } : {}) })

/**
 * 默认大小（40 列 × 24 行的网格里占几列几行）取自内置看板里这个工具所在那一格的大小，没有逐个实测：
 * - 全景条 40 × 5：「题材涨停」顶上那一格，读数两行加分布柱放得下；
 * - 题材卡 20 × 10：一行两张卡（「题材涨停」里整宽 40 列时一行放三四张）；涨停时间线 20 × 9：站点两三排；
 * - 涨停梯队 16 × 11：「盘前盘中盘后」盘中页头条带里它那一格；
 * - 市场宽度 20 × 11：指数表、全景条、情绪温度叠在一起，「盘前盘中盘后」盘后页里 10 × 11 放不下（2026-11-26 在浏览器里看到全景条的读数收成「+3」），取两倍宽；
 * - 恐贪指数 20 × 24：「情绪恐贪」左列那一格，读数、走势与成分拆解竖排；右列留 20 列给市场宽度（它的全景条 18 列时分布柱被裁，2026-12-05 截图看到）（#2679）；
 * - 表格类的榜单、池子、指数、快讯 10 × 11：盘前页、盘后页里这几类表格那一格的大小；
 * - 技术评级 20 × 14：没有内置看板格可取，2026-12-05 在 1600×900 的浏览器里量：三个仪表一排加两行组头要这么大（#2665）。
 * - 每日数据汇总 24 × 12：推导——日期、题材、涨停、炸板率、赚钱效应、成交额、温度、跌停、连板约 690px，40 列约 1600px 的屏上 24 列约 960px 放得下再加三四列；
 *   今昨对比 12 × 11：四列约 410px，12 行指标加表头与总评约 11 行（#2681）。
 */
const META: Readonly<Record<string, Meta>> = {
  'cn-snapshot-peers': meta('rank', { w: 12, h: 11 }),
  'cn-indices': meta('market', { w: 10, h: 11 }),
  'cn-market-breadth': meta('market', { w: 20, h: 11 }),
  // 大盘指标 40 × 4：口径一行、两条比例条并排、9 格读数一行；趋势强度 24 × 18：读数一行、两张图、表放得下十来行。
  // 依据: 2026-12-20 在 1600×1000 的看板里截图（#2654）：40 × 6 时读数下面空出两行多，趋势强度 24 × 18 表露出 10 行。
  'cn-market-stats': meta('market', { w: 40, h: 4 }),
  'cn-market-trend': meta('market', { w: 24, h: 18 }),
  'cn-market-pulse': meta('market', { w: 40, h: 5 }),
  'cn-breadth-distribution': meta('market'),
  'cn-breadth-day': meta('market'),
  'cn-market-strip': meta('market'),
  'cn-focus-today': meta('theme', { w: 24, h: 11 }),
  'cn-prev-today': meta('limit', { w: 14, h: 7 }),
  'cn-recap-head': meta('market', { w: 40, h: 3 }),
  'cn-desk-pulse': meta('market', { w: 40, h: 3 }),
  'cn-intraday': meta('market'),
  'cn-sentiment-history': meta('market'),
  'cn-earning-effect': meta('market'),
  'cn-strength': meta('market'),
  'cn-short-term': meta('market'),
  'cn-review-regime': meta('market'),
  'cn-real-heat': meta('market'),
  'cn-daily-digest': meta('market', { w: 24, h: 12 }),
  'cn-close-compare': meta('market', { w: 12, h: 11 }),
  'cn-similar-days': meta('market', { w: 20, h: 12 }),
  'cn-market-regime': meta('market', { w: 13, h: 14 }),
  'cn-regime-trend': meta('market', { w: 27, h: 17 }),
  'cn-regime-ladder': meta('market', { w: 13, h: 14 }),
  'cn-regime-phases': meta('market', { w: 27, h: 11 }),
  'cn-fear-greed': meta('market', { w: 20, h: 24 }),
  'cn-limit-ladder': meta('limit', { w: 16, h: 11 }),
  'cn-ladder-groups': meta('limit', { w: 16, h: 11 }),
  'cn-limit-pools': meta('limit', { w: 10, h: 11 }),
  // 16 × 14：七列（状态、名称、连板、封单、走势、最近、池封单）放得下，窄了件自己收列（seal-book.css）。
  'cn-seal-book': meta('limit', { w: 16, h: 14 }),
  'cn-theme-pool': meta('limit', { w: 28, h: 19 }),
  'cn-seal-times': meta('limit', { w: 12, h: 6 }),
  'cn-limit-up-feed': meta('limit', { w: 20, h: 9 }),
  'cn-resealed': meta('limit'),
  'cn-broken-drop': meta('limit'),
  'cn-themes': meta('theme', { w: 20, h: 10 }),
  'cn-theme-rotation': meta('theme'),
  'cn-hot-boards': meta('theme'),
  'cn-board-rank': meta('theme'),
  'cn-sector-map': meta('theme'),
  'cn-concept-map': meta('theme'),
  'cn-sina-boards': meta('theme'),
  'cn-board-members': meta('theme'),
  'cn-hot-overview': meta('theme'),
  'cn-top-concepts': meta('theme'),
  'cn-gainers': meta('rank', { w: 10, h: 11 }),
  'cn-quotes': meta('rank', { w: 20, h: 12 }),
  'cn-losers': meta('rank', { w: 10, h: 11 }),
  'cn-amount': meta('rank'),
  'cn-turnover': meta('rank'),
  'cn-popularity': meta('rank', { w: 10, h: 11 }),
  'cn-soaring': meta('rank', { w: 10, h: 11 }),
  'cn-market-changes': meta('rank'),
  'cn-speed-up': meta('rank'),
  'cn-speed-down': meta('rank'),
  'cn-rocket-changes': meta('rank'),
  'cn-dive-changes': meta('rank'),
  'cn-big-orders': meta('rank'),
  'cn-period-rank': meta('rank'),
  'cn-dragon-tiger': meta('flow'),
  'cn-dragon-tiger-traders': meta('flow'),
  'cn-dragon-tiger-seats': meta('flow'),
  'cn-dragon-tiger-top': meta('flow'),
  'cn-dragon-tiger-seat-view': meta('flow'),
  'cn-fund-flow': meta('flow'),
  // 24 × 14：「盘中资金动向」里它整宽 40 × 14；单独加进别的看板时取一半多的宽，右端标签与右栏榜单放得下（BoardRotationView 的 WIDE_MIN）。
  'cn-board-rotation': meta('theme', { w: 24, h: 14 }),
  'cn-money-shift': meta('flow', { w: 20, h: 14 }),
  'cn-ladder-replay': meta('limit', { w: 20, h: 14 }),
  'cn-next-seal': meta('limit', { w: 20, h: 14 }),
  'cn-auction-hold': meta('pre', { w: 20, h: 14 }),
  'cn-near-limit': meta('limit', { w: 20, h: 14 }),
  'cn-theme-lanes': meta('theme', { w: 20, h: 14 }),
  'cn-seal-outcome': meta('limit', { w: 20, h: 14 }),
  'cn-limit-up-list': meta('limit', { w: 12, h: 18 }),
  'cn-board-quadrant': meta('theme', { w: 20, h: 14 }),
  // 题材涨停 40 × 19：「题材涨停」里整宽；题材卡一排加瀑布图至少要 12 行才看得到二三十根条。预测成交 10 × 5：顶条右边那一格，大数、一行读数、小图、昨日涨停四行。
  'cn-limit-desk': meta('theme', { w: 24, h: 14 }),
  'cn-turnover-forecast': meta('theme', { w: 10, h: 5 }),
  'cn-stock-flow': meta('flow'),
  'cn-news': meta('news', { w: 10, h: 11 }),
  // 20 × 16：半宽（40 列网格的 20 列），首屏两行卡片下面再露几行「更多」；起步值，没在不同屏宽下量过，同上表其他格子是取看板里的样子。
  'cn-key-news': meta('news', { w: 20, h: 16 }),
  // 24 × 20：读数四组一行、分时小图与逐分钟表、回放的三行表单放得下；窄了表自己收列（minute-signals.css）。
  'cn-minute-signals': meta('rank', { w: 24, h: 20 }),
  'cn-announcements': meta('news', { w: 10, h: 11 }),
  'cn-reminders': meta('news', { w: 12, h: 11 }),
  // 16 × 14：周视图一行五个交易日格，每格要放得下三四类计数与解禁市值（约 120px 宽），16 列在 1600 宽下约 640px。
  'cn-events': meta('news', { w: 16, h: 14 }),
  'cn-morning-brief': meta('news'),
  'cn-recap': meta('news'),
  'cn-next-day': meta('news'),
  'cn-auction': meta('pre'),
  // 18 × 14：名称、分、涨幅、金额、额比、抢筹、连板、徽记八列与上面一排工具放得下（AuctionScoreView 的 NARROW_PX 560 以上不收列）。
  'cn-auction-score': meta('pre', { w: 18, h: 14 }),
  'cn-overseas': meta('pre'),
  'cn-global-indices': meta('global'),
  'cn-futures': meta('global'),
  'cn-futures-oi': meta('global'),
  'cn-rps': meta('screen'),
  'cn-market-phase': meta('market'),
  'cn-mainline': meta('theme'),
  'cn-day-ladder': meta('limit'),
  'cn-board-rank-rotation': meta('theme'),
  'cn-theme-members': meta('theme'),
  'cn-abnormal-edge': meta('screen'),
  // 20 × 14：指标卡三排加一张六七期的表放得下；窄到 380px 的格件自己降级（financials.css 的容器查询）。
  'cn-financials': meta('screen', { w: 20, h: 14 }),
  // 24 × 20：两榜并排（各 6 行，每行两行高）、矩阵 13 行、成分表放得下十来行；窄于 720px 的格两榜上下叠（board-strength.css 的容器查询）。没实测，照这个推。
  'cn-board-strength': meta('theme', { w: 24, h: 20 }),
  'cn-new-high': meta('screen'),
  // 指数页（#2661）：表窄、图宽；大小照模板「指数」里的格子。
  'cn-index-day': meta('market', { w: 10, h: 13 }),
  'cn-index-daily': meta('market', { w: 18, h: 13 }),
  'cn-index-intraday': meta('market', { w: 12, h: 13 }),
  'cn-index-compare': meta('market', { w: 18, h: 11 }),
  // 20 × 12：「选股分析」里它跟百日新高叠在右上那一格；宽格（≥ 680px）排行在左、详情在右，窄了详情叠到下面（bull-history.css）。
  'cn-bull-history': meta('screen', { w: 20, h: 12 }),
  // 20 × 24：卡片三组加合并表要一屏的高；单独加进别的看板时也取半屏宽、整屏高（同 RPS 强度在「选股分析」里的那一格）。
  'cn-formula-screen': meta('screen', { w: 20, h: 24 }),
  'cn-technical-rating': meta('screen', { w: 20, h: 14 }),
  // 网页格（#2746）20 × 12：半宽、24 行网格的一半高，网页的标题与几屏正文看得清；看板默认的 8 × 6 只放得下地址条。没实测，照这个推。
  'web-page': { size: { w: 20, h: 12 } },
  // 监控通知 12 × 11：同「今日重要提醒」，带类型筛的事件列表；不归 A 股的类，价格告警哪个市场都有。
  'monitor-feed': { size: { w: 12, h: 11 } },
}

/** 一个工具在组件库里属于哪一类；没登记（不是 A 股的）是 undefined。 */
export const toolCategory = (id: string): ToolCategory | undefined => META[id]?.category

/** 一个工具放进看板新开一格时的默认大小；没写的用看板的默认格。 */
export const toolSize = (id: string): { w: number; h: number } | undefined => META[id]?.size
