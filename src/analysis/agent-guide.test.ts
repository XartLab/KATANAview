// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { analysisGuide } from './agent-guide'
import { COMPONENT_NAMES, INTENTS } from './definition'
import { INTENT_VIEWS } from './shapes'
import { createKatanaCatalog } from './katana-catalog'
import { splitReply } from './reply-tools'

describe('给 Agent 看的分析工具说明', () => {
  const guide = analysisGuide()

  it('由目录生成：每个组件、每个函数都在，带我们写的中文说明与取值', () => {
    const catalog = createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null })
    // 只给内置工具用的件不写进说明（agent-guide.ts 的 BUILT_IN_ONLY）。
    const builtInOnly = [
      'RpsBoard',
      'FearGreedBoard',
      'BoardRotation',
      'MoneyShift',
      'LadderReplay',
      'LeadStock',
      'Mainline',
      'BoardQuadrant',
      'BoardMembers',
      'NextSeal',
      'AuctionHold',
      'NearLimit',
      'MarketHead',
      'ThemeLanes',
      'SealOutcome',
      'BoardStrength',
      'FormulaScreen',
      'LimitDesk',
      'TurnoverForecast',
      'EmotionCurves',
      'CnEvents',
      'DailyDigest',
      'CloseCompare',
      'KeyNews',
      'BullHistory',
      'ReminderList',
      'ThemePool',
      'DeskFocus',
      'PrevSealed',
      'RecapHead',
      'AuctionDesk',
      'AuctionScore',
      'IntradaySignals',
      'SpeedBoard',
      'QuotesGrid',
      'MinuteSignals',
    ]
    for (const name of COMPONENT_NAMES.filter((name) => !builtInOnly.includes(name)))
      expect(guide).toContain(`- ${name}：`)
    for (const name of builtInOnly) expect(guide).not.toContain(`- ${name}：`)
    for (const name of catalog.functions.keys()) expect(guide).toContain(`- ${name}(`)
    expect(guide).toContain('format?（price|percent|number|compact|cnAmount|auto|time|clock|datetime；')
    expect(guide).toContain('value（数；数，必须来自平台函数，不许写死）')
    expect(guide).toContain('children（子组件 id 清单；')
    // 协议的英文样板不进来。
    expect(guide).not.toContain('Represents a string')
  })

  it('带的例子本身是一份合规的工具', () => {
    const tools = splitReply(guide).filter((segment) => segment.kind === 'tool')
    expect(tools).toHaveLength(2)
    for (const tool of tools) expect(tool.kind === 'tool' && tool.check.ok).toBe(true)
  })

  it('写明来源角标与脚注的写法（#1069）', () => {
    expect(guide).toContain('"cite": true')
    expect(guide).toContain('[^dataset:数据集id]')
    expect(guide).toContain('[^external:来源标题]')
    expect(guide).toContain('cite?（值；写 true：数旁带来源角标')
  })

  // 预算随目录长：#443 的盘面视图（分组列表、药丸、分段条、进度条、居中条列表、分布柱、时间流、序列图、热图、瀑布）
  // 与 #1033 的 Plot、transform、输入控件、#1069 的来源角标合到一起，实测 10820 字，放到 11500。
  // 2026-11-21：加 Ladder 等 6 件后，原 11500 会截掉 A 股必要属性；数随件数涨，下次件再多就把 A 股件的说明拆成按需加载的一节。
  // 这次实测 11701 字，上限放到 12900（约留 10% 余量）。
  // 2026-11-23：Series 的状态带（#2192）、组件卡的四种画法（Readout 的 lcd、Gauge 的 meter / needle / sync、Sparkline 的 tile、Badge 的灯，#669）
  // 加完实测 13049 字（新属性的说明已压到最短；嵌套字段印不出来，形状只能写在顶层），照上面同一个算法放到 14400（约留 10% 余量）。
  // 再加就真该把 A 股件与组件卡画法拆成按需加载的一节了，不再抬上限。
  it('列出意图九类与对应的组件（决策记录 0059）', () => {
    for (const intent of INTENTS) expect(guide).toContain(`${intent} → `)
    expect(guide).toContain(`ranking → ${INTENT_VIEWS.ranking.join('、')}`)
    expect(guide).toContain('spatial → 目录里没有')
  })

  it('够短：每个新对话都附一次', () => {
    // 14400 → 14500（#2463）：表格多了 seats 列类型、FilterPills 多了 counts，各一句说明。
    // 14500 → 14550（#2470）：绑定键加了 @（@path、@call），说明与例子里共 29 处各多一个字，14493 → 14522。
    // 14550 → 14600（#2958）：FilterPills 多了 labelField，实测 14558 字，说明已压到最短。
    // 14600 → 15100：#2662（指数看板）与 #2667（技术评级）一起合入，各自在分支上量过 14850、14800 以内；合起来实测 15062 字。
    // 15100 → 15250（#2423）：Series 加事件旗（events、eventFields）与面积（area）各一句说明，多 112 字。
    // 15100 → 15450：#2643（市场环境主图 ScoreCycle）与 #2670（情绪雷达 EmotionRadar）各加一件，两边说明已压到最短，都合入后实测 15417 字。
    // 上面说过「再加就拆」：A 股件与组件卡画法拆成按需加载的一节另开票做，拆完把这里降回去。
    // 15450 → 15600：#2430 的事件旗（上面多的 112 字）与 #2644、#2673 这两件一起合入，实测 15544 字。
    expect(guide.length).toBeLessThan(15600)
  })
})
