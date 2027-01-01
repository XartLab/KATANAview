// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogDescription, DialogTitle, Kbd, Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChartCandlestick, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { hotkeyAria, hotkeyKeys, keyParts, keysText, matchHotkey } from '../../hotkeys/match'
import '../../styles/stock-preview.css'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import {
  previewPosition,
  useStockPreviewState,
  type PreviewOrigin,
  type StockPreviewState,
} from '../kit/symbol/stock-preview'
import { useCnColumns } from '../kit/table/use-cn-columns'
import type { ShellDialog } from '../kit/types'
import { PreviewPane } from './PreviewPane'
import { type DailyCount } from './preview-model'

// 个股预览的浮层（#2985，对齐表 TSP W16）：外壳挂一个（shell/App.tsx），状态在 PanelHost.stockPreview（kit/symbol/stock-preview.ts）。
// 头上写「3 / 48 · 来源名」，上一只 / 下一只（← → 或 K / J）、在联动图表里打开（Enter）、关闭（Esc）；键都在快捷键表里（preview.*）。
// 翻页不闪：当前这只与前后各一只同时挂着（取数照常进行，像 TSP 的邻股预取），翻过去时要看的那只已经取好了，内容区尺寸固定，
// 还没到的块是骨架。浮层从触发它的那一行轻升出来（transform-origin 落在那一行上），不跟系统的「减少动态效果」（AGENTS.md）。
// 关掉以后来源列表把选中行停在最后看的那只并滚进视野（来源在请求里给的 onReturn）。

/** 浮层的最大宽高（像素）：两栏放得下分时、日 K 与右栏的统计、财务（截图里调过）；窄窗口按视口收，留 16 的边。 */
const CARD_W = 960
const CARD_H = 640
const EDGE = 16

/** 浮层的入场原点：触发处相对卡片左上角的位置（卡片居中，宽高按视口收）。没有触发处从卡片中间升起。 */
function originStyle(origin: PreviewOrigin | null | undefined): CSSProperties {
  if (!origin || typeof window === 'undefined') return {}
  const width = Math.min(CARD_W, window.innerWidth - EDGE * 2)
  const height = Math.min(CARD_H, window.innerHeight - EDGE * 2)
  const left = (window.innerWidth - width) / 2
  const top = (window.innerHeight - height) / 2
  return { transformOrigin: `${Math.round(origin.x - left)}px ${Math.round(origin.y - top)}px` }
}

export function StockPreview({ openDialog }: { openDialog: (dialog: ShellDialog) => void }) {
  const host = usePanelHost()
  const preview = host.stockPreview
  const state = useStockPreviewState(preview)
  // 关的时候还要把最后一帧画完（退场动效）：记着上一次开着的状态，在渲染时跟上。
  const [last, setLast] = useState<StockPreviewState | null>(state)
  if (state !== null && state !== last) setLast(state)
  const shown = state ?? last
  // A 股快照只在开着时取（全市场一张表，跟自选的 A 股列共用同一个请求）。
  const cn = useCnColumns({ snapshot: state !== null, limitUp: false })
  const [dailyCount, setDailyCount] = useState<DailyCount>(60)
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && preview.close()}>
      {shown && (
        <Card
          key={shown.serial}
          state={shown}
          cn={cn}
          dailyCount={dailyCount}
          onDailyCount={setDailyCount}
          openDialog={openDialog}
        />
      )}
    </Dialog>
  )
}

function Card({
  state,
  cn,
  dailyCount,
  onDailyCount,
  openDialog,
}: {
  state: StockPreviewState
  cn: ReturnType<typeof useCnColumns>
  dailyCount: DailyCount
  onDailyCount: (count: DailyCount) => void
  openDialog: (dialog: ShellDialog) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const preview = host.stockPreview
  const { request, symbol, symbols } = state
  const position = previewPosition(symbols, symbol)
  // 入场原点按打开那一刻算一次（窗口之后变了不追）。
  const [origin] = useState(() => originStyle(request.origin))
  const bar = useRef<HTMLElement>(null)
  const go = (next: string | null) => {
    if (next !== null) preview.go(next)
  }
  const openChart = () => {
    const result = host.panelAction(request.widget, { type: 'symbol', symbol })
    if (result.ok) preview.close()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    const action = matchHotkey(event, ['preview'])
    if (action === null) return
    // 焦点在浮层里的按钮、分段上时，回车与方向键归那个控件（按按钮、在分段里挪）；其余在整张卡上翻页、开图。
    const control = target !== event.currentTarget && target.closest('button, [role="radio"], [role="tab"]')
    if (control && (action === 'preview.openChart' || event.key.startsWith('Arrow'))) return
    event.preventDefault()
    if (action === 'preview.previous') go(position?.previous ?? null)
    else if (action === 'preview.next') go(position?.next ?? null)
    else if (action === 'preview.openChart') openChart()
    else if (action === 'preview.close') preview.close()
  }
  // 挂着的：当前这只与前后各一只（预取）。key 是品种：翻过去时要看的那只的取数与画面都还在，不重来。
  const mounted = [...new Set([position?.previous, symbol, position?.next].filter((item) => typeof item === 'string'))]
  const count = position ? t`${position.index + 1} / ${position.total}` : t`— / ${symbols.length}`
  const linkedTitle = request.linked
    ? t`在「${request.name}」的联动组里换到这只，图表跟着换`
    : t`「${request.name}」不在联动组里：只换它自己的品种`
  return (
    <DialogContent
      bare
      className="kc-pv"
      overlayClassName="kc-pv-backdrop"
      style={{ ...origin, '--k-in-scale': '0.94', '--k-in-y': '10px' } as CSSProperties}
      onEscapeKeyDown={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onOpenAutoFocus={(event) => {
        // 焦点放在卡片本身：方向键、J / K 直接翻页，不先落到「上一只」按钮上。KatanaUI 给回调的事件是仿的，
        // 没有 currentTarget，卡片从自己里面的元素往上找。
        event.preventDefault()
        bar.current?.closest<HTMLElement>('.kc-pv')?.focus()
      }}
      tabIndex={-1}
      data-testid="stock-preview"
    >
      <header ref={bar} className="kc-pv-bar">
        <span className="kc-pv-where" data-testid="pv-position">
          <b className="kc-pv-count" aria-live="polite">
            {count}
          </b>
          <span className="kc-pv-dot" aria-hidden>
            ·
          </span>
          <span className="kc-pv-source" title={request.name}>
            {request.name}
          </span>
        </span>
        <DialogTitle bare className="sr-only">
          {t`个股预览`}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t`在「${request.name}」里按左右键或 J、K 翻，回车在联动图表里打开，Esc 关闭`}
        </DialogDescription>
        <nav className="kc-pv-nav" aria-label={t`在「${request.name}」里切换品种`}>
          <IconButton
            label={t`上一只`}
            hotkey="preview.previous"
            aria-keyshortcuts={hotkeyAria('preview.previous')}
            disabled={!position?.previous}
            onClick={() => go(position?.previous ?? null)}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            label={t`下一只`}
            hotkey="preview.next"
            aria-keyshortcuts={hotkeyAria('preview.next')}
            disabled={!position?.next}
            onClick={() => go(position?.next ?? null)}
          >
            <ChevronRight />
          </IconButton>
        </nav>
        <Button
          variant="ghost"
          size="sm"
          className="kc-pv-open"
          title={linkedTitle}
          aria-keyshortcuts={hotkeyAria('preview.openChart')}
          onClick={openChart}
        >
          <ChartCandlestick aria-hidden size={14} />
          {t`在图表中打开`}
          <KeyHint id="preview.openChart" />
        </Button>
        <IconButton label={t`关闭预览`} hotkey="preview.close" onClick={() => preview.close()}>
          <X />
        </IconButton>
      </header>
      <div className="kc-pv-stage">
        {mounted.map((item) => (
          <PreviewPane
            key={item}
            symbol={item}
            hidden={item !== symbol}
            cn={cn}
            dailyCount={dailyCount}
            onDailyCount={onDailyCount}
            onConnect={() => {
              preview.close()
              openDialog({ type: 'connections' })
            }}
          />
        ))}
      </div>
      <footer className="kc-pv-hints" aria-hidden>
        <span>
          <KeyHint id="preview.previous" />
          <KeyHint id="preview.next" />
          {t`翻页`}
        </span>
        <span>
          <KeyHint id="preview.openChart" />
          {t`在图表中打开`}
        </span>
        <span>
          <KeyHint id="preview.close" />
          {t`关闭`}
        </span>
      </footer>
    </DialogContent>
  )
}

/** 方向键与 Esc 画成符号（← → Esc），比键名短；别的键照快捷键表的写法拆。用户改过键就显示改过的。 */
const GLYPHS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
}

function KeyHint({ id }: { id: HotkeyId }) {
  const keys = hotkeyKeys(id)
  if (!keys) return null
  return <Kbd parts={GLYPHS[keys] ? [GLYPHS[keys]] : keyParts(keys)} label={keysText(keys)} />
}
