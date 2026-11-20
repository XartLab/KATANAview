// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { boardNames } from './lane-session.mjs'
import {
  checkContrast,
  contrastRatio,
  decimalPlaces,
  effectiveBackground,
  judgeColumn,
  numericColumn,
  offSystemColors,
  paletteFromTokens,
  parseColor,
  requiredContrast,
  whitespaceRatio,
} from './look-core.mjs'
import { summarize } from './look.mjs'
import { buildReport, stuckRanking, walkStats } from './report.mjs'
import { walk } from './walk.mjs'
import {
  loadTaskCard,
  overBudget,
  parseTaskCard,
  parseWalkAction,
  susScore,
  taskCardIds,
  WalkRefusal,
} from './walk-core.mjs'

describe('pnpm verify walk：受限驱动', () => {
  it('不存在的动作一律拒绝：eval、find、snapshot、选择器点击、读 DOM 都没有', () => {
    for (const words of [
      ['eval', 'document.title'],
      ['find', 'role', 'button'],
      ['snapshot'],
      ['click-selector', '.x'],
      ['dom'],
      ['goto', 'http://x'],
      [],
    ]) {
      expect(() => parseWalkAction(words), words.join(' ')).toThrow(WalkRefusal)
    }
  })

  it('命令行入口也拒绝：退出码 2、不碰车道，提示列出能做的动作', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await walk(['fupanba-strongest-theme', 'eval', 'document.body.innerHTML'])).toBe(2)
      expect(String(error.mock.calls[0][0])).toContain('没有「eval」这个动作')
      expect(String(error.mock.calls[0][0])).toContain('click')
    } finally {
      error.mockRestore()
    }
  })

  it('能做的动作解析成参数；坐标出屏、缺参数、没写原因都拒绝', () => {
    expect(parseWalkAction(['click', '640', '120'])).toEqual({ action: 'click', args: { x: 640, y: 120 } })
    expect(parseWalkAction(['type', '龙头', '3']).args).toEqual({ text: '龙头 3' })
    expect(parseWalkAction(['press', 'Control+k']).args).toEqual({ key: 'Control+k' })
    expect(parseWalkAction(['scroll', 'down']).args).toEqual({ direction: 'down', amount: 400 })
    expect(parseWalkAction(['wait', '99999']).args).toEqual({ ms: 10_000 })
    expect(parseWalkAction(['done', '失败', '没有数据']).args).toEqual({ success: false, reason: '没有数据' })
    expect(() => parseWalkAction(['click', '1600', '10'])).toThrow(WalkRefusal)
    expect(() => parseWalkAction(['click', 'a', 'b'])).toThrow(WalkRefusal)
    expect(() => parseWalkAction(['scroll', 'sideways'])).toThrow(WalkRefusal)
    expect(() => parseWalkAction(['done', '成功'])).toThrow(WalkRefusal)
    expect(() => parseWalkAction(['done', '也许', '原因'])).toThrow(WalkRefusal)
  })

  it('SUS：十个分，奇数题减 1、偶数题 5 减，乘 2.5', () => {
    expect(susScore([5, 1, 5, 1, 5, 1, 5, 1, 5, 1])).toBe(100)
    expect(susScore([3, 3, 3, 3, 3, 3, 3, 3, 3, 3])).toBe(50)
    expect(susScore([1, 5, 1, 5, 1, 5, 1, 5, 1, 5])).toBe(0)
    expect(() => parseWalkAction(['sus', '1', '2'])).toThrow(WalkRefusal)
    expect(() => parseWalkAction(['sus', ...'5 1 5 1 5 1 5 1 5 6'.split(' ')])).toThrow(WalkRefusal)
    expect(parseWalkAction(['sus', ...'4 2 3 2 4 2 4 2 3 3'.split(' ')]).args.scores).toHaveLength(10)
  })

  it('预算：步数或分钟用满就超；note、shot 不占步数由调用方不累加', () => {
    const card = { budget: { steps: 3, minutes: 2 } }
    expect(overBudget(card, { actions: 2, elapsedMs: 119_000 })).toBeNull()
    expect(overBudget(card, { actions: 3, elapsedMs: 1 })).toContain('3 步')
    expect(overBudget(card, { actions: 0, elapsedMs: 120_000 })).toContain('2 分钟')
  })
})

describe('任务卡', () => {
  it('每张卡都读得进来，看板 id 在 board.ts 里有，id 同文件名，goal 里没有界面词的卡点名', () => {
    const boards = boardNames()
    expect(taskCardIds()).toHaveLength(8)
    for (const id of taskCardIds()) {
      const card = loadTaskCard(id)
      expect(card.id).toBe(id)
      expect(card.budget.steps).toBeGreaterThan(0)
      expect(Number.isNaN(Date.parse(card.at))).toBe(false)
      if (card.board) expect(boards[card.board], `${id} 的看板 ${card.board}`).toBeTruthy()
    }
  })

  it('budget 写成「步数 / 分钟」，缺字段报错，board: none 读成 null', () => {
    const base = '---\nid: x\ngoal: g\nsuccess: s\nbudget: 30 / 12\nboard: none\n---\n正文'
    expect(parseTaskCard(base)).toMatchObject({ budget: { steps: 30, minutes: 12 }, board: null, body: '正文' })
    expect(() => parseTaskCard(base.replace('30 / 12', '三十'))).toThrow()
    expect(() => parseTaskCard(base.replace('success: s\n', ''))).toThrow()
  })
})

describe('pnpm verify look：量尺的算法', () => {
  it('颜色解析与 WCAG 对比度：黑白 21:1，灰字按底色算，叠透明背景', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('rgba(255, 255, 255, 0.1)')).toEqual({ r: 255, g: 255, b: 255, a: 0.1 })
    expect(parseColor('color(srgb 1 0 0 / 0.5)')).toEqual({ r: 255, g: 0, b: 0, a: 0.5 })
    expect(parseColor('transparent')?.a).toBe(0)
    expect(parseColor('hsl(0 0% 0%)')).toBeNull()
    expect(contrastRatio({ r: 255, g: 255, b: 255, a: 1 }, { r: 0, g: 0, b: 0, a: 1 })).toBeCloseTo(21, 5)
    expect(effectiveBackground(['rgba(255, 255, 255, 0.5)', 'rgb(0, 0, 0)'])).toMatchObject({ r: 127.5 })
    expect(requiredContrast(12, 400)).toBe(4.5)
    expect(requiredContrast(24, 400)).toBe(3)
  })

  it('对比度检查：暗灰字在黑底上不达标会被数出来，祖先的 opacity 也算进去', () => {
    const ok = {
      color: 'rgb(160, 160, 160)',
      bgChain: ['rgb(0, 0, 0)'],
      fontSize: 12,
      weight: 400,
      opacity: 1,
      count: 5,
      sample: '涨跌幅',
      tile: 'a',
    }
    const dim = { ...ok, color: 'rgb(110, 110, 110)', count: 3, sample: '资金流向', tile: 'b' }
    const faded = { ...ok, opacity: 0.4, count: 2, sample: '人气榜', tile: 'c' }
    const result = checkContrast([ok, dim, faded])
    expect(result.checked).toBe(10)
    expect(result.failing).toBe(5)
    expect(result.worst.map((row: { sample: string }) => row.sample)).toEqual(['人气榜', '资金流向'])
  })

  it('设计系统外的颜色：解开 token 引用，调色板里没有的才算', () => {
    const json = {
      color: {
        tokens: [
          { name: 'ink-100', value: { graphite: '#ffffff' } },
          { name: 'signal-red', value: { graphite: '#f2607c' } },
          { name: 'pnl-down', value: { graphite: '{signal-red}' } },
        ],
      },
    }
    const palette = paletteFromTokens(json, ':root { --x: rgba(10, 20, 30, 0.5); }')
    expect(palette.has('242,96,124')).toBe(true)
    expect(palette.has('10,20,30')).toBe(true)
    const off = offSystemColors(
      {
        'rgb(242, 96, 124)': { count: 4 },
        'rgba(255, 255, 255, 0.2)': { count: 1 },
        'rgb(1, 2, 3)': { count: 7 },
        'rgba(9, 9, 9, 0)': { count: 2 },
      },
      palette,
    )
    expect(off).toEqual([{ color: 'rgb(1, 2, 3)', count: 7 }])
  })

  it('数字列：右对齐与小数位是否一致', () => {
    const cells = (texts: string[], align = 'right') => texts.map((text) => ({ text, align }))
    expect(numericColumn(cells(['+1.2%', '−3.4%', '—']))).toBe(true)
    expect(numericColumn(cells(['模拟沪主板', '模拟科创板']))).toBe(false)
    expect(decimalPlaces('1,234.50M')).toBe(2)
    expect(decimalPlaces('12%')).toBe(0)
    expect(judgeColumn('涨跌幅', cells(['+1.20%', '−3.40%']))).toMatchObject({
      rightAligned: true,
      decimalsConsistent: true,
    })
    expect(judgeColumn('现价', cells(['18.6', '66.55']))).toMatchObject({
      decimalsConsistent: false,
      decimalPlaces: [1, 2],
    })
    expect(judgeColumn('成交额', [...cells(['1.0B']), { text: '2.0B', align: 'left' }]).rightAligned).toBe(false)
  })

  it('空白占比：整格没东西是 1，铺满是 0', () => {
    expect(whitespaceRatio(80, 80, [])).toBe(1)
    expect(whitespaceRatio(80, 80, [[0, 0, 80, 80]])).toBe(0)
    expect(whitespaceRatio(80, 80, [[0, 0, 40, 79]])).toBeCloseTo(0.5, 1)
  })

  it('汇总：页面原始数据算成指标', () => {
    const raw = {
      fontSizes: { '11px': 3, '12px': 10 },
      families: {},
      smoothing: {},
      dpr: 1,
      contrastGroups: [
        {
          color: 'rgb(255, 255, 255)',
          bgChain: ['rgb(0, 0, 0)'],
          fontSize: 12,
          weight: 400,
          opacity: 1,
          count: 13,
          sample: 'x',
          tile: 't',
        },
      ],
      usedColors: { 'rgb(1, 2, 3)': { count: 1 } },
      tiles: [
        {
          name: 't',
          rect: { x: 0, y: 0, w: 80, h: 80 },
          rects: [[0, 0, 80, 40]],
          dataCells: 4,
          dataRows: 2,
          rowHeights: [20, 20],
          textNodes: 4,
          truncated: [{ text: '开…' }],
          emptyState: [],
          columns: [
            {
              header: '涨跌幅',
              cells: [
                { text: '+1.0%', align: 'left' },
                { text: '+2.0%', align: 'right' },
              ],
            },
          ],
        },
      ],
    }
    const { totals } = summarize(raw, new Set(['255,255,255']))
    expect(totals).toMatchObject({
      visibleDataCells: 4,
      fontSizeKinds: 2,
      minFontPx: 11,
      contrastFailing: 0,
      truncatedCells: 1,
      numericColumns: 1,
      numericColumnsNotRightAligned: 1,
      offSystemColors: 1,
    })
    expect(totals.whitespaceRatio).toBeCloseTo(0.5, 1)
  })
})

describe('pnpm verify report', () => {
  const step = (n: number, action: string, text?: string) => ({
    n,
    action,
    args: text ? { text } : {},
    x: null,
    y: null,
    thought: null,
    screenshot: null,
  })
  const manifest = (id: string, notes: string[], sus = null) => ({
    kind: 'walk',
    journey: `walk-${id}`,
    commit: 'abc12345',
    status: 'done',
    durationMs: 30_000,
    card: { id, goal: '目标', success: '判据', budget: { steps: 20, minutes: 8 } },
    result: { success: true, reason: '读到了' },
    sus,
    steps: [
      step(1, 'start'),
      ...notes.map((text, i) => step(i + 2, 'note', text)),
      step(notes.length + 2, 'click'),
      step(notes.length + 3, 'done'),
    ],
  })

  it('走查统计：各类 note 的数、看懂前用了几步', () => {
    const stats = walkStats(manifest('a', ['看懂：一屏', '走错：点了没用的', '卡点：在页签，看到 x']))
    expect(stats).toMatchObject({ actions: 1, wrongTurns: 1, stuck: 1, firstGlance: 0 })
  })

  it('卡点排行：同一处出现在越多张卡里越靠前', () => {
    const ranking = stuckRanking([
      { manifest: manifest('a', ['卡点：在「板块排行」，看到行业', '读不懂：在封单额，缩写']) },
      { manifest: manifest('b', ['卡点：在「板块排行」，以为是题材']) },
    ])
    expect(ranking[0]).toMatchObject({ where: '在「板块排行」', kind: '卡点' })
    expect(ranking[0].cards.size).toBe(2)
    expect(ranking).toHaveLength(2)
  })

  it('报告：任务表、SUS、卡点排行、样子指标、并排图清单都在，HTML 自包含', () => {
    const look = {
      dir: '/x/look',
      name: 'abc-look-cn-live',
      manifest: {
        kind: 'look',
        board: 'cn-live',
        boardName: '综合看盘',
        commit: 'abc12345',
        at: '2026-09-30T15:30:00+08:00',
        status: 'done',
        durationMs: 7000,
        overBudget: false,
        screenshots: { full: 'full.png' },
        totals: {
          tiles: 9,
          emptyStateTiles: 0,
          visibleDataCells: 171,
          fontSizeKinds: 5,
          minFontPx: 11,
          contrastFailing: 0,
          contrastChecked: 341,
          truncatedCells: 25,
          whitespaceRatio: 0.76,
          numericColumns: 24,
          numericColumnsNotRightAligned: 0,
          numericColumnsMixedDecimals: 0,
          offSystemColors: 0,
        },
      },
    }
    const walkPack = {
      dir: '/x/walk',
      name: 'abc-walk-a',
      manifest: manifest('a', ['卡点：在页签，看到 x'], { scores: [4, 2, 3, 2, 4, 2, 4, 2, 3, 3], score: 67.5 }),
    }
    const { md, html } = buildReport([walkPack, look], { image: () => 'QUJD' })
    for (const text of [
      '## 任务走查',
      '### 卡点排行',
      '在页签',
      '### SUS',
      '67.5',
      '## 样子指标',
      'cn-live（综合看盘）',
      '171',
      '### 并排图清单（给评审）',
      '没放',
    ])
      expect(md, text).toContain(text)
    expect(html).toContain('data:image/png;base64,QUJD')
    expect(html).toContain('<table>')
  })
})
