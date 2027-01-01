// SPDX-License-Identifier: AGPL-3.0-only
// 观感自动检查规则与根因归因单测（课题 E）：
// 覆盖真实高密度订单流快照（P2）零误报、独立规则键无归因碰撞、R_chrome、CSS Color 4 百分比 alpha、
// 元素级绿蓝冲突、令牌覆盖优先级、未知令牌不误甩锅组件库，以及 CLI 选项透传。
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateVisualQualitySnapshot,
  hueDistanceDeg,
  parseRgbColor,
  type VisualQualitySnapshot,
} from '../e2e/sweep/visual-quality'
import { parseArgs } from './panel-sweep.mjs'
import { CHECK_GROUPS, blame, checkOf, toCauses } from './sweep/causes.mjs'
import { tokenDefinitions } from './sweep/source-index.mjs'
import { parseCli } from './sweep/workspace-visual-quality.mjs'

/** 真实浏览器在 1600×950 实测采集的 P2 高密度订单流（主图 + 实时订单簿，关闭确认框已消掉，统一看涨令牌）完整 DOM 快照。 */
const REAL_P2_DENSE_ORDERFLOW_SNAPSHOT: VisualQualitySnapshot = {
  scope: 'workspace',
  viewportWidth: 1600,
  viewportHeight: 950,
  clickableControls: 100,
  chromeRatio: 0.1221,
  fontSizesPx: [10, 11, 12, 13, 15, 16],
  hasStrategyStatus: false,
  hasTodayPnl: false,
  primaryChartAreaRatio: 0.6774,
  primaryToSecondaryRatio: 4,
  panes: [
    {
      label: 'SIM1USDT.P（窗格 1）',
      areaRatio: 0.733,
      emptyAreaRatio: 0.05,
      hasEmptyMsg: false,
      hasCanvas: true,
      textLen: 260,
      owner: {
        comps: [
          'DockLayout',
          'PanelFrameBody',
          'PanelFrame',
          'PaneFrame',
          'ActivePanel',
          'FloatingWindow',
          'FloatingPane',
          'PanePortal',
          'PaneLayout',
          'WorkspaceCanvas',
          'TodayScope',
          'LayoutGroup',
          'TradeDesk',
          'App',
          'WorkspaceRoute',
          'MatchInnerImpl',
          'OutletImpl',
          'MatchInnerImpl',
          'CatchBoundary',
          'MatchesInner',
          'Matches',
          'RouterContextProvider',
          'RouterProvider',
          'LogoProvider',
          'LogoSources',
          'I18nProvider',
        ],
        cls: 'kc-dockhost',
      },
    },
    {
      label: '订单簿 SIM1USDT.P（窗格 2）',
      areaRatio: 0.1833,
      emptyAreaRatio: 0.693,
      hasEmptyMsg: false,
      hasCanvas: false,
      textLen: 623,
      owner: {
        comps: [
          'DockLayout',
          'PanelFrameBody',
          'PanelFrame',
          'PaneFrame',
          'ActivePanel',
          'FloatingWindow',
          'FloatingPane',
          'PanePortal',
          'PaneLayout',
          'WorkspaceCanvas',
          'TodayScope',
          'LayoutGroup',
          'TradeDesk',
          'App',
          'WorkspaceRoute',
          'MatchInnerImpl',
          'OutletImpl',
          'MatchInnerImpl',
          'CatchBoundary',
          'MatchesInner',
          'Matches',
          'RouterContextProvider',
          'RouterProvider',
          'LogoProvider',
          'LogoSources',
          'I18nProvider',
        ],
        cls: 'kc-dockhost',
      },
    },
  ],
  occluders: [],
  clips: [],
  tokens: {
    pnlUp: {
      r: 34,
      g: 171,
      b: 148,
      a: 1,
      h: 169.9,
      s: 0.668,
      l: 0.402,
      hex: '#22ab94',
    },
    bid: {
      r: 34,
      g: 171,
      b: 148,
      a: 1,
      h: 169.9,
      s: 0.668,
      l: 0.402,
      hex: '#22ab94',
    },
    fillBuy: {
      r: 34,
      g: 171,
      b: 148,
      a: 1,
      h: 169.9,
      s: 0.668,
      l: 0.402,
      hex: '#22ab94',
    },
  },
  hasChart: true,
  hasOrderBookOrTicket: true,
  bullishElementHues: [
    {
      text: '涨跌+104.6 (+0.11%)',
      h: 169.9,
      where: 'span.kc-legend-vals > span.kc-legend-kv.is-up',
      owner: {
        comps: [
          'LegendValues',
          'ChartLegend',
          'LegendFeed',
          'ContextMenuTrigger',
          'MenuProvider',
          'PopperProvider',
          'Popper',
          'Menu',
          'ContextMenuContext',
          'ContextMenuProvider',
          'ContextMenu',
          'ChartBody',
          'DeferredBody',
          'LoadingState',
          'PanelBoundary',
          'DockLayout',
          'PanelFrameBody',
          'PanelFrame',
          'PaneFrame',
          'ActivePanel',
          'FloatingWindow',
          'FloatingPane',
          'PanePortal',
          'PaneLayout',
          'WorkspaceCanvas',
          'TodayScope',
          'LayoutGroup',
          'TradeDesk',
          'App',
          'WorkspaceRoute',
        ],
        cls: 'kc-legend-kv',
      },
    },
  ],
}

const sourceIndex = {
  components: new Map([
    ['WorkspaceTourCard', 'src/shell/workspace/WorkspaceTourCard.tsx'],
    ['AccountsBody', 'src/panels/accounts/AccountsBody.tsx'],
    ['OrderTicketBody', 'src/panels/order-ticket/OrderTicketBody.tsx'],
    ['WorkspaceCanvas', 'src/shell/workspace/WorkspaceCanvas.tsx'],
    ['PaneLayout', 'src/workspace/pane/PaneLayout.tsx'],
  ]),
  library: new Map([['Button', 'packages/react/src/primitives/button.tsx']]),
  classes: new Map([['kc-tour', 'src/shell/workspace/WorkspaceTour.css']]),
  tokens: new Map([
    ['--bid', { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' }],
    ['--fill-buy', { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' }],
    ['--font-size-base', { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' }],
  ]),
}

describe('观感检查规则（课题 E）', () => {
  it('真实采集的 P2 高密度订单流 DOM 快照默认门禁零误报（可选提示仅在 includeAdvisory=true 时输出）', () => {
    expect(REAL_P2_DENSE_ORDERFLOW_SNAPSHOT.clickableControls).toBe(100)
    expect(REAL_P2_DENSE_ORDERFLOW_SNAPSHOT.occluders).toEqual([])
    expect(evaluateVisualQualitySnapshot(REAL_P2_DENSE_ORDERFLOW_SNAPSHOT)).toEqual([])

    const withAdvisory = evaluateVisualQualitySnapshot(REAL_P2_DENSE_ORDERFLOW_SNAPSHOT, { includeAdvisory: true })
    expect(withAdvisory.map((f) => f.rule)).toContain('visual-quality:typography-advisory')
    expect(withAdvisory.map((f) => f.rule)).toContain('visual-quality:kpi-advisory')
  })

  it('单窗格快照 primaryToSecondaryRatio 为 null 时不误报 layout', () => {
    const singlePane: VisualQualitySnapshot = {
      ...REAL_P2_DENSE_ORDERFLOW_SNAPSHOT,
      panes: [REAL_P2_DENSE_ORDERFLOW_SNAPSHOT.panes[0]],
      primaryChartAreaRatio: 0.8545,
      primaryToSecondaryRatio: null,
      hasOrderBookOrTicket: false,
    }
    expect(evaluateVisualQualitySnapshot(singlePane)).toEqual([])
  })

  it('同屏绿 K 线（--pnl-up）与蓝盘口/开多（--bid 或回退 --fill-buy）打架检出并归因到实际冲突令牌', () => {
    const snap: VisualQualitySnapshot = {
      ...REAL_P2_DENSE_ORDERFLOW_SNAPSHOT,
      tokens: {
        pnlUp: parseRgbColor('rgb(34, 171, 148)'),
        bid: parseRgbColor('rgb(41, 98, 255)'),
        fillBuy: parseRgbColor('rgb(41, 98, 255)'),
      },
      bullishElementHues: [
        { text: '开多', h: 224.0, where: 'button.kc-side-buy', owner: { comps: ['SideButton'], cls: 'kc-side-buy' } },
      ],
    }
    const findings = evaluateVisualQualitySnapshot(snap)
    expect(findings.map((f) => f.rule)).toEqual(['visual-quality:color-clash'])
    expect(findings[0].what).toContain('ΔH=54.1°')
    expect(findings[0].owner?.token).toBe('--bid')

    // 缺失 --bid 但存在蓝色 --fill-buy 时归因到 --fill-buy，不硬编码 --bid
    const fillBuyOnly: VisualQualitySnapshot = {
      ...snap,
      tokens: { pnlUp: snap.tokens.pnlUp, bid: null, fillBuy: parseRgbColor('rgb(41, 98, 255)') },
    }
    const fbFindings = evaluateVisualQualitySnapshot(fillBuyOnly)
    expect(fbFindings[0].owner?.token).toBe('--fill-buy')
    expect(fbFindings[0].what).toContain('--fill-buy')
  })

  it('即使 :root 令牌已统一，若页面仍渲染硬编码蓝色看涨控件也能通过元素级色相检测兜底', () => {
    const snap: VisualQualitySnapshot = {
      ...REAL_P2_DENSE_ORDERFLOW_SNAPSHOT,
      bullishElementHues: [
        { text: '涨 +1.2%', h: 169.9, where: 'span.kc-up', owner: { comps: ['WorkspaceCanvas'], cls: 'kc-up' } },
        {
          text: '开多',
          h: 224.0,
          where: 'button.kc-hardcoded-buy',
          owner: { comps: ['OrderTicketBody'], cls: 'kc-hardcoded-buy' },
        },
      ],
    }
    const findings = evaluateVisualQualitySnapshot(snap)
    expect(findings.map((f) => f.rule)).toEqual(['visual-quality:color-clash'])
    expect(findings[0].where).toBe('button.kc-hardcoded-buy')
  })

  it('所有独立规则键在 toCauses() 中不发生归因碰撞（含 controls、chrome、layout、dead-space、clipping、occlusion）', () => {
    const snap: VisualQualitySnapshot = {
      ...REAL_P2_DENSE_ORDERFLOW_SNAPSHOT,
      clickableControls: 118,
      chromeRatio: 0.285,
      primaryChartAreaRatio: 0.41,
      primaryToSecondaryRatio: 1.85,
      panes: [
        ...REAL_P2_DENSE_ORDERFLOW_SNAPSHOT.panes,
        {
          label: '账户（窗格 2）',
          areaRatio: 0.205,
          emptyAreaRatio: 0.91,
          hasEmptyMsg: true,
          hasCanvas: false,
          textLen: 48,
          owner: { comps: ['AccountsBody'], cls: 'kc-accounts' },
        },
      ],
      occluders: [
        {
          text: '第 1 步，共 3 步',
          where: 'div.kc-tour-pop',
          overlapRatioTL: 0.2964,
          owner: { comps: ['WorkspaceTourCard'], cls: 'kc-tour' },
        },
      ],
      clips: [
        {
          pane: '下单',
          axis: 'left',
          overflowPx: 14,
          text: '表单左侧越界',
          where: 'form.kc-ot-form',
          owner: { comps: ['OrderTicketBody'], cls: 'kc-ot-form' },
        },
      ],
    }

    const findings = evaluateVisualQualitySnapshot(snap)
    const rules = findings.map((f) => f.rule)
    expect(rules).toContain('visual-quality:controls')
    expect(rules).toContain('visual-quality:chrome')
    expect(rules).toContain('visual-quality:layout')
    expect(rules).toContain('visual-quality:dead-space')
    expect(rules).toContain('visual-quality:clipping')
    expect(rules).toContain('visual-quality:occlusion')

    const causes = toCauses(
      findings.map((f) => ({ panel: 'workspace:default', name: '默认工作区', sizes: ['1600x950'], count: 1, ...f })),
      sourceIndex,
    )
    // controls 与 chrome 虽然同属 WorkspaceCanvas，但使用不同 rule 键，不会合并丢失
    expect(causes.length).toBe(6)
    const byRule = Object.fromEntries(causes.map((c) => [c.rule, c]))
    expect(byRule['visual-quality:controls']).toMatchObject({ component: 'WorkspaceCanvas', count: 1 })
    expect(byRule['visual-quality:chrome']).toMatchObject({ component: 'WorkspaceCanvas', count: 1 })
    expect(byRule['visual-quality:layout']).toMatchObject({ component: 'PaneLayout' })
    expect(byRule['visual-quality:dead-space']).toMatchObject({ component: 'AccountsBody' })
    expect(byRule['visual-quality:occlusion']).toMatchObject({ component: 'WorkspaceTourCard' })
    expect(byRule['visual-quality:clipping']).toMatchObject({ component: 'OrderTicketBody' })
  })

  it('parseRgbColor 正确处理 CSS Color 4 百分比 alpha，防止近透明色被误判为不透明', () => {
    expect(parseRgbColor('rgb(0 0 0 / 1%)')).toBeNull()
    expect(parseRgbColor('rgb(0 0 0 / 5%)')).toBeNull()
    const semi = parseRgbColor('rgb(34 171 148 / 80%)')
    expect(semi).not.toBeNull()
    expect(semi?.a).toBe(0.8)
    expect(semi?.hex).toBe('#22ab94')
  })

  it('tokenDefinitions 剥离 CSS 注释并优先归因应用内覆盖；未知令牌不误甩锅 KatanaUI', () => {
    const fakeFiles = new Map([['src/styles/app.css', '/* --commented-only: #fff; */ :root { --bid: #22ab94; }']])
    const tokens = tokenDefinitions(process.cwd(), fakeFiles)
    expect(tokens.has('--commented-only')).toBe(false)
    expect(tokens.get('--bid')).toEqual({ repo: 'KATANAview', file: 'src/styles/app.css' })

    const unknownBlame = blame(
      {
        rule: 'visual-quality:color-clash',
        owner: { comps: [], cls: '--nonexistent-token', token: '--nonexistent-token' },
      },
      sourceIndex,
    )
    expect(unknownBlame).toEqual({ component: '', cls: '--nonexistent-token', repo: '', file: '' })
  })

  it('色相环距离、归类接入与 CLI 选项解析完整一致', () => {
    expect(hueDistanceDeg(169.9, 224.0)).toBe(54.1)
    expect(hueDistanceDeg(355.0, 5.0)).toBe(10.0)
    expect(CHECK_GROUPS).toContain('visual-quality')
    expect(checkOf('visual-quality:controls')).toBe('visual-quality')
    expect(checkOf('visual-quality:chrome')).toBe('visual-quality')
    expect(checkOf('visual-quality:layout')).toBe('visual-quality')
    expect(
      parseArgs(['--checks', 'visual-quality', '--workspace', '--sizes', '1600x950,1280x800', '--no-report']),
    ).toMatchObject({
      checks: ['visual-quality'],
      workspace: true,
      sizes: '1600x950,1280x800',
      report: false,
    })
    expect(
      parseCli([
        '--out',
        '/tmp/vq',
        '--sizes',
        '1600x950,1280x800',
        '--no-report',
        '--fail-on-findings',
        '--include-advisory',
      ]),
    ).toMatchObject({
      sizes: [
        { width: 1600, height: 950 },
        { width: 1280, height: 800 },
      ],
      report: false,
      failOnFindings: true,
      includeAdvisory: true,
    })
  })
})
