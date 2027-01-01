// SPDX-License-Identifier: AGPL-3.0-only
// 课题 E 观感自动诊断（经预注册实证消融准入的 5 类可复现、不误伤高密度订单流画布、可归因规则）：
//   1. visual-quality:color-clash — 同屏看涨/买入绿（--pnl-up）与蓝（--bid / --fill-buy）双色打架（ΔH > 40°），归因到设计令牌；
//   2. visual-quality:dead-space  — 面积占比 ≥ 12% 且正文空白 > 65% 的无效空面板，归因到根因面板组件；
//   3. visual-quality:hierarchy   — 视觉层级不清（字号档位 > 5、首屏控件 > 100、主图占比 < 45% 或主次比 < 2.0、首屏缺策略运行态/今日盈亏）；
//   4. visual-quality:clipping    — 控件越界裁切（> 2px）或非列表表单内容纵向裁切（> 8px），归因到被裁组件；
//   5. visual-quality:occlusion   — 常驻浮层/新手引导遮挡主图左上首注视区 > 5%，归因到浮层组件。
import type { Page } from '@playwright/test'
import type { Owner, OwnerWindow } from './owner'
import type { Finding } from './measure'

export type ParsedColor = {
  r: number
  g: number
  b: number
  a: number
  h: number
  s: number
  l: number
  hex: string
}

export type PaneSnapshot = {
  label: string
  areaRatio: number
  emptyAreaRatio: number
  hasEmptyMsg: boolean
  hasCanvas: boolean
  textLen: number
  owner?: Owner
}

export type ClipSnapshot = {
  pane: string
  axis: 'bottom' | 'right' | 'vertical-clip-below-fold'
  overflowPx: number
  text: string
  where: string
  owner?: Owner
}

export type OccluderSnapshot = {
  text: string
  where: string
  overlapRatioTL: number
  owner?: Owner
}

export type VisualQualitySnapshot = {
  scope: 'workspace' | 'panel'
  viewportWidth: number
  viewportHeight: number
  clickableControls: number
  fontSizesPx: number[]
  hasStrategyStatus: boolean
  hasTodayPnl: boolean
  primaryChartAreaRatio: number
  primaryToSecondaryRatio: number
  panes: PaneSnapshot[]
  occluders: OccluderSnapshot[]
  clips: ClipSnapshot[]
  tokens: {
    pnlUp: ParsedColor | null
    bid: ParsedColor | null
    fillBuy: ParsedColor | null
  }
  hasChart: boolean
  hasOrderBookOrTicket: boolean
  bullishElementHues: { text: string; h: number; where: string; owner?: Owner }[]
}

export const VQ_THRESHOLDS = {
  maxFontSizes: 5,
  maxWorkspaceControls: 100,
  minPrimaryChartRatio: 0.45,
  minPrimarySecondaryRatio: 2.0,
  deadPaneMinViewportRatio: 0.12,
  deadPaneMinEmptyRatio: 0.65,
  maxOcclusionTL: 0.05,
  minHueClashDeg: 40,
} as const

/** 解析 CSS rgb()/rgba() 为 RGB/HSL/Hex；透明色返回 null。 */
export function parseRgbColor(str: string | null | undefined): ParsedColor | null {
  if (!str || str === 'transparent' || str === 'rgba(0, 0, 0, 0)') return null
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/.exec(str)
  if (!m) return null
  const r = Number(m[1])
  const g = Number(m[2])
  const b = Number(m[3])
  const a = m[4] === undefined ? 1 : Number(m[4])
  if (a <= 0.05) return null
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  const l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  let h = 0
  if (d > 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6)
    else if (max === gn) h = 60 * ((bn - rn) / d + 2)
    else h = 60 * ((rn - gn) / d + 4)
  }
  if (h < 0) h += 360
  const hex =
    '#' +
    [r, g, b]
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  return {
    r,
    g,
    b,
    a,
    h: Math.round(h * 10) / 10,
    s: Math.round(s * 1000) / 1000,
    l: Math.round(l * 1000) / 1000,
    hex,
  }
}

/** 色相环最短角距离（度）。 */
export function hueDistanceDeg(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null) return 0
  const diff = Math.abs(a - b) % 360
  return Math.round(Math.min(diff, 360 - diff) * 10) / 10
}

const isGreenBullHue = (h: number) => h >= 100 && h <= 178
const isBlueBullHue = (h: number) => h >= 195 && h <= 255

/** 纯函数规则判定（Node 单测与浏览器实测共用同一份口径）。 */
export function evaluateVisualQualitySnapshot(snap: VisualQualitySnapshot): Finding[] {
  const findings: Finding[] = []

  // 1. 颜色语义冲突（绿/红 K 线 vs 蓝/红 盘口/开多按钮）
  const pnlUp = snap.tokens.pnlUp
  const bid = snap.tokens.bid ?? snap.tokens.fillBuy
  const hueDelta = hueDistanceDeg(pnlUp?.h, bid?.h)
  const hasGreenBull =
    (snap.hasChart && pnlUp !== null && isGreenBullHue(pnlUp.h)) ||
    snap.bullishElementHues.some((e) => isGreenBullHue(e.h))
  const hasBlueBull =
    snap.bullishElementHues.some((e) => isBlueBullHue(e.h)) ||
    (snap.hasOrderBookOrTicket && bid !== null && isBlueBullHue(bid.h))
  if (hasGreenBull && hasBlueBull && hueDelta > VQ_THRESHOLDS.minHueClashDeg) {
    const blueEl = snap.bullishElementHues.find((e) => isBlueBullHue(e.h))
    findings.push({
      rule: 'visual-quality:color-clash',
      what: `同屏看涨/买入存在绿蓝双色打架（--pnl-up ${pnlUp?.hex ?? ''} H=${pnlUp?.h ?? '?'}° vs --bid ${bid?.hex ?? ''} H=${bid?.h ?? '?'}°，ΔH=${hueDelta}°）`,
      where: blueEl?.where ?? ':root (--pnl-up vs --bid / --fill-buy)',
      text: blueEl?.text || '--pnl-up / --bid',
      owner: { comps: blueEl?.owner?.comps ?? [], cls: '--bid', token: '--bid' },
    })
  }

  // 2. 空地浪费（不误伤高密度画布与真实有数据的面板）
  for (const pane of snap.panes) {
    const isDead =
      pane.areaRatio >= VQ_THRESHOLDS.deadPaneMinViewportRatio &&
      pane.emptyAreaRatio > VQ_THRESHOLDS.deadPaneMinEmptyRatio &&
      !pane.hasCanvas &&
      (pane.hasEmptyMsg || pane.textLen < 180)
    if (isDead) {
      findings.push({
        rule: 'visual-quality:dead-space',
        what: `空面板占用整屏 ${(pane.areaRatio * 100).toFixed(1)}%，内部空白率 ${(pane.emptyAreaRatio * 100).toFixed(0)}%`,
        where: `pane[${pane.label}]`,
        text: pane.label,
        owner: pane.owner ?? { comps: [], cls: '' },
      })
    }
  }

  // 3. 视觉层级不清（仅在工作区或字号档位超标时报告）
  if (snap.fontSizesPx.length > VQ_THRESHOLDS.maxFontSizes) {
    findings.push({
      rule: 'visual-quality:hierarchy',
      what: `可见字号达 ${snap.fontSizesPx.length} 档（${snap.fontSizesPx.join('/')}px），超出 ${VQ_THRESHOLDS.maxFontSizes} 档上限`,
      where: snap.scope === 'workspace' ? 'workspace:typography' : '#pane:typography',
      text: `${snap.fontSizesPx.length} 种字号`,
      owner: { comps: [], cls: '--font-size-base', token: '--font-size-base' },
    })
  }
  if (snap.scope === 'workspace') {
    if (snap.clickableControls > VQ_THRESHOLDS.maxWorkspaceControls) {
      findings.push({
        rule: 'visual-quality:hierarchy',
        what: `首屏可见可点击控件 ${snap.clickableControls} 个，超出 ${VQ_THRESHOLDS.maxWorkspaceControls} 个密度阈值`,
        where: 'workspace:controls',
        text: `${snap.clickableControls} controls`,
        owner: { comps: ['WorkspaceCanvas'], cls: '' },
      })
    }
    if (!snap.hasStrategyStatus || !snap.hasTodayPnl) {
      const missing = [!snap.hasStrategyStatus && '策略运行态', !snap.hasTodayPnl && '今日盈亏']
        .filter(Boolean)
        .join('、')
      findings.push({
        rule: 'visual-quality:hierarchy',
        what: `首屏缺失核心交易 KPI：${missing}`,
        where: 'workspace:header',
        text: missing,
        owner: { comps: ['WorkspaceCanvas'], cls: '' },
      })
    }
    if (
      snap.panes.length >= 2 &&
      snap.hasChart &&
      (snap.primaryChartAreaRatio < VQ_THRESHOLDS.minPrimaryChartRatio ||
        snap.primaryToSecondaryRatio < VQ_THRESHOLDS.minPrimarySecondaryRatio)
    ) {
      findings.push({
        rule: 'visual-quality:hierarchy',
        what: `主次比例失衡：主画布占 ${(snap.primaryChartAreaRatio * 100).toFixed(1)}%（阈值 ≥ 45%），主/次比 ${snap.primaryToSecondaryRatio.toFixed(2)}（阈值 ≥ 2.0）`,
        where: 'workspace:layout',
        text: `主图 ${(snap.primaryChartAreaRatio * 100).toFixed(1)}%`,
        owner: { comps: ['PaneLayout'], cls: '' },
      })
    }
  }

  // 4. 裁切与溢出
  for (const clip of snap.clips) {
    findings.push({
      rule: 'visual-quality:clipping',
      what: `面板「${clip.pane}」存在${clip.axis === 'right' ? '右侧' : '底部'}裁切（超出 ${clip.overflowPx}px）`,
      where: clip.where,
      text: clip.text,
      owner: clip.owner ?? { comps: [], cls: '' },
    })
  }

  // 5. 主图左上首注视区遮挡（仅统计常驻浮层/新手引导，容差 > 5%）
  for (const occ of snap.occluders) {
    if (occ.overlapRatioTL > VQ_THRESHOLDS.maxOcclusionTL) {
      findings.push({
        rule: 'visual-quality:occlusion',
        what: `浮层遮挡主图左上首注视区 ${(occ.overlapRatioTL * 100).toFixed(1)}%`,
        where: occ.where,
        text: occ.text,
        owner: occ.owner ?? { comps: [], cls: '' },
      })
    }
  }

  return findings
}

/** 浏览器端采样函数：供 page.evaluate 在单面板（#pane）或整屏工作区（workspace）上调用。 */
export function collectVisualQualityInBrowser(scope: 'workspace' | 'panel'): VisualQualitySnapshot {
  const VW = window.innerWidth
  const VH = window.innerHeight
  const rootEl = scope === 'panel' ? (document.querySelector('#pane') ?? document.body) : document.body
  const rootBox = rootEl.getBoundingClientRect()
  const refArea = Math.max(1, scope === 'panel' ? rootBox.width * rootBox.height : VW * VH)
  const w = window as unknown as Partial<OwnerWindow>
  const getOwner = (el: Element | null): Owner => (w.sweepOwner ? w.sweepOwner(el) : { comps: [], cls: '' })

  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1) return false
    if (r.right <= 0 || r.bottom <= 0 || r.left >= VW || r.top >= VH) return false
    const s = getComputedStyle(el)
    return s.display !== 'none' && s.visibility !== 'hidden' && Number.parseFloat(s.opacity) > 0.01
  }

  const parseColor = (str: string | null | undefined): ParsedColor | null => {
    if (!str || str === 'transparent' || str === 'rgba(0, 0, 0, 0)') return null
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/.exec(str)
    if (!m) return null
    const r = +m[1],
      g = +m[2],
      b = +m[3],
      a = m[4] === undefined ? 1 : +m[4]
    if (a <= 0.05) return null
    const rn = r / 255,
      gn = g / 255,
      bn = b / 255
    const max = Math.max(rn, gn, bn),
      min = Math.min(rn, gn, bn),
      d = max - min
    const l = (max + min) / 2
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
    let h = 0
    if (d > 0) {
      if (max === rn) h = 60 * (((gn - bn) / d) % 6)
      else if (max === gn) h = 60 * ((bn - rn) / d + 2)
      else h = 60 * ((rn - gn) / d + 4)
    }
    if (h < 0) h += 360
    const hex =
      '#' +
      [r, g, b]
        .map((v) =>
          Math.max(0, Math.min(255, Math.round(v)))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    return { r, g, b, a, h: Math.round(h * 10) / 10, s: Math.round(s * 1000) / 1000, l: Math.round(l * 1000) / 1000, hex }
  }

  const pathOf = (el: Element) => {
    const tag = (e: Element) =>
      e.tagName.toLowerCase() +
      [...e.classList]
        .slice(0, 2)
        .map((c) => `.${c}`)
        .join('')
    return [el.parentElement, el]
      .filter((e): e is Element => e !== null)
      .map(tag)
      .join(' > ')
  }

  const ctrlSel =
    'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="combobox"], [role="radio"], [role="option"]'
  const clickableControls = [...rootEl.querySelectorAll(ctrlSel)].filter(shown).length

  const fsSet = new Set<number>()
  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? '').trim()
    const el = node.parentElement
    if (!text || !el || !shown(el) || el.closest('svg, script, style, .sr-only')) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1) continue
    const fs = Math.round(Number.parseFloat(getComputedStyle(el).fontSize) * 2) / 2
    if (Number.isFinite(fs) && fs > 0) fsSet.add(fs)
  }
  const fontSizesPx = [...fsSet].sort((a, b) => a - b)

  const fullText = ((rootEl as HTMLElement).innerText ?? '').replace(/\s+/g, ' ')
  const hasStrategyStatus = /(策略运行中|已启动策略|\d+\s*个策略运行|实盘策略状态|运行态[:：]|策略状态[:：])/.test(fullText)
  const hasTodayPnl = /(今日盈亏|当日盈亏|日内盈亏|今日收益|当日收益|Today.?s?\s*P&?L)/i.test(fullText)

  const paneRoot = scope === 'panel' ? rootEl : (document.querySelector('main') ?? document.body)
  let paneEls: Element[] =
    scope === 'panel'
      ? [rootEl]
      : [...paneRoot.querySelectorAll('[data-pane-id], .kc-pane')].filter(shown)
  if (scope === 'workspace' && paneEls.length === 0) {
    paneEls = [...paneRoot.querySelectorAll('[role="region"]')].filter((el) => {
      if (!shown(el)) return false
      const r = el.getBoundingClientRect()
      return r.width >= 100 && r.height >= 80 && !el.querySelector('[role="region"]')
    })
  }
  paneEls = paneEls.filter((el) => !paneEls.some((other) => other !== el && el.contains(other)))

  const panes: PaneSnapshot[] = paneEls.map((el) => {
    const r = el.getBoundingClientRect()
    const label =
      el.getAttribute('aria-label') ||
      el.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ||
      'pane'
    const text = ((el as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ')
    const canvases = [...el.querySelectorAll('canvas, svg')].filter((c) => {
      const cr = c.getBoundingClientRect()
      return cr.width > 40 && cr.height > 40
    })
    const bodyEl = el.querySelector('.kc-pane-body, [class*="pane-body"], .k-panel-body') ?? el
    const br = bodyEl.getBoundingClientRect()
    const bodyArea = Math.max(1, br.width * br.height)
    const canvasArea = canvases.reduce((sum, c) => {
      const cr = c.getBoundingClientRect()
      return sum + cr.width * cr.height
    }, 0)
    const G = 20
    let occ = 0
    if (canvases.length > 0 && canvasArea / bodyArea > 0.35) {
      occ = Math.round(G * G * Math.min(1, canvasArea / bodyArea))
    } else {
      const leafBoxes: DOMRect[] = []
      const tw = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT)
      for (let nd = tw.nextNode(); nd; nd = tw.nextNode()) {
        if (!(nd.textContent ?? '').trim()) continue
        const pe = nd.parentElement
        if (!pe || !shown(pe) || pe.closest('.sr-only')) continue
        const rg = document.createRange()
        rg.selectNodeContents(nd)
        const rr = rg.getBoundingClientRect()
        if (rr.width > 1 && rr.height > 1) leafBoxes.push(rr)
      }
      for (const ctl of bodyEl.querySelectorAll('button, input, select, canvas, svg')) {
        if (!shown(ctl)) continue
        const rr = ctl.getBoundingClientRect()
        if (rr.width > 4 && rr.height > 4) leafBoxes.push(rr)
      }
      for (let gx = 0; gx < G; gx++) {
        const cx = br.left + (gx + 0.5) * (br.width / G)
        for (let gy = 0; gy < G; gy++) {
          const cy = br.top + (gy + 0.5) * (br.height / G)
          if (leafBoxes.some((b) => cx >= b.left - 4 && cx <= b.right + 4 && cy >= b.top - 4 && cy <= b.bottom + 4))
            occ++
        }
      }
    }
    const emptyAreaRatio = Math.round((1 - occ / (G * G)) * 1000) / 1000
    const hasEmptyMsg =
      /(没有持仓|没有挂单|没有成交|暂无|还没有|无数据|空仓|未连接|没有能下单的账户|还没有连接交易账户|No trading account|No positions|No open orders|还没有策略|暂无策略|没有记录|暂无记录)/i.test(
        text,
      )
    return {
      label: label.slice(0, 60),
      areaRatio: Math.round(((r.width * r.height) / refArea) * 10000) / 10000,
      emptyAreaRatio,
      hasEmptyMsg,
      hasCanvas: canvases.length > 0,
      textLen: text.length,
      owner: getOwner(bodyEl.firstElementChild ?? el),
    }
  })

  const chartEl = rootEl.querySelector('.kc-chart-plot') ?? paneEls.find((el) => el.querySelector('canvas'))
  const chartRect = chartEl ? chartEl.getBoundingClientRect() : null
  const primaryChartAreaRatio = chartRect
    ? Math.round(((chartRect.width * chartRect.height) / refArea) * 10000) / 10000
    : 0
  const sortedAreas = panes.map((p) => p.areaRatio).sort((a, b) => b - a)
  const primaryToSecondaryRatio =
    sortedAreas.length >= 2 && sortedAreas[1] > 0
      ? Math.round((sortedAreas[0] / sortedAreas[1]) * 100) / 100
      : sortedAreas.length === 1
        ? 99
        : 0

  const occluders: OccluderSnapshot[] = []
  if (chartRect && chartRect.width > 100 && chartRect.height > 100) {
    const tl = {
      left: chartRect.left,
      top: chartRect.top,
      right: chartRect.left + chartRect.width / 2,
      bottom: chartRect.top + chartRect.height / 2,
    }
    const tlArea = (tl.right - tl.left) * (tl.bottom - tl.top)
    for (const ov of document.querySelectorAll('.kc-tour-pop, [role="dialog"], [role="alertdialog"]')) {
      if (!shown(ov)) continue
      const or = ov.getBoundingClientRect()
      const iw = Math.max(0, Math.min(tl.right, or.right) - Math.max(tl.left, or.left))
      const ih = Math.max(0, Math.min(tl.bottom, or.bottom) - Math.max(tl.top, or.top))
      if (iw * ih > 100) {
        occluders.push({
          text: ((ov as HTMLElement).innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 80),
          where: pathOf(ov),
          overlapRatioTL: Math.round(((iw * ih) / tlArea) * 10000) / 10000,
          owner: getOwner(ov),
        })
      }
    }
  }

  const clips: ClipSnapshot[] = []
  const seenClip = new Set<string>()
  for (const paneEl of paneEls) {
    const pr = paneEl.getBoundingClientRect()
    const paneLabel =
      paneEl.getAttribute('aria-label') ||
      paneEl.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ||
      'pane'
    for (const ctl of paneEl.querySelectorAll('button, input, select, textarea, [role="button"], [role="tab"]')) {
      if (!shown(ctl)) continue
      const r = ctl.getBoundingClientRect()
      let clipBottom = pr.bottom
      let clipRight = pr.right
      for (let a = ctl.parentElement; a && a !== paneEl.parentElement; a = a.parentElement) {
        const s = getComputedStyle(a)
        if (/(hidden|clip|auto|scroll)/.test(s.overflowY)) clipBottom = Math.min(clipBottom, a.getBoundingClientRect().bottom)
        if (/(hidden|clip|auto|scroll)/.test(s.overflowX)) clipRight = Math.min(clipRight, a.getBoundingClientRect().right)
      }
      const overB = Math.round(r.bottom - clipBottom)
      const overR = Math.round(r.right - clipRight)
      if (overB > 2 || overR > 2) {
        const key = `${paneLabel}|${ctl.tagName}|${Math.round(r.left)},${Math.round(r.top)}`
        if (!seenClip.has(key)) {
          seenClip.add(key)
          clips.push({
            pane: paneLabel.slice(0, 40),
            axis: overB > 2 ? 'bottom' : 'right',
            overflowPx: Math.max(overB, overR),
            text: (ctl.getAttribute('aria-label') || ctl.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40),
            where: pathOf(ctl),
            owner: getOwner(ctl),
          })
        }
      }
    }
    for (const box of paneEl.querySelectorAll('form, [class*="ticket"], [class*="panel-body"]')) {
      if (!shown(box)) continue
      const s = getComputedStyle(box)
      const hiddenBelow = box.scrollHeight - box.clientHeight
      if (
        /(auto|scroll|hidden|clip)/.test(s.overflowY) &&
        hiddenBelow > 8 &&
        box.querySelector('button, input') &&
        !/(自选|新闻|Watchlist|News|成交|Trades|订单簿|Order book)/i.test(paneLabel)
      ) {
        const key = `scroll|${paneLabel}|${Math.round(box.clientHeight)}`
        if (!seenClip.has(key)) {
          seenClip.add(key)
          clips.push({
            pane: paneLabel.slice(0, 40),
            axis: 'vertical-clip-below-fold',
            overflowPx: Math.round(hiddenBelow),
            text: `表单/面板底部内容超出 ${Math.round(hiddenBelow)}px`,
            where: pathOf(box),
            owner: getOwner(box),
          })
        }
      }
    }
  }

  const resolveToken = (name: string): ParsedColor | null => {
    const probe = document.createElement('div')
    probe.style.color = `var(${name})`
    probe.style.display = 'none'
    document.body.appendChild(probe)
    const c = parseColor(getComputedStyle(probe).color)
    probe.remove()
    return c
  }
  const tokens = {
    pnlUp: resolveToken('--pnl-up'),
    bid: resolveToken('--bid'),
    fillBuy: resolveToken('--fill-buy'),
  }
  const bullishElementHues: { text: string; h: number; where: string; owner?: Owner }[] = []
  for (const el of rootEl.querySelectorAll('button, [role="button"], [class*="buy"], [class*="bid"], [class*="long"], [class*="up"], [data-side="buy"]')) {
    if (!shown(el)) continue
    const txt = (el.getAttribute('aria-label') || el.textContent || '').trim()
    const cls = String(el.className || '')
    if (/(开多|买入|做多|Buy|Bid|Long|涨)/i.test(txt) || /(buy|bid|long|is-up)/i.test(cls)) {
      const s = getComputedStyle(el)
      const bg = parseColor(s.backgroundColor)
      const fg = parseColor(s.color)
      const bd = parseColor(s.borderTopColor)
      const chosen = bg && bg.s > 0.25 ? bg : fg && fg.s > 0.25 ? fg : bd && bd.s > 0.25 ? bd : null
      if (chosen) bullishElementHues.push({ text: txt.slice(0, 30), h: chosen.h, where: pathOf(el), owner: getOwner(el) })
    }
  }

  const hasChart = !!rootEl.querySelector('.kc-chart-plot')
  const hasOrderBookOrTicket = panes.some(
    (p) => /(订单簿|盘口|DOM|下单|Order book|Order ticket)/i.test(p.label) || /(买入|开多|买盘|Bid|Buy)/i.test(fullText),
  )

  return {
    scope,
    viewportWidth: VW,
    viewportHeight: VH,
    clickableControls,
    fontSizesPx,
    hasStrategyStatus,
    hasTodayPnl,
    primaryChartAreaRatio,
    primaryToSecondaryRatio,
    panes,
    occluders,
    clips,
    tokens,
    hasChart,
    hasOrderBookOrTicket,
    bullishElementHues: bullishElementHues.slice(0, 20),
  }
}

/** 在 Playwright 页面上执行观感检查并返回可直接接入 panel-sweep 的 Finding 列表。 */
export async function runVisualQualityCheck(
  page: Page,
  scope: 'workspace' | 'panel' = 'panel',
): Promise<{ findings: Finding[]; snapshot: VisualQualitySnapshot }> {
  const snapshot = await page.evaluate(collectVisualQualityInBrowser, scope)
  return { findings: evaluateVisualQualitySnapshot(snapshot), snapshot }
}
