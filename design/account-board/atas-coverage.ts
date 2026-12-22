// SPDX-License-Identifier: AGPL-3.0-only
// 2026-12-22 对照 ATAS 官方帮助与本仓库。统计只描述对齐表，场景另按源码核对。
export const summary = {
  source: 'docs/parity/atas-x.md · cebd7568 · 按 scripts/parity/verify.py 的七列规则逐行重算',
  total: 1023,
  present: 337,
  partial: 212,
  missing: 404,
  backend: 67,
  excluded: 3,
  limits: '表头仍写 982 行。各节口径不同，含重复场景和待核条目。旧标记「等后端」仍有 67 行。下列场景核对了源码，未逐项在浏览器验收。',
  // 节名、行数、有、部分、没有、等后端、不做。保留旧分类，便于与原表逐节核对。
  sections: [
    ['模块', 48, 11, 17, 20, 0, 0],
    ['图表', 130, 65, 36, 29, 0, 0],
    ['指标', 331, 42, 41, 214, 34, 0],
    ['绘图', 69, 47, 10, 12, 0, 0],
    ['智能盘口', 76, 37, 15, 24, 0, 0],
    ['成交带', 47, 40, 6, 1, 0, 0],
    ['交易', 99, 30, 30, 38, 0, 1],
    ['回放与复盘', 46, 18, 21, 5, 0, 2],
    ['热力图', 40, 15, 6, 19, 0, 0],
    ['告警', 24, 9, 2, 13, 0, 0],
    ['工作区', 62, 21, 20, 21, 0, 0],
    ['连接与数据', 30, 0, 3, 2, 25, 0],
    ['版本新增', 4, 0, 0, 0, 4, 0],
    ['待核', 17, 2, 5, 6, 4, 0],
  ],
}

const help = 'https://help.atas.net/en/support/solutions/articles/'
const dom = help + '72000602621-smart-dom-window-overview'
const journal = help + '72000660488-trading-journal-trading-statistics-'
const replay = 'https://atas.net/modules/market-replay/'

export const coverage: Array<{
  task: string
  atas: string
  current: string
  gap: string
  place: string
  source: string
  evidence: string
}> = [
  {
    task: '联动盯盘',
    atas: '同色组的窗口同步切换品种。',
    current: '交易模板把图表、自选、详情、盘口与账户编入同组。',
    gap: '自选拖到另一面板换品种的交互待核。',
    place: '监控、交易工作区',
    source: help + '72000637162-windows-linking',
    evidence: 'src/workspace/templates/templates.ts',
  },
  {
    task: '多股同屏',
    atas: '可组合多张图表。未核到 A 股迷你 K 卡墙。',
    current: '多股模板并排完整图表，自选按需补日 K。',
    gap: 'KATANA 扩展。用 MiniKCardGrid 看一组自选，点卡片联动主图。',
    place: 'A 股个股盯盘 → 自选',
    source: help + '72000602516-workspace-setting',
    evidence: 'src/panels/watchlist/WatchlistBody.tsx',
  },
  {
    task: '盘口下单',
    atas: 'Smart DOM 显示买卖档位，支持撤单和平仓。',
    current: '盘口有本账户委托标记、仓位和交易栏。',
    gap: '逐场所的撤单、平仓和拒单回报仍需联测。',
    place: '交易 → 市场深度',
    source: dom,
    evidence: 'src/panels/dom/DomBody.tsx',
  },
  {
    task: '买卖深度曲线',
    atas: 'DOM 看瞬时挂单，未核到同款独立累计曲线。',
    current: '已有独立深度曲线，按真实订单簿计算双侧累计量。',
    gap: 'KATANA 扩展。交易模板可直接挂现成面板，窄栏再考虑 DepthChart。',
    place: '加密交易 → 盘口旁',
    source: dom,
    evidence: 'src/panels/depth-chart/depth-chart-painter.ts',
  },
  {
    task: '逐笔与足迹',
    atas: 'Smart Tape 聚合成交，足迹按柱内价位看成交。',
    current: '有成交带、买卖带、全价位和图表足迹绘制层。',
    gap: '按数据源核对逐笔方向及买一卖一缺失时的显示。',
    place: '订单流 → 足迹图、成交带',
    source: help + '72000602608-description-setting-templates-smart-tape-',
    evidence: 'src/panels/packs/orderflow.ts · packages/chart/src/gpu/footprint-layer.ts',
  },
  {
    task: '流动性热力图',
    atas: '按时间显示限价挂单，可与足迹和盘口组合。',
    current: '热力图会回填 15 分钟深度历史。',
    gap: '更长的历史取决于数据源和存储，不能靠当前盘口还原。',
    place: '订单流 → 热力图',
    source: help + '72000660059-heatmap',
    evidence: 'src/panels/heatmap/heatmap-painter.ts',
  },
  {
    task: '指标与画线',
    atas: '可配置指标参数与显示，管理绘图对象。',
    current: '有指标设置、模板、对象树和绘图设置。',
    gap: '第 3 节有 331 行，需逐项核算算法和渲染，不能按入口计数。',
    place: '图表 → 指标、对象树',
    source: help + '72000602613-indicator-settings-window',
    evidence: 'src/panels/chart/indicators/IndicatorDialog.tsx · src/panels/chart/ObjectTreeDialog.tsx',
  },
  {
    task: '价格告警',
    atas: '按市场条件触发通知。',
    current: '告警面板订阅服务记录，有暂停、编辑和导出入口。',
    gap: '离线重连补报与指标告警的覆盖范围待逐项验收。',
    place: '监控 → 告警',
    source: help + '72000602238-alerts',
    evidence: 'src/panels/alerts/AlertsBody.tsx',
  },
  {
    task: '下单与账户核对',
    atas: '盘口提供交易控制，模拟账户与行情连接分开。',
    current: '订单票据可设止盈止损和只减仓，账户明细可切换账户。',
    gap: '对冲持仓暂不对账。模拟、回放、实盘须分别验收。',
    place: '交易 → 下单、账户',
    source: help + '72000602259-connecting-to-atas-sim',
    evidence: 'src/panels/order-ticket/OrderTicketBody.tsx · src/panels/accounts/AccountsBody.tsx',
  },
  {
    task: '历史回放',
    atas: '可选真实逐笔与盘口，也提供生成数据模式。',
    current: '回放条有倍速和日期控制，回放交易可设初始资金、佣金与滑点。',
    gap: '真实历史盘口依赖数据源。两种生成行情模式按产品决定不做。',
    place: '图表 → 回放、回放交易',
    source: replay,
    evidence: 'src/connections/sources/replay.ts · src/panels/replay-trading/spec.tsx',
  },
  {
    task: '账户复盘',
    atas: '按账户、品种、剧本筛选，核对交易与成交。',
    current: '账户内日志固定所选账户，独立日志可看全库。',
    gap: '多账户任意组合筛选与整份统计表导出尚待补齐。',
    place: '账户 → 日志、独立交易日志',
    source: journal,
    evidence: 'src/panels/packs/TradingAccount.tsx · src/panels/journal/journal-data.ts',
  },
  {
    task: '交易日历',
    atas: '按日查看盈亏、笔数、胜率并写日记。',
    current: '已有月历、周汇总和每日胜率条。对齐表第 8 节第 34 行已过时。',
    gap: '未见每日笔记入口，单笔备注不能替代日记。',
    place: '日志 → 统计 → 日历',
    source: journal,
    evidence: 'src/panels/journal/TradingCalendar.tsx',
  },
  {
    task: '净值与回撤',
    atas: '统计最大回撤并绘制权益曲线。',
    current: '已有金额回撤、净值对基准和镜像回撤区间。',
    gap: '独立水下图是 KATANA 扩展。UnderwaterChart 只接可计算的回撤率。',
    place: '日志 → 净值、回放 → 概览',
    source: 'https://atas.net/modules/trading-journal/',
    evidence: 'src/panels/ledger-tables/NavBenchmark.tsx · src/panels/ledger-tables/nav-view.ts',
  },
  {
    task: '期权报价',
    atas: 'Option Board 可按到期系列查看期权链。',
    current: '现有加密模板未挂期权报价板。',
    gap: '需核对期权链数据源和合约规格，仅有展示组件不足以接入。',
    place: '衍生品工作区候选',
    source: help + '72000661117-how-to-use-option-board-in-atas',
    evidence: 'src/workspace/templates/templates.ts',
  },
]
