// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { StickyNote } from 'lucide-react'
import { lazy, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { openSourceIds } from '../../connections/connection'
import { useLiveQuotes } from '../../connections/data-sources'
import '../../styles/whiteboard.css'
import { Button } from '../../ui/Button'
import { LoadingBoundary } from '../../ui/LoadingBoundary'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol } from '../kit/resolve-symbol'
import type { PanelContext } from '../kit/types'
import { EMPTY_BOARD, type BoardElement, type Proposal } from '../kit/whiteboard-model'
import { freshIds, plain, resolveProposal, sceneWith } from './whiteboard-convert'
import type { CanvasControl } from './WhiteboardCanvas'
import { BoardNodeView } from './BoardNodeView'
import { bounds, noteSkeleton } from './whiteboard-scene'

// 研究白板：无限画布（Excalidraw，MIT）。人直接画；Agent 经 window.katana 的 exec 交 propose，画布上以虚线半透明的「建议」显示，
// 人点「接受」才变成正式元素，点「拒绝」就删掉（产品底线：模型输出只能作为带来源的建议，人工接受后才生效）。
// 内容在白板文档里（个人偏好，kit/whiteboard-docs.ts），面板只存看的是哪一份（设置 boardId）。品种便签是一次性的快照（品种 + 时点 + 最新价），不跟行情联动（联动重算见 #319，以后做）。

const WhiteboardCanvas = lazy(() => import('./WhiteboardCanvas'))

type Resolved = ReadonlyMap<string, BoardElement[] | 'failed'>

export function WhiteboardBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const boardId = ctx.settings.boardId
  // 内容在白板文档里（#2404）：面板、呈现区、浮窗看同一份就是同一个对象，一处改了别处跟着变。
  const board =
    useSelector(host.store, (state) => state.prefs.whiteboards.find((doc) => doc.id === boardId)?.board) ?? EMPTY_BOARD
  const [resolved, setResolved] = useState<Resolved>(new Map())
  const started = useRef(new Set<string>())

  // 建议里的 mermaid 与元素骨架要转成完整元素才画得出来；一条建议只转一次。
  useEffect(() => {
    const todo = board.proposals.filter((proposal) => !started.current.has(proposal.id))
    if (todo.length === 0) return
    for (const proposal of todo) started.current.add(proposal.id)
    void (async () => {
      let taken = bounds(board.elements)?.maxX ?? 0
      for (const proposal of todo) {
        let elements: BoardElement[] | 'failed'
        try {
          elements = await resolveProposal(proposal, board, taken)
          taken = bounds(elements)?.maxX ?? taken
        } catch {
          elements = 'failed'
        }
        setResolved((current) => new Map(current).set(proposal.id, elements))
      }
    })()
  }, [board])

  const ready = useMemo(
    () => new Map([...resolved].filter((entry): entry is [string, BoardElement[]] => entry[1] !== 'failed')),
    [resolved],
  )
  const scene = useMemo(() => sceneWith(board, ready), [board, ready])
  const empty = board.elements.length === 0 && board.proposals.length === 0

  // 画布改动存不进存档（元素不合规、太大）时留下错误条；之后的编辑也存不进去，直到「撤销到上次已保存」把画布换回存档里的内容。
  const [saveError, setSaveError] = useState(false)
  const [acceptError, setAcceptError] = useState(false)
  const [canvasKey, setCanvasKey] = useState(0)
  // 换了一份文档就重建画布（旧画布卸载前的待写内容经 act 写回它自己那份）；第一次存东西才新建并接上文档（''→新编号）不算换，免得画到一半画布重置。
  const [seen, setSeen] = useState(boardId)
  const [generation, setGeneration] = useState(0)
  if (seen !== boardId) {
    setSeen(boardId)
    if (seen !== '') setGeneration((current) => current + 1)
  }
  const control = useRef<CanvasControl>({
    flush: () => {},
    cancel: () => {},
    center: () => null,
    selectNext: () => {},
  })
  const widgetId = ctx.instance.id
  useEffect(() => host.registerWhiteboardFlush(widgetId, () => control.current.flush()), [host, widgetId])
  // 写回的是画布这一次渲染时看的那份文档（boardId）：切换文档时旧画布卸载前写掉的内容不会落进新的那份。
  const act = (op: Extract<Parameters<typeof ctx.dispatch>[0], { type: 'whiteboard' }>) =>
    ctx.dispatch(typeof boardId === 'string' && boardId !== '' ? { ...op, board: boardId } : op)
  const save = (elements: BoardElement[]) => {
    const result = act({ type: 'whiteboard', op: 'set', elements })
    setSaveError(!result.ok)
  }
  // 追加元素（品种便签）：先把画布上还没写的改动写掉，再在存档里最新的内容后面追加，不用渲染时读到的旧内容覆盖。
  const append = (elements: BoardElement[]) => {
    control.current.flush()
    const ok = act({ type: 'whiteboard', op: 'append', elements }).ok
    setSaveError(!ok)
    return ok
  }
  const revert = () => {
    control.current.cancel()
    setSaveError(false)
    setCanvasKey((key) => key + 1)
  }
  const accept = (proposal: Proposal) => {
    const converted = resolved.get(proposal.id)
    const needs = proposal.mermaid !== undefined || proposal.elements !== undefined
    if (needs && (converted === undefined || converted === 'failed')) return
    // 先把画布上还没写的改动写进存档，免得它之后到点把刚接受的元素覆盖掉。
    control.current.flush()
    const result = act({
      type: 'whiteboard',
      op: 'accept',
      id: proposal.id,
      ...(needs ? { elements: freshIds(converted as BoardElement[]) } : {}),
    })
    setAcceptError(!result.ok)
  }

  return (
    <div className="kc-whiteboard" data-empty={empty} data-lang={i18n.locale === 'en' ? 'en' : 'zh-CN'}>
      <LoadingBoundary label={t`正在加载画布`} what={t`研究白板`} fill>
        <WhiteboardCanvas
          key={`${generation}:${canvasKey}`}
          controlRef={control}
          scene={scene}
          accepted={board.elements}
          langCode={i18n.locale === 'en' ? 'en' : 'zh-CN'}
          onElements={save}
          renderNode={(element) => <BoardNodeView element={element} ctx={ctx} />}
        />
      </LoadingBoundary>
      {empty && (
        <div className="kc-whiteboard-empty" role="note">
          <strong>{t`空白板`}</strong>
          <span>{t`直接在画布上画。AI 提的内容会以虚线「建议」出现在这里，由你接受或拒绝。`}</span>
        </div>
      )}
      {saveError && (
        <div className="kc-whiteboard-error" role="alert">
          <span>{t`白板太大或有不支持的元素，最近的修改没有保存`}</span>
          <Button size="sm" onClick={revert}>
            {t`撤销到上次已保存`}
          </Button>
        </div>
      )}
      {acceptError && !saveError && (
        <div className="kc-whiteboard-error" role="alert">
          <span>{t`白板太大或有不支持的元素，这条建议没能接受`}</span>
          <Button size="sm" onClick={() => setAcceptError(false)}>
            {t`知道了`}
          </Button>
        </div>
      )}
      <div className="kc-whiteboard-bar">
        <SymbolNote ctx={ctx} control={control} onAppend={append} />
        {board.proposals.length > 0 && (
          <section className="kc-whiteboard-proposals" role="region" aria-label={t`AI 建议`}>
            {board.proposals.map((proposal) => (
              <div key={proposal.id} className="kc-whiteboard-proposal" data-proposal={proposal.id}>
                <span className="kc-whiteboard-proposal-text">
                  {t`建议 · ${proposal.by}`}
                  {proposal.title ? ` · ${proposal.title}` : ''}
                  {proposal.remove?.length ? ` · ${t`删除 ${proposal.remove.length} 个`}` : ''}
                  {resolved.get(proposal.id) === 'failed' ? ` · ${t`内容无法转成图`}` : ''}
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => accept(proposal)}
                  disabled={!isReady(proposal, resolved)}
                >
                  {t`接受`}
                </Button>
                <Button size="sm" onClick={() => act({ type: 'whiteboard', op: 'reject', id: proposal.id })}>
                  {t`拒绝`}
                </Button>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}

/** 把联动品种的现价贴成便签：品种、时点、最新价。没连接、没价就不放按钮（不画假数据）。 */
const isReady = (proposal: Proposal, resolved: Resolved) => {
  const converted = resolved.get(proposal.id)
  return (
    converted !== 'failed' &&
    (converted !== undefined || (proposal.mermaid === undefined && proposal.elements === undefined))
  )
}

function SymbolNote({
  ctx,
  control,
  onAppend,
}: {
  ctx: PanelContext
  control: RefObject<CanvasControl>
  onAppend: (elements: BoardElement[]) => boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const symbol = resolved.state === 'ready' ? resolved.symbol : ''
  const live = useLiveQuotes(symbol ? [symbol] : [], connections)
  if (resolved.state !== 'ready') return null
  const quote = live.get(symbol) ?? resolved.quote
  if (quote?.last === undefined || quote.last === null) return null
  const last = quote.last
  const insert = async () => {
    const { convertToExcalidrawElements } = await import('@excalidraw/excalidraw')
    const text = `${symbol}\n${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z\n${last}`
    // 贴在现在看到的那一块的中心并选中（#2271）；画布还没起来取不到视口，才落回原点。
    const center = control.current.center() ?? { x: 0, y: 0 }
    const note = freshIds(
      convertToExcalidrawElements(plain([noteSkeleton(text, center)]) as never) as unknown as BoardElement[],
    )
    // 选中容器（便签的方块）；它里面的文字是它的附属，跟着选。
    if (onAppend(note))
      control.current.selectNext(note.filter((item) => item.containerId == null).map((item) => item.id))
  }
  return (
    <Button size="sm" onClick={() => void insert()} title={t`把当前品种、时点和最新价贴成便签（快照，不跟行情走）`}>
      <StickyNote size={14} aria-hidden /> {t`贴品种便签`}
    </Button>
  )
}
