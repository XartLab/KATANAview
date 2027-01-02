// SPDX-License-Identifier: AGPL-3.0-only
import { panelName } from '../panels/registry'
import { scheduleAnimationFrame } from '../time/ui-clock'
import { workspaceName as displayName } from '../panels/kit/workspace-name'
import type { ConsoleController } from '../workspace/store'

// 2G-phone keypad interface for AI ("view -> press -> diff"):
// Reads live rendered DOM + active workspace metadata without duplicating UI state or adding user buttons.
// Every press targets a live WeakRef<HTMLElement> captured in screen.view, enforces a non-bypassable
// human-only safety guardrail (ADR 0018), dispatches real browser events, waits for UI settle,
// and returns only what changed along with a fresh snapshot revision.

export type ScreenViewOptions = {
  /** 'all' (default), 'overlay' (only active dialog/menu/popover), 'focused' (focused pane), or zone substring */
  scope?: string
  /** Optional case-insensitive filter on key labels / zones */
  query?: string
  /** Maximum keys returned (default 120, max 300) */
  limit?: number
}

export type ScreenPressAction = 'click' | 'hover' | 'focus' | 'fill' | 'select' | 'keyboard'

export type ScreenPressOptions = {
  /** Snapshot revision returned by screen.view or previous screen.press; defaults to latest */
  rev?: number
  /** Interaction mode (default 'click') */
  action?: ScreenPressAction
  /** Text value for 'fill' or option value/label for 'select' */
  value?: string
  /** Keyboard key name for 'keyboard' (e.g. 'Escape', 'Enter', 'ArrowDown', 'Tab') */
  keyName?: string
  /** Optional scope filter applied to the post-press screen view */
  scope?: string
  /** Maximum keys returned in post-press view (default 120) */
  limit?: number
}

export type ScreenOverlayInfo = {
  role: string
  label: string
}

export type ScreenPaneInfo = {
  paneId: string
  focused: boolean
  activePanel: string | null
  tabs: string[]
}

export type ScreenWhere = {
  workspaceId: string
  workspaceName: string
  market: string
  focusedPaneId: string
  focusedPanel: { id: string; kind: string; title: string } | null
  panes: ScreenPaneInfo[]
  overlays: ScreenOverlayInfo[]
}

export type ScreenSubject = {
  symbol: string | null
  timeframe: string | null
  strategy: string | null
  account: string | null
  activeTabs: string[]
}

export type ScreenNumberItem = {
  kind: 'alert' | 'error' | 'status' | 'metric' | 'empty'
  zone: string
  text: string
}

export type ScreenKey = {
  n: number
  kind: string
  label: string
  zone: string
  disabled?: boolean
  pressed?: boolean
  selected?: boolean
  expanded?: boolean
  checked?: boolean
  value?: string
  guarded?: string
}

export type ScreenViewResult = {
  rev: number
  visible: boolean
  where: ScreenWhere | null
  subject: ScreenSubject | null
  numbers: ScreenNumberItem[]
  keys: ScreenKey[]
  totalKeys: number
  truncated: boolean
  message?: string
}

export type ScreenDiff = {
  anyChange: boolean
  whereChanged: Record<string, { before: unknown; after: unknown }>
  subjectChanged: Record<string, { before: unknown; after: unknown }>
  overlaysAdded: string[]
  overlaysRemoved: string[]
  numbersAdded: ScreenNumberItem[]
  numbersRemoved: ScreenNumberItem[]
  keysAdded: ScreenKey[]
  keysRemoved: Array<{ kind: string; label: string; zone: string }>
  keysStateChanged: Array<{
    n: number
    label: string
    zone: string
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
}

export type ScreenPressResult =
  | {
      ok: true
      pressed: { n: number; action: ScreenPressAction; kind: string; label: string; zone: string }
      rev: number
      changed: ScreenDiff
      where: ScreenWhere | null
      subject: ScreenSubject | null
      numbers: ScreenNumberItem[]
      keys: ScreenKey[]
      totalKeys: number
      truncated: boolean
    }
  | {
      ok: false
      code: 'no-dom' | 'outside-scope' | 'no-snapshot' | 'stale' | 'not-found' | 'disabled' | 'guarded' | 'invalid'
      message: string
      guarded?: string
      rev?: number
    }

type KeyBinding = {
  ref: WeakRef<HTMLElement>
  meta: ScreenKey
}

type RevisionStore = {
  rev: number
  bindings: Map<number, KeyBinding>
  snapshot: ScreenViewResult
}

type ControllerScreenRegistry = {
  nextRev: number
  revisions: Map<number, RevisionStore>
  latestRev: number
}

const MAX_REVISIONS = 4
const DEFAULT_KEY_LIMIT = 120
const MAX_KEY_LIMIT = 300
const MAX_NUMBERS = 50
const MAX_LABEL_LEN = 88
const MAX_TEXT_LEN = 140

const registries = new WeakMap<ConsoleController, ControllerScreenRegistry>()

function registryFor(controller: ConsoleController): ControllerScreenRegistry {
  let reg = registries.get(controller)
  if (!reg) {
    reg = { nextRev: 1, revisions: new Map(), latestRev: 0 }
    registries.set(controller, reg)
  }
  return reg
}

function cleanText(raw: string | null | undefined, maxLen = MAX_LABEL_LEN): string {
  if (!raw) return ''
  const s = raw.replace(/\s+/g, ' ').trim()
  if (s.length <= maxLen) return s
  return `${s.slice(0, maxLen - 1)}…`
}

function hasLiveDom(): boolean {
  return typeof document !== 'undefined' && Boolean(document.body)
}

function isHeadlessTestLayout(): boolean {
  if (typeof document === 'undefined') return true
  const root = document.documentElement
  return root.clientWidth === 0 && root.clientHeight === 0
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  if (el instanceof HTMLInputElement && el.type === 'hidden') return false
  if (el.hidden) return false
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
  }
  if (!isHeadlessTestLayout()) {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 && rect.height <= 0) return false
  }
  return true
}

function accessibleLabel(el: HTMLElement): string {
  const ariaLabel = el.getAttribute('aria-label')
  if (ariaLabel && ariaLabel.trim()) return cleanText(ariaLabel)

  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .filter(Boolean)
    if (parts.length > 0) return cleanText(parts.join(' '))
  }

  if (el.id) {
    try {
      const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(el.id) : el.id
      const labelEl = document.querySelector(`label[for="${escaped}"]`)
      if (labelEl?.textContent?.trim()) return cleanText(labelEl.textContent)
    } catch {
      // ignore selector escape edge cases
    }
  }

  const wrappingLabel = el.closest('label')
  if (wrappingLabel && wrappingLabel !== el) {
    const cloneText = Array.from(wrappingLabel.childNodes)
      .filter((node) => node !== el && !(node instanceof HTMLElement && node.contains(el)))
      .map((node) => node.textContent ?? '')
      .join(' ')
    if (cloneText.trim()) return cleanText(cloneText)
  }

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.placeholder) return cleanText(el.placeholder)
    if (el.name) return cleanText(el.name)
  }

  const title = el.getAttribute('title')
  const inner = cleanText(el.innerText || el.textContent)
  if (inner) return inner
  if (title && title.trim()) return cleanText(title)

  const testId = el.getAttribute('data-testid')
  if (testId) return cleanText(testId)

  const role = el.getAttribute('role') || el.tagName.toLowerCase()
  return role
}

function controlKind(el: HTMLElement): string {
  if (el.classList.contains('cm-content')) return 'code-editor'
  const role = el.getAttribute('role')
  if (role) return role
  const tag = el.tagName.toLowerCase()
  if (tag === 'input') {
    const input = el as HTMLInputElement
    return `input:${input.type || 'text'}`
  }
  if (tag === 'a') return 'link'
  return tag
}

function overlayTitle(overlay: HTMLElement): string {
  const aria = overlay.getAttribute('aria-label')
  if (aria?.trim()) return cleanText(aria, 60)
  const labelledBy = overlay.getAttribute('aria-labelledby')
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
    if (text.trim()) return cleanText(text, 60)
  }
  const heading = overlay.querySelector('h1, h2, h3, [class*="title"], [class*="head"]')
  if (heading?.textContent?.trim()) return cleanText(heading.textContent, 60)
  return overlay.getAttribute('role') || 'overlay'
}

function detectZone(el: HTMLElement): string {
  const overlay = el.closest<HTMLElement>(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
  )
  if (overlay) {
    const role = overlay.getAttribute('role')
    const innerRole =
      role ||
      overlay.querySelector<HTMLElement>('[role="menu"], [role="listbox"], [role="dialog"]')?.getAttribute('role') ||
      'popover'
    const title = overlayTitle(overlay)
    return `${innerRole}:${title}`
  }

  const panel = el.closest<HTMLElement>('.kc-panel, [role="region"][aria-label]')
  if (panel) {
    const aria = panel.getAttribute('aria-label')
    if (aria?.trim()) return `panel:${cleanText(aria, 48)}`
    const activeTab = panel.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (activeTab?.textContent?.trim()) return `panel:${cleanText(activeTab.textContent, 48)}`
    const header = panel.querySelector<HTMLElement>('.kc-panel-header, h2, h3')
    if (header?.textContent?.trim()) return `panel:${cleanText(header.textContent, 48)}`
    return 'panel'
  }

  if (el.closest('header, .kc-topbar, [role="banner"]')) return 'topbar'
  if (el.closest('nav, [role="navigation"]')) return 'nav'
  if (el.closest('footer, [role="contentinfo"], .kc-statusbar')) return 'statusbar'
  return 'workspace'
}

// Human-only safety guardrails (ADR 0018): AI cannot bypass human confirmation by clicking DOM buttons.
const ORDER_ACTION_RE =
  /^(买入|卖出|做多|做空|开多|开空|平多|平空|市价买入?|市价卖出?|限价买入?|限价卖出?|提交委托|确认下单|提交订单|下单|撤单|撤销委托|全部撤单|平仓|全部平仓|市价平仓|清仓|反手|确认撤单|确认平仓|确认改单|确认止盈止损|buy|sell|long|short|place order|submit order|cancel order|cancel all|close position|close all|flatten|reverse)(\s|$|[（(·:：])/i
const PENDING_APPROVAL_RE =
  /^(接受|全部接受|拒绝|全部拒绝|同意|批准|查看并处理|accept|accept all|reject|approve|confirm)(\s|$|[（(·:：])/i
const TRIAL_APPROVAL_RE = /^(接受|还原|接受试穿|还原试穿|标为已核对|accept|revert|mark verified)(\s|$|[（(·:：])/i
const TRADE_LOCK_RE = /(交易锁|交易已锁定|解锁交易|锁定交易|trade lock)/i
const ESTOP_RE = /(急停|紧急停止|全部停止|e-?stop|emergency stop)/i
const MCP_TOKEN_RE = /(发令牌|作废|确认作废|重新发放|issue token|revoke)/i
const SECRET_OR_LIVE_RE =
  /(api\s*key|api\s*secret|passphrase|secret\s*key|私钥|密钥|口令|实盘.*(连接|绑定|保存|开启)|绑定实盘|导入备份|重置台账|清空台账|reset ledger|import backup)/i

export function guardReason(el: HTMLElement, label: string, zone: string): string | null {
  const role = el.getAttribute('role') ?? ''
  const isTabOnly = role === 'tab'

  // 1. Password / secret inputs or credential forms
  if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'password') {
    return 'human-only:secrets-or-live-account'
  }
  if (SECRET_OR_LIVE_RE.test(label) || el.closest('.kc-bit-api, [data-secret="true"]')) {
    return 'human-only:secrets-or-live-account'
  }

  // 2. Global trade lock & Estop
  if (el.closest('.kc-trade-lock') || TRADE_LOCK_RE.test(label)) {
    return 'human-only:trade-lock'
  }
  if (el.closest('[class*="estop"], [data-estop]') || ESTOP_RE.test(label)) {
    return 'human-only:estop'
  }

  // 3. Pending queue & trial bar approvals
  if (
    el.closest('.kc-pending-list, .kc-pending-queue') ||
    (/(待确认|pending)/i.test(zone) && !isTabOnly && PENDING_APPROVAL_RE.test(label))
  ) {
    if (!isTabOnly && (PENDING_APPROVAL_RE.test(label) || el.tagName === 'BUTTON')) {
      return 'human-only:pending-approval'
    }
  }
  if (el.closest('.kc-trial-bar') && !isTabOnly) {
    return 'human-only:trial-approval'
  }
  if (!isTabOnly && TRIAL_APPROVAL_RE.test(label) && /(试穿|trial|核对)/i.test(`${zone} ${label}`)) {
    return 'human-only:trial-approval'
  }

  // 4. Agent permissions & MCP tokens
  if (
    el.closest('.kc-agent-rows, .kc-agent-body') ||
    (/(已连上的 Agent|Agent 权限|connected agents)/i.test(zone) && !isTabOnly)
  ) {
    return 'human-only:agent-permissions'
  }
  if (/(MCP 令牌|mcp token)/i.test(zone) || (!isTabOnly && MCP_TOKEN_RE.test(label))) {
    return 'human-only:mcp-tokens'
  }

  // 5. Direct order submission, cancel, close, protect, reverse
  if (!isTabOnly) {
    if (el.closest('.kc-ot-gos, .kc-ot-submit-main, .kc-ot-edit-gos, .kc-ot-action')) {
      return 'human-only:order-execution'
    }
    const isActionEl =
      el.tagName === 'BUTTON' ||
      role === 'button' ||
      role === 'menuitem' ||
      (el instanceof HTMLInputElement && (el.type === 'submit' || el.type === 'button'))
    if (isActionEl && ORDER_ACTION_RE.test(label)) {
      // Allow harmless navigation/menu labels like "新建" or "回测" (never matched by ORDER_ACTION_RE)
      return 'human-only:order-execution'
    }
  }

  return null
}

function guardMessage(reason: string): string {
  if (reason === 'human-only:order-execution') {
    return 'Blocked by safety guardrail (human-only:order-execution): AI cannot directly click order/cancel/close controls; use execution.submit / execution.requestCancel / execution.requestClose so a human confirms.'
  }
  return `Blocked by safety guardrail (${reason}): this control is restricted to human interaction.`
}

function readControlValue(el: HTMLElement, guarded: string | null): string | undefined {
  if (guarded === 'human-only:secrets-or-live-account') return '[redacted]'
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password') return '[redacted]'
    if (el.type === 'checkbox' || el.type === 'radio') return undefined
    return cleanText(el.value, 60)
  }
  if (el instanceof HTMLTextAreaElement) {
    return cleanText(el.value, 80)
  }
  if (el instanceof HTMLSelectElement) {
    const selected = el.options[el.selectedIndex]
    return cleanText(selected ? selected.text || selected.value : el.value, 60)
  }
  if (el.classList.contains('cm-content')) {
    return cleanText(el.textContent, 80)
  }
  return undefined
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="combobox"]',
  '[role="slider"]',
  '[role="treeitem"]',
  '[contenteditable="true"]',
  'summary',
].join(', ')

function collectOverlays(): HTMLElement[] {
  if (!hasLiveDom()) return []
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
    ),
  ).filter((el) => isElementVisible(el))

  // Remove outer wrapper when inner role="menu"/"dialog"/"listbox" is already captured
  return candidates.filter((el) => {
    if (el.hasAttribute('data-radix-popper-content-wrapper')) {
      return !candidates.some((other) => other !== el && el.contains(other))
    }
    return true
  })
}

function collectInteractiveElements(overlays: HTMLElement[]): HTMLElement[] {
  if (!hasLiveDom()) return []
  const raw = Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)).filter((el) =>
    isElementVisible(el),
  )

  // Drop elements nested inside an already-captured interactive parent (e.g. icon button inside role="button" wrapper)
  // except keep inputs/selects/buttons inside non-button containers like treeitem/option/dialog
  const seen = new Set<HTMLElement>()
  const deduped: HTMLElement[] = []
  for (const el of raw) {
    if (seen.has(el)) continue
    const parentBtn = el.parentElement?.closest<HTMLElement>('button, a[href], [role="button"], [role="menuitem"]')
    if (parentBtn && parentBtn !== el && isElementVisible(parentBtn) && el.tagName !== 'INPUT') {
      continue
    }
    seen.add(el)
    deduped.push(el)
  }

  // Order topmost overlay controls first so 2G keypad numbers 1..k target the active popup/menu/dialog immediately
  if (overlays.length === 0) return deduped
  const topOverlay = overlays[overlays.length - 1]
  const inTop: HTMLElement[] = []
  const inOtherOverlay: HTMLElement[] = []
  const rest: HTMLElement[] = []
  for (const el of deduped) {
    if (topOverlay.contains(el)) inTop.push(el)
    else if (overlays.some((ov) => ov.contains(el))) inOtherOverlay.push(el)
    else rest.push(el)
  }
  return [...inTop, ...inOtherOverlay, ...rest]
}

function collectNumbers(): ScreenNumberItem[] {
  if (!hasLiveDom()) return []
  const items: ScreenNumberItem[] = []
  const seen = new Set<string>()
  const push = (kind: ScreenNumberItem['kind'], el: HTMLElement, textRaw?: string) => {
    if (items.length >= MAX_NUMBERS) return
    const text = cleanText(textRaw ?? (el.innerText || el.textContent), MAX_TEXT_LEN)
    if (!text) return
    const zone = detectZone(el)
    const sig = `${zone}|${text}`
    if (seen.has(sig)) return
    seen.add(sig)
    items.push({ kind, zone, text })
  }

  // 1. High-signal alerts, errors, and live statuses
  for (const el of document.querySelectorAll<HTMLElement>(
    '[role="alert"], .is-error, .is-bad, .kc-alert-message, .kc-ot-feedback, .kc-okx-note',
  )) {
    if (!isElementVisible(el)) continue
    const isErr =
      el.classList.contains('is-error') || el.classList.contains('is-bad') || el.getAttribute('role') === 'alert'
    push(isErr ? 'error' : 'alert', el)
  }

  for (const el of document.querySelectorAll<HTMLElement>('[role="status"], .is-warn')) {
    if (!isElementVisible(el)) continue
    // Never leak sensitive token plaintext via numbers
    if (el.querySelector('[data-testid="mcp-token"]')) {
      push('status', el, '[mcp token status redacted]')
      continue
    }
    push('status', el)
  }

  // 2. Numeric KPIs, metrics, stats, readouts, and empty states
  for (const el of document.querySelectorAll<HTMLElement>(
    '.is-num, [data-metric], [class*="stat"], [class*="metric"], [class*="kpi"], [class*="summary"], .kc-ot-reads, .kc-chart-legend, .kc-empty, [data-empty]',
  )) {
    if (items.length >= MAX_NUMBERS) break
    if (!isElementVisible(el)) continue
    if (el.closest('[data-testid="mcp-token"]')) continue
    // Avoid huge container dumps; focus on concise metric/leaf blocks
    const text = cleanText(el.innerText || el.textContent, MAX_TEXT_LEN)
    if (!text || text.length < 2) continue
    if (el.classList.contains('kc-empty') || el.hasAttribute('data-empty')) {
      push('empty', el, text)
    } else if (/\d|%|\$|¥|€|USDT|BTC|ETH|PnL|回撤|胜率|笔|手/i.test(text)) {
      push('metric', el, text)
    }
  }

  // 3. Compact table summary lines (up to 6 visible rows across visible tables)
  let tableRows = 0
  for (const tr of document.querySelectorAll<HTMLElement>('table tbody tr')) {
    if (items.length >= MAX_NUMBERS || tableRows >= 6) break
    if (!isElementVisible(tr)) continue
    const cells = Array.from(tr.querySelectorAll<HTMLElement>('td, th'))
      .map((c) => cleanText(c.innerText || c.textContent, 24))
      .filter(Boolean)
    if (cells.length >= 2) {
      push('metric', tr, cells.slice(0, 6).join(' | '))
      tableRows += 1
    }
  }

  return items
}

function extractWhereAndSubject(
  controller: ConsoleController,
  overlays: HTMLElement[],
): { where: ScreenWhere; subject: ScreenSubject } {
  const ws = controller.activeWorkspace()
  const focusedPane = ws.layout.panes.find((p) => p.id === ws.layout.focusedPaneId) ?? ws.layout.panes[0]
  const activeWidget = focusedPane ? (focusedPane.widgets[focusedPane.activeWidgetIndex] ?? null) : null

  const panes: ScreenPaneInfo[] = ws.layout.panes.map((pane) => {
    const active = pane.widgets[pane.activeWidgetIndex]
    return {
      paneId: pane.id,
      focused: pane.id === ws.layout.focusedPaneId,
      activePanel: active ? panelName(active.kind) : null,
      tabs: pane.widgets.map((w) => panelName(w.kind)),
    }
  })

  const where: ScreenWhere = {
    workspaceId: ws.id,
    workspaceName: displayName(ws),
    market: ws.market,
    focusedPaneId: ws.layout.focusedPaneId,
    focusedPanel: activeWidget
      ? { id: activeWidget.id, kind: activeWidget.kind, title: panelName(activeWidget.kind) }
      : null,
    panes,
    overlays: overlays.map((ov) => ({
      role: ov.getAttribute('role') || 'popover',
      label: overlayTitle(ov),
    })),
  }

  const settings = activeWidget?.config.settings ?? {}
  const symbol = (typeof settings.symbol === 'string' && settings.symbol) || null
  const timeframe =
    (typeof settings.timeframe === 'string' && settings.timeframe) ||
    (typeof settings.interval === 'string' && settings.interval) ||
    null
  const strategy =
    (typeof settings.strategyName === 'string' && settings.strategyName) ||
    (typeof settings.scriptName === 'string' && settings.scriptName) ||
    null
  const account =
    (typeof settings.account === 'string' && settings.account) ||
    (typeof settings.accountId === 'string' && settings.accountId) ||
    null

  const activeTabs = hasLiveDom()
    ? Array.from(document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]'))
        .filter((el) => isElementVisible(el))
        .map((el) => accessibleLabel(el))
        .filter(Boolean)
        .slice(0, 12)
    : []

  const subject: ScreenSubject = {
    symbol,
    timeframe,
    strategy,
    account,
    activeTabs,
  }

  return { where, subject }
}

function buildSnapshot(
  controller: ConsoleController,
  visible: (workspaceId: string) => boolean,
  options: ScreenViewOptions = {},
): ScreenViewResult {
  const reg = registryFor(controller)
  const ws = controller.activeWorkspace()
  const rev = reg.nextRev++

  if (!visible(ws.id)) {
    const empty: ScreenViewResult = {
      rev,
      visible: false,
      where: null,
      subject: null,
      numbers: [],
      keys: [],
      totalKeys: 0,
      truncated: false,
      message: 'Active workspace is outside this agent scope.',
    }
    storeRevision(reg, rev, new Map(), empty)
    return empty
  }

  const overlays = collectOverlays()
  const { where, subject } = extractWhereAndSubject(controller, overlays)
  const numbers = collectNumbers()
  const rawEls = collectInteractiveElements(overlays)

  const scope = (options.scope ?? 'all').trim().toLowerCase()
  const query = (options.query ?? '').trim().toLowerCase()
  const limit = Math.max(1, Math.min(MAX_KEY_LIMIT, options.limit ?? DEFAULT_KEY_LIMIT))

  const bindings = new Map<number, KeyBinding>()
  const keys: ScreenKey[] = []
  let totalMatching = 0

  for (const el of rawEls) {
    const zone = detectZone(el)
    if (scope === 'overlay' && overlays.length > 0 && !overlays.some((ov) => ov.contains(el))) continue
    if (scope === 'focused' && where.focusedPanel) {
      const focusedTitle = where.focusedPanel.title.toLowerCase()
      if (!zone.toLowerCase().includes(focusedTitle) && !overlays.some((ov) => ov.contains(el))) continue
    } else if (scope !== 'all' && scope !== 'overlay' && scope !== 'focused') {
      if (!zone.toLowerCase().includes(scope)) continue
    }

    const label = accessibleLabel(el)
    if (query && !label.toLowerCase().includes(query) && !zone.toLowerCase().includes(query)) continue

    totalMatching += 1
    if (keys.length >= limit) continue

    const n = keys.length + 1
    const kind = controlKind(el)
    const guarded = guardReason(el, label, zone)
    const disabled =
      (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || undefined
    const pressedAttr = el.getAttribute('aria-pressed')
    const pressed = pressedAttr === 'true' ? true : pressedAttr === 'false' ? false : undefined
    const selectedAttr = el.getAttribute('aria-selected')
    const selected = selectedAttr === 'true' ? true : selectedAttr === 'false' ? false : undefined
    const expandedAttr = el.getAttribute('aria-expanded')
    const expanded = expandedAttr === 'true' ? true : expandedAttr === 'false' ? false : undefined
    const checked =
      el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
        ? el.checked
        : el.getAttribute('aria-checked') === 'true'
          ? true
          : el.getAttribute('aria-checked') === 'false'
            ? false
            : undefined
    const value = readControlValue(el, guarded)

    const meta: ScreenKey = {
      n,
      kind,
      label,
      zone,
      ...(disabled ? { disabled: true } : {}),
      ...(pressed !== undefined ? { pressed } : {}),
      ...(selected !== undefined ? { selected } : {}),
      ...(expanded !== undefined ? { expanded } : {}),
      ...(checked !== undefined ? { checked } : {}),
      ...(value !== undefined && value !== '' ? { value } : {}),
      ...(guarded ? { guarded } : {}),
    }
    keys.push(meta)
    bindings.set(n, { ref: new WeakRef(el), meta })
  }

  const snapshot: ScreenViewResult = {
    rev,
    visible: true,
    where,
    subject,
    numbers,
    keys,
    totalKeys: totalMatching,
    truncated: totalMatching > keys.length,
    ...(!hasLiveDom() ? { message: 'No live DOM available in this runtime; workspace state only.' } : {}),
  }

  storeRevision(reg, rev, bindings, snapshot)
  return snapshot
}

function storeRevision(
  reg: ControllerScreenRegistry,
  rev: number,
  bindings: Map<number, KeyBinding>,
  snapshot: ScreenViewResult,
) {
  reg.revisions.set(rev, { rev, bindings, snapshot })
  reg.latestRev = rev
  while (reg.revisions.size > MAX_REVISIONS) {
    const oldest = reg.revisions.keys().next().value
    if (oldest === undefined) break
    reg.revisions.delete(oldest)
  }
}

export function viewScreen(
  controller: ConsoleController,
  visible: (workspaceId: string) => boolean,
  options?: ScreenViewOptions,
): ScreenViewResult {
  return buildSnapshot(controller, visible, options)
}

function keyIdentity(k: Pick<ScreenKey, 'kind' | 'label' | 'zone'>): string {
  return `${k.zone}|${k.kind}|${k.label}`
}

function keyState(k: ScreenKey): Record<string, unknown> {
  return {
    disabled: Boolean(k.disabled),
    pressed: k.pressed ?? null,
    selected: k.selected ?? null,
    expanded: k.expanded ?? null,
    checked: k.checked ?? null,
    value: k.value ?? null,
  }
}

export function computeScreenDiff(before: ScreenViewResult, after: ScreenViewResult): ScreenDiff {
  const whereChanged: Record<string, { before: unknown; after: unknown }> = {}
  const bWhere = before.where
  const aWhere = after.where
  if (bWhere && aWhere) {
    if (bWhere.workspaceId !== aWhere.workspaceId) {
      whereChanged.workspace = { before: bWhere.workspaceName, after: aWhere.workspaceName }
    }
    if (bWhere.focusedPaneId !== aWhere.focusedPaneId) {
      whereChanged.focusedPaneId = { before: bWhere.focusedPaneId, after: aWhere.focusedPaneId }
    }
    if (
      bWhere.focusedPanel?.id !== aWhere.focusedPanel?.id ||
      bWhere.focusedPanel?.title !== aWhere.focusedPanel?.title
    ) {
      whereChanged.focusedPanel = { before: bWhere.focusedPanel, after: aWhere.focusedPanel }
    }
    const bPanes = JSON.stringify(bWhere.panes)
    const aPanes = JSON.stringify(aWhere.panes)
    if (bPanes !== aPanes) {
      whereChanged.panes = { before: bWhere.panes.length, after: aWhere.panes.length }
    }
  }

  const bOv = new Set((bWhere?.overlays ?? []).map((o) => `${o.role}:${o.label}`))
  const aOv = new Set((aWhere?.overlays ?? []).map((o) => `${o.role}:${o.label}`))
  const overlaysAdded = [...aOv].filter((x) => !bOv.has(x))
  const overlaysRemoved = [...bOv].filter((x) => !aOv.has(x))

  const subjectChanged: Record<string, { before: unknown; after: unknown }> = {}
  const bSub = before.subject
  const aSub = after.subject
  if (bSub && aSub) {
    for (const field of ['symbol', 'timeframe', 'strategy', 'account'] as const) {
      if (bSub[field] !== aSub[field]) {
        subjectChanged[field] = { before: bSub[field], after: aSub[field] }
      }
    }
    if (JSON.stringify(bSub.activeTabs) !== JSON.stringify(aSub.activeTabs)) {
      subjectChanged.activeTabs = { before: bSub.activeTabs, after: aSub.activeTabs }
    }
  }

  const numSig = (n: ScreenNumberItem) => `${n.kind}|${n.zone}|${n.text}`
  const bNumSet = new Set(before.numbers.map(numSig))
  const aNumSet = new Set(after.numbers.map(numSig))
  const numbersAdded = after.numbers.filter((n) => !bNumSet.has(numSig(n)))
  const numbersRemoved = before.numbers.filter((n) => !aNumSet.has(numSig(n)))

  const bKeyMap = new Map<string, ScreenKey[]>()
  for (const k of before.keys) {
    const id = keyIdentity(k)
    const list = bKeyMap.get(id) ?? []
    list.push(k)
    bKeyMap.set(id, list)
  }
  const aKeyMap = new Map<string, ScreenKey[]>()
  for (const k of after.keys) {
    const id = keyIdentity(k)
    const list = aKeyMap.get(id) ?? []
    list.push(k)
    aKeyMap.set(id, list)
  }

  const keysAdded: ScreenKey[] = []
  const keysStateChanged: ScreenDiff['keysStateChanged'] = []
  for (const [id, aList] of aKeyMap) {
    const bList = bKeyMap.get(id)
    if (!bList) {
      keysAdded.push(...aList)
      continue
    }
    if (aList.length > bList.length) {
      keysAdded.push(...aList.slice(bList.length))
    }
    const pairCount = Math.min(aList.length, bList.length)
    for (let i = 0; i < pairCount; i += 1) {
      const bs = keyState(bList[i])
      const as = keyState(aList[i])
      if (JSON.stringify(bs) !== JSON.stringify(as)) {
        keysStateChanged.push({
          n: aList[i].n,
          label: aList[i].label,
          zone: aList[i].zone,
          before: bs,
          after: as,
        })
      }
    }
  }

  const keysRemoved: ScreenDiff['keysRemoved'] = []
  for (const [id, bList] of bKeyMap) {
    const aList = aKeyMap.get(id)
    if (!aList) {
      for (const k of bList) keysRemoved.push({ kind: k.kind, label: k.label, zone: k.zone })
    } else if (bList.length > aList.length) {
      for (const k of bList.slice(aList.length)) keysRemoved.push({ kind: k.kind, label: k.label, zone: k.zone })
    }
  }

  const anyChange =
    Object.keys(whereChanged).length > 0 ||
    Object.keys(subjectChanged).length > 0 ||
    overlaysAdded.length > 0 ||
    overlaysRemoved.length > 0 ||
    numbersAdded.length > 0 ||
    numbersRemoved.length > 0 ||
    keysAdded.length > 0 ||
    keysRemoved.length > 0 ||
    keysStateChanged.length > 0

  return {
    anyChange,
    whereChanged,
    subjectChanged,
    overlaysAdded,
    overlaysRemoved,
    numbersAdded,
    numbersRemoved,
    keysAdded,
    keysRemoved,
    keysStateChanged,
  }
}

function dispatchPointerEvent(el: HTMLElement, type: string, init: PointerEventInit = {}) {
  const rect =
    typeof el.getBoundingClientRect === 'function'
      ? el.getBoundingClientRect()
      : { left: 0, top: 0, width: 0, height: 0 }
  const clientX = rect.left + rect.width / 2
  const clientY = rect.top + rect.height / 2
  if (typeof PointerEvent === 'function') {
    el.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        clientX,
        clientY,
        ...init,
      }),
    )
  } else {
    el.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX, clientY, ...init }),
    )
  }
}

function dispatchMouseEvent(el: HTMLElement, type: string, init: MouseEventInit = {}) {
  const rect =
    typeof el.getBoundingClientRect === 'function'
      ? el.getBoundingClientRect()
      : { left: 0, top: 0, width: 0, height: 0 }
  const clientX = rect.left + rect.width / 2
  const clientY = rect.top + rect.height / 2
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX, clientY, ...init }))
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value)
  else el.value = value
}

type CodeMirrorViewLike = { state: { doc: { length: number } }; dispatch: (tr: unknown) => void }

function readCodeMirrorView(el: HTMLElement): CodeMirrorViewLike | null {
  const candidates: (HTMLElement | null)[] = [el, el.closest<HTMLElement>('.cm-editor')]
  for (const node of candidates) {
    if (!node) continue
    const ext = node as HTMLElement & {
      cmTile?: { root?: { view?: CodeMirrorViewLike } }
      cmView?: { view?: CodeMirrorViewLike }
    }
    const v = ext.cmTile?.root?.view ?? ext.cmView?.view
    if (v && typeof v.dispatch === 'function') return v
  }
  return null
}

async function settleUi(): Promise<void> {
  if (isHeadlessTestLayout()) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    return
  }
  await new Promise<void>((resolve) => {
    if (typeof globalThis.requestAnimationFrame === 'function') {
      scheduleAnimationFrame(() => scheduleAnimationFrame(() => setTimeout(resolve, 40)))
    } else {
      setTimeout(resolve, 50)
    }
  })
}

export function describeScreenPress(controller: ConsoleController, key: number, options?: ScreenPressOptions): string {
  const action = options?.action ?? 'click'
  if (action === 'keyboard') return `keyboard ${options?.keyName ?? 'Enter'}`
  const reg = registries.get(controller)
  const targetRev = options?.rev ?? reg?.latestRev ?? 0
  const binding = reg?.revisions.get(targetRev)?.bindings.get(key)
  if (binding) return `${action} #${key} (${binding.meta.label})`
  return `${action} #${key}`
}

export async function pressScreen(
  controller: ConsoleController,
  visible: (workspaceId: string) => boolean,
  key: number,
  options: ScreenPressOptions = {},
): Promise<ScreenPressResult> {
  const ws = controller.activeWorkspace()
  if (!visible(ws.id)) {
    return { ok: false, code: 'outside-scope', message: 'Active workspace is outside this agent scope.' }
  }
  if (!hasLiveDom()) {
    return { ok: false, code: 'no-dom', message: 'No live DOM available to perform screen.press.' }
  }

  const action: ScreenPressAction = options.action ?? 'click'

  // Global keyboard press (key === 0)
  if (action === 'keyboard' && key === 0) {
    const keyName = options.keyName
    if (!keyName || typeof keyName !== 'string') {
      return { ok: false, code: 'invalid', message: 'action "keyboard" requires options.keyName (e.g. "Escape").' }
    }
    const before = buildSnapshot(controller, visible, { scope: options.scope, limit: options.limit })
    const overlaysNow = collectOverlays()
    const topOverlay = overlaysNow[overlaysNow.length - 1]
    const target =
      keyName === 'Escape' && topOverlay
        ? (topOverlay.querySelector<HTMLElement>('[role="menuitem"], [tabindex], button') ?? topOverlay)
        : ((document.activeElement as HTMLElement | null) ?? document.body)
    const kbInit = { key: keyName, code: keyName, bubbles: true, cancelable: true }
    target.dispatchEvent(new KeyboardEvent('keydown', kbInit))
    target.dispatchEvent(new KeyboardEvent('keyup', kbInit))
    await settleUi()
    const after = buildSnapshot(controller, visible, { scope: options.scope, limit: options.limit })
    return {
      ok: true,
      pressed: { n: 0, action, kind: 'keyboard', label: keyName, zone: 'keyboard' },
      rev: after.rev,
      changed: computeScreenDiff(before, after),
      where: after.where,
      subject: after.subject,
      numbers: after.numbers,
      keys: after.keys,
      totalKeys: after.totalKeys,
      truncated: after.truncated,
    }
  }

  const reg = registryFor(controller)
  const targetRev = options.rev ?? reg.latestRev
  if (!targetRev) {
    return { ok: false, code: 'no-snapshot', message: 'Call screen.view() first to obtain numbered keys.' }
  }
  const revStore = reg.revisions.get(targetRev)
  if (!revStore) {
    return {
      ok: false,
      code: 'stale',
      rev: reg.latestRev,
      message: `Snapshot rev ${targetRev} expired; call screen.view() again (latest rev ${reg.latestRev}).`,
    }
  }

  const binding = revStore.bindings.get(key)
  if (!binding) {
    return {
      ok: false,
      code: 'not-found',
      rev: targetRev,
      message: `Key #${key} does not exist in snapshot rev ${targetRev}.`,
    }
  }

  const el = binding.ref.deref()
  if (!el || !isElementVisible(el)) {
    return {
      ok: false,
      code: 'stale',
      rev: reg.latestRev,
      message: `Key #${key} (${binding.meta.label}) is no longer visible on screen; call screen.view() again.`,
    }
  }

  // Re-evaluate live label/zone & enforce human-only safety guardrail right before interacting
  const liveLabel = accessibleLabel(el)
  const liveZone = detectZone(el)
  const guarded = guardReason(el, liveLabel, liveZone) ?? binding.meta.guarded ?? null
  if (guarded) {
    return {
      ok: false,
      code: 'guarded',
      guarded,
      message: guardMessage(guarded),
    }
  }

  if ((el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true') {
    return {
      ok: false,
      code: 'disabled',
      message: `Key #${key} (${liveLabel}) is currently disabled.`,
    }
  }

  const before = buildSnapshot(controller, visible, { scope: options.scope, limit: options.limit })

  if (typeof el.scrollIntoView === 'function') {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } catch {
      // ignore jsdom scrollIntoView limitations
    }
  }

  if (action === 'hover') {
    dispatchPointerEvent(el, 'pointerover')
    dispatchPointerEvent(el, 'pointerenter', { bubbles: false })
    dispatchPointerEvent(el, 'pointermove')
    dispatchMouseEvent(el, 'mouseover')
    dispatchMouseEvent(el, 'mouseenter', { bubbles: false })
    dispatchMouseEvent(el, 'mousemove')
    if (el.getAttribute('aria-haspopup') === 'menu') {
      el.focus()
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }),
      )
    }
  } else if (action === 'focus') {
    el.focus()
  } else if (action === 'keyboard') {
    const keyName = options.keyName ?? 'Enter'
    el.focus()
    el.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }))
    el.dispatchEvent(new KeyboardEvent('keyup', { key: keyName, bubbles: true, cancelable: true }))
  } else if (action === 'fill') {
    if (typeof options.value !== 'string') {
      return { ok: false, code: 'invalid', message: 'action "fill" requires options.value (string).' }
    }
    el.focus()
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      setNativeValue(el, options.value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    } else if (el.classList.contains('cm-content')) {
      const cmView = readCodeMirrorView(el)
      if (cmView) {
        cmView.dispatch({ changes: { from: 0, to: cmView.state.doc.length, insert: options.value } })
      } else {
        el.textContent = options.value
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
    } else if (el.isContentEditable) {
      el.textContent = options.value
      el.dispatchEvent(new Event('input', { bubbles: true }))
    } else {
      return { ok: false, code: 'invalid', message: `Key #${key} (${liveLabel}) is not a text input.` }
    }
  } else if (action === 'select') {
    if (!(el instanceof HTMLSelectElement)) {
      return { ok: false, code: 'invalid', message: `Key #${key} (${liveLabel}) is not a <select> control.` }
    }
    if (typeof options.value !== 'string') {
      return { ok: false, code: 'invalid', message: 'action "select" requires options.value (option value or label).' }
    }
    const match = Array.from(el.options).find(
      (opt) => opt.value === options.value || cleanText(opt.text) === options.value,
    )
    if (!match) {
      return { ok: false, code: 'invalid', message: `Option "${options.value}" not found in select #${key}.` }
    }
    setNativeValue(el, match.value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  } else {
    // Default 'click': dispatch pointer/mouse sequence so both Radix triggers and native controls activate cleanly
    dispatchPointerEvent(el, 'pointerover')
    dispatchPointerEvent(el, 'pointerdown', { button: 0, buttons: 1 })
    dispatchMouseEvent(el, 'mousedown', { button: 0, buttons: 1 })
    if (typeof el.focus === 'function') el.focus()
    dispatchPointerEvent(el, 'pointerup', { button: 0, buttons: 0 })
    dispatchMouseEvent(el, 'mouseup', { button: 0, buttons: 0 })
    el.click()
  }

  await settleUi()
  const after = buildSnapshot(controller, visible, { scope: options.scope, limit: options.limit })

  return {
    ok: true,
    pressed: { n: key, action, kind: binding.meta.kind, label: liveLabel, zone: liveZone },
    rev: after.rev,
    changed: computeScreenDiff(before, after),
    where: after.where,
    subject: after.subject,
    numbers: after.numbers,
    keys: after.keys,
    totalKeys: after.totalKeys,
    truncated: after.truncated,
  }
}
