// SPDX-License-Identifier: AGPL-3.0-only
import { always, eventually } from '@antithesishq/bombadil'
import { actions, extract, getFingerprint, registerCustomAction, weighted } from '@antithesishq/bombadil/browser'
import { isAction } from '@antithesishq/bombadil/actions'
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from '@antithesishq/bombadil/browser/defaults'
// 默认导航在工作台加载完前反复刷新。保留随机操作，允许连续等待首屏。
import { clicks, inputs, scroll } from '@antithesishq/bombadil/browser/defaults/actions'

const invalidReading = extract(({ document }) =>
  /\b(?:NaN|undefined|Infinity)\b|\[object Object\]/.test(document.body?.innerText ?? ''),
)
const missingReason = extract(({ document }) =>
  [...document.querySelectorAll<HTMLElement>('.kc-ot-feedback')].some(
    (box) =>
      !box.innerText.trim() ||
      /^(下单失败|提交失败|委托失败|order failed|submission failed)[：。！.!:]?$/iu.test(box.innerText.trim()),
  ),
)
// 仓位簿的数量格显示「多 3 / 2」，可卖等于持仓时省略第二个数。
const oversold = extract(({ document }) => {
  for (const cell of document.querySelectorAll<HTMLElement>('td,[role="cell"],[role="gridcell"]')) {
    const size = /(?:多|空|Long|Short)\s*([\d.]+)\s*\/\s*([\d.]+)$/i.exec(cell.innerText.replaceAll(',', '').trim())
    if (size && Number(size[2]) > Number(size[1])) return true
  }
  return false
})

export const validReadings = always(() => !invalidReading.current)
export const orderFailureExplained = always(() => !missingReason.current)
export const sellableWithinPosition = always(() => !oversold.current)

// 加权探索新入口；默认动作仍可离开面板、切品种、输入、滚动并重访。
// 只从 Bombadil 识别到的可点击目标中选，不绕过禁用态或弹窗。
// Playwright 预检和 Bombadil 是两个浏览器。先让后者也真正进入业务面板，再随机探索。
const entry = extract(({ document, window }) => {
  const symbol = new URL(window.location.href).searchParams.get('explore')
  const gate = document.querySelector('.kc-gate-actions button:last-child')
  const stage = document.querySelector<HTMLElement>('#kc-gate-title')?.dataset.kind ?? null
  const route = document.querySelector('[data-paper-route]')
  const analytics = document.querySelector('.kc-analytics')
  const panel =
    symbol === 'SIM3' ? route : symbol === 'TALOS' ? analytics : document.querySelector('.kc-ob-mid strong,.kc-ob-row')
  const ready =
    !!symbol &&
    !gate &&
    !!panel &&
    (symbol !== 'SIM3' || !!route?.querySelector('[data-stat="qty"]')) &&
    (symbol !== 'TALOS' || analytics?.getAttribute('data-view') !== 'empty')
  let selector = ''
  if (gate)
    selector = document.querySelector('.kc-gate-actions button + button')
      ? '.kc-gate-actions button:first-child'
      : '.kc-gate-actions button:last-child'
  else if (symbol === 'SIM3' && !route) selector = '[data-action="paper-route"]'
  else if (symbol === 'SIM3' && !ready)
    selector = '[data-paper-route] .kc-book-tools:has([name="route-quantity"]) + .kc-book-tools button'
  else if (symbol === 'TALOS' && !analytics) {
    const core = document.querySelector('[data-instance="cn-core"]')
    selector =
      core?.getAttribute('aria-current') === 'true'
        ? '[data-action="execution-analytics"]'
        : '[data-instance="cn-core"]'
  }
  const target = selector ? document.querySelector(selector) : null
  const rect = target?.getBoundingClientRect()
  if (!target || !rect?.width || !rect.height || target.matches(':disabled'))
    return { ready, stage, selector: '', aim: null }
  const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  const aim = target.contains(document.elementFromPoint(point.x, point.y))
    ? { point, fingerprint: getFingerprint(target) }
    : null
  return { ready, stage, selector, aim }
})
const reveal = registerCustomAction('showEntry', (doc, _window, selector: string) => {
  doc.querySelector(selector)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  return Promise.resolve()
})
const enter = actions(() => {
  const { selector, aim } = entry.current
  if (aim) return [{ Click: aim }]
  return selector ? [reveal(selector)] : []
})
export const entryReached = eventually(() => entry.current.ready).within(30, 'seconds')

const targets = extract(({ document }) => {
  const selected = document.querySelector('.kc-analytics,[data-paper-route]')
  const selector = selected
    ? 'button,summary,[role="tab"],[role="option"],[role="checkbox"]'
    : '.kc-gate-actions button,[data-instance="cn-core"],[data-action="execution-analytics"],[data-action="paper-route"],[role="tab"]'
  return [...(selected ?? document).querySelectorAll<HTMLElement>(selector)].flatMap((element) => {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect()
    return width > 0 && height > 0 ? [{ left, top, right, bottom }] : []
  })
})
const inWorkbench = clicks.filter((action) => {
  if (!isAction(action, 'Click')) return false
  const { x, y } = action.Click.point
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    targets.current.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom)
  )
})
const explore = weighted([
  [75, inWorkbench],
  [25, clicks],
  [20, inputs],
  [10, scroll],
  // 首屏跳转到工作台时可能连续数帧没有控件。没有实际点击的运行仍由 run.sh 判失败。
  [4, 'Wait'],
])

// 从屏幕读出结果，独立于应用的路由和风险计算。
// 询价后用户可清空数量、切换方向或打开弹层。继续让输入、滚动与关闭操作可用。
const interactive = extract(
  ({ document }) => !!document.querySelector('[data-paper-route],.kc-analytics,[role="dialog"]'),
)
export const workbenchActions = weighted([
  [100, enter],
  [100, explore.filter(() => entry.current.ready || interactive.current)],
  [1, 'Wait'],
])

const routeProblem = extract(({ document }) => {
  for (const panel of document.querySelectorAll<HTMLElement>('[data-paper-route]')) {
    const confirm = panel.querySelector<HTMLButtonElement>('[data-action="route-fill"]')
    if (confirm && !confirm.disabled && (panel.dataset.locked === 'true' || panel.dataset.expired === 'true'))
      return 'expired-or-locked'
    const number = (s: string | undefined) => (s?.trim() ? Number(s.replaceAll(',', '')) : NaN)
    const item = (id: string) =>
      number(panel.querySelector<HTMLElement>('[data-stat="' + id + '"] .k-stat-value')?.innerText)
    const qty = item('qty')
    if (!Number.isFinite(qty)) continue
    const left = item('left')
    const request = number(panel.querySelector<HTMLInputElement>('input[name="route-quantity"]')?.value)
    const tolerance = Math.max(Math.abs(request) * 1e-8, 1e-12)
    if (
      qty < 0 ||
      left < 0 ||
      !Number.isFinite(left) ||
      !Number.isFinite(request) ||
      Math.abs(qty + left - request) > tolerance
    )
      return 'quantity'
    if (qty === 0 && confirm && !confirm.disabled) return 'empty-fill'
    const allocations = [
      ...panel.querySelectorAll<HTMLElement>('[role="table"]:has([data-col="venue"]) [role="cell"][data-col="qty"]'),
    ].map((cell) => number(cell.innerText))
    if (
      !allocations.length ||
      allocations.some((n) => !Number.isFinite(n) || n < 0) ||
      Math.abs(allocations.reduce((sum, x) => sum + x, 0) - qty) > tolerance
    )
      return 'venue-allocation'
  }
  return null
})
export const routeQuantityConserved = always(() => routeProblem.current === null)

const inconsistentTail = extract(({ document }) => {
  for (const panel of document.querySelectorAll('.kc-analytics')) {
    const table = panel.querySelector('[role="table"]:has([data-col="loss"])')
    if (!table) continue
    const value = (node: HTMLElement | null | undefined) =>
      Number(
        node?.innerText
          .trim()
          .replaceAll(',', '')
          .replace(/\s*bp$/, ''),
      )
    const total = value(panel.querySelector('[data-stat="tail"] .k-stat-value'))
    const parts = [...table.querySelectorAll<HTMLElement>('[role="cell"][data-col="loss"]')].map(value)
    const size = Number(table.getAttribute('aria-rowcount'))
    if (size > parts.length + 1 || !parts.length || !Number.isFinite(total) || !parts.every(Number.isFinite)) continue
    // 每行及总计独立显示至百分之一 bp。
    if (Math.abs(parts.reduce((s, n) => s + n, 0) - total) > (parts.length + 1) * 0.005 + 1e-8) return true
  }
  return false
})
export const tailContributionsReconcile = always(() => !inconsistentTail.current)
