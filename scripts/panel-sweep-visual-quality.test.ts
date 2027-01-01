// SPDX-License-Identifier: AGPL-3.0-only
// 观感自动检查规则与根因归因单测（课题 E）：覆盖 5 类准入规则、高密度订单流零误报，以及组件/设计令牌双归因。
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateVisualQualitySnapshot,
  hueDistanceDeg,
  parseRgbColor,
  type VisualQualitySnapshot,
} from '../e2e/sweep/visual-quality'
import { parseArgs } from './panel-sweep.mjs'
import { CHECK_GROUPS, checkOf, toCauses } from './sweep/causes.mjs'

const healthyDenseOrderflow = (): VisualQualitySnapshot => ({
  scope: 'workspace',
  viewportWidth: 1600,
  viewportHeight: 950,
  clickableControls: 86,
  fontSizesPx: [10, 11, 12, 13, 16],
  hasStrategyStatus: true,
  hasTodayPnl: true,
  primaryChartAreaRatio: 0.68,
  primaryToSecondaryRatio: 2.8,
  panes: [
    {
      label: 'SIM1USDT.P',
      areaRatio: 0.68,
      emptyAreaRatio: 0.05,
      hasEmptyMsg: false,
      hasCanvas: true,
      textLen: 120,
      owner: { comps: ['ChartBody'], cls: 'kc-chart-plot' },
    },
    {
      label: '订单簿 SIM1USDT.P',
      areaRatio: 0.24,
      emptyAreaRatio: 0.32,
      hasEmptyMsg: false,
      hasCanvas: false,
      textLen: 420,
      owner: { comps: ['DomBody'], cls: 'kc-dom' },
    },
  ],
  occluders: [],
  clips: [],
  tokens: {
    pnlUp: parseRgbColor('rgb(34, 171, 148)'),
    bid: parseRgbColor('rgb(8, 153, 129)'),
    fillBuy: parseRgbColor('rgb(8, 153, 129)'),
  },
  hasChart: true,
  hasOrderBookOrTicket: true,
  bullishElementHues: [
    { text: '开多', h: 170.1, where: 'button.kc-side-buy', owner: { comps: ['SideButton'], cls: 'kc-side-buy' } },
  ],
})

const sourceIndex = {
  components: new Map([
    ['WorkspaceTourCard', 'src/shell/workspace/WorkspaceTourCard.tsx'],
    ['AccountsBody', 'src/panels/accounts/AccountsBody.tsx'],
    ['OrderTicketBody', 'src/panels/order-ticket/OrderTicketBody.tsx'],
    ['WorkspaceRoute', 'src/shell/WorkspaceRoute.tsx'],
    ['PaneLayout', 'src/workspace/pane/PaneLayout.tsx'],
  ]),
  library: new Map([['Button', 'packages/react/src/primitives/button.tsx']]),
  classes: new Map([['kc-tour', 'src/shell/workspace/WorkspaceTour.css']]),
  tokens: new Map([
    ['--bid', { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' }],
    ['--font-size-base', { repo: 'KatanaUI', file: 'packages/tokens/src/tokens.css' }],
  ]),
}

describe('观感检查规则（课题 E）', () => {
  it('高密度健康订单流工作区（主图 + 实盘盘口 + 统一色系 + 有 KPI）零误报', () => {
    const findings = evaluateVisualQualitySnapshot(healthyDenseOrderflow())
    expect(findings).toEqual([])
  })

  it('同屏绿 K 线（--pnl-up）与蓝盘口/开多（--bid）打架检出 visual-quality:color-clash 并归因到 @katana-ui/tokens', () => {
    const snap = healthyDenseOrderflow()
    snap.tokens.bid = parseRgbColor('rgb(41, 98, 255)') // #2962ff H=224°
    snap.tokens.fillBuy = snap.tokens.bid
    snap.bullishElementHues = [
      { text: '开多', h: 224.0, where: 'button.kc-side-buy', owner: { comps: ['SideButton'], cls: 'kc-side-buy' } },
    ]
    const findings = evaluateVisualQualitySnapshot(snap)
    expect(findings.map((f) => f.rule)).toEqual(['visual-quality:color-clash'])
    expect(findings[0].what).toContain('ΔH=54.1°')

    const causes = toCauses(
      findings.map((f) => ({ panel: 'workspace:default', name: '默认工作区', sizes: ['1600x950'], count: 1, ...f })),
      sourceIndex,
    )
    expect(causes[0]).toMatchObject({
      rule: 'visual-quality:color-clash',
      cls: '--bid',
      repo: 'KatanaUI',
      file: 'packages/tokens/src/tokens.css',
    })
  })

  it('空面板浪费、主图左上遮挡、裁切与层级不清均检出并归因到对应根因组件', () => {
    const snap: VisualQualitySnapshot = {
      ...healthyDenseOrderflow(),
      clickableControls: 118,
      fontSizesPx: [10, 11, 12, 13, 15, 16],
      hasStrategyStatus: false,
      hasTodayPnl: false,
      primaryChartAreaRatio: 0.41,
      primaryToSecondaryRatio: 1.85,
      panes: [
        ...healthyDenseOrderflow().panes,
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
          axis: 'vertical-clip-below-fold',
          overflowPx: 42,
          text: '表单底部按钮被裁切',
          where: 'form.kc-ot-form',
          owner: { comps: ['OrderTicketBody'], cls: 'kc-ot-form' },
        },
      ],
    }

    const findings = evaluateVisualQualitySnapshot(snap)
    const rules = findings.map((f) => f.rule)
    expect(rules).toContain('visual-quality:dead-space')
    expect(rules).toContain('visual-quality:hierarchy')
    expect(rules).toContain('visual-quality:clipping')
    expect(rules).toContain('visual-quality:occlusion')

    const causes = toCauses(
      findings.map((f) => ({ panel: 'workspace:default', name: '默认工作区', sizes: ['1600x950'], count: 1, ...f })),
      sourceIndex,
    )
    const byRule = Object.fromEntries(causes.map((c) => [c.rule, c]))
    expect(byRule['visual-quality:dead-space']).toMatchObject({
      component: 'AccountsBody',
      file: 'src/panels/accounts/AccountsBody.tsx',
    })
    expect(byRule['visual-quality:occlusion']).toMatchObject({
      component: 'WorkspaceTourCard',
      file: 'src/shell/workspace/WorkspaceTourCard.tsx',
    })
    expect(byRule['visual-quality:clipping']).toMatchObject({
      component: 'OrderTicketBody',
      file: 'src/panels/order-ticket/OrderTicketBody.tsx',
    })
  })

  it('色相环距离与 CLI/归类接入配置一致', () => {
    expect(hueDistanceDeg(169.9, 224.0)).toBe(54.1)
    expect(hueDistanceDeg(355.0, 5.0)).toBe(10.0)
    expect(CHECK_GROUPS).toContain('visual-quality')
    expect(checkOf('visual-quality:color-clash')).toBe('visual-quality')
    expect(checkOf('visual-quality:dead-space')).toBe('visual-quality')
    expect(parseArgs(['--checks', 'visual-quality', '--workspace'])).toMatchObject({
      checks: ['visual-quality'],
      workspace: true,
    })
  })
})
