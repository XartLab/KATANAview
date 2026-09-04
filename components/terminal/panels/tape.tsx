'use client'

// Smart Tape / 逐笔成交面板（issue #15 专业化，spec=docs/ux/atas-capture/smart-tape.md）
// 数据只走 kd-feed 'tape' lane；聚合/过滤/分级/速度全部走 lib/smart-tape.ts 纯函数，
// 本文件只做渲染与交互接线。默认值恒取 interactionTokens.tape（可经设置抽屉按实例覆盖）。
// 涨跌色铁律：只用 --term-up/--term-down（CSS 类），本文件零硬编码颜色。

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { genTrades, inferTick, type TradePrint } from '@/lib/orderflow-data'
import { subscribeFeedStatus, subscribeLane, type TapeFrame } from '@/lib/kd-feed'
import { getEffectiveMotionTokens, INTERACTION_TOKENS } from '@/lib/interactionTokens'
import {
  aggregateTapePrints,
  annotateTapeRows,
  computeTapeSpeed,
  computeVisibleStats,
  pushSpeedSample,
  readTapeConfig,
  TAPE_SPEED_LABELS,
  type TapeSpeedSample,
  type TapeRowView,
} from '@/lib/smart-tape'
import { isLivePolling } from '@/lib/live-source'
import { diffNewTicks, fetchAtrade, isAShareSymbol, tapeTickKey } from '@/lib/tape-live'
import { PanelShell } from '../panel-shell'
import { FieldSpecForm, SettingsPopover } from '../settings-drawer'
import type { FieldSpec, PanelSpec } from '@/lib/panel-spec'

const TOKENS = INTERACTION_TOKENS
// ring buffer 封顶：保留的逐笔原始打印上限（#10 尾巴迁移：原本地常量 MAX_ROWS=44 → token）
const MAX_ROWS = TOKENS.visibility.maxTapeRows
// 实盘态 /api/atrade 轮询节拍（P3）：serve 侧非推送式，3s 与 live-source 报价轮询同频，
// 足以覆盖真分笔到达速率且不过度打 serve。去重去重靠 tapeTickKey，故轮询偏保守无副作用。
const LIVE_POLL_MS = 3000
// 轮询失败连续超过此时长（ms）判定 STALE——与 live-source.ts 的 STALE_AFTER_MS 同量级语义
const LIVE_STALE_AFTER_MS = 15000

/* ---------- 设置 schema（FieldSpec，#19 settings-drawer 机制）----------
 * default 全部取 interactionTokens.tape 出厂值；写回走 PanelInstance.config（随工作区持久化）。
 * 拆成主表单 + 分离打印两段：后者在聚合开启时必须整体置灰（官方约束，spec 验收#3），
 * 通用 FieldSpecForm 无禁用语义，用 <fieldset disabled> 原生机制包裹实现。 */
const TAPE_MAIN_SETTINGS: FieldSpec[] = [
  { key: 'aggregate', label: '聚合打印（同价同向连续成交合并）', kind: 'boolean', default: TOKENS.tape.aggregationEnabled },
  { key: 'filterMin', label: '累计过滤·最小手数（0=不过滤）', kind: 'number', default: TOKENS.tape.cumulativeMinVolume },
  { key: 'filterMax', label: '累计过滤·最大手数（0=无上限）', kind: 'number', default: TOKENS.tape.cumulativeMaxVolume },
  { key: 'largeThreshold', label: '大单高亮阈值（手，0=关闭）', kind: 'number', default: TOKENS.tape.largeTradeThreshold },
  { key: 'showSpeed', label: '显示 TAPE 速度指示', kind: 'boolean', default: TOKENS.tape.showSpeedIndicator },
  { key: 'showNotional', label: '显示成交额列', kind: 'boolean', default: TOKENS.tape.showNotionalColumn },
  { key: 'compactVolume', label: '成交量缩写（万/亿）', kind: 'boolean', default: TOKENS.tape.minimizeVolumeValues },
  { key: 'rowHeight', label: '行高（px）', kind: 'number', default: TOKENS.tape.rowHeightPx },
]

const TAPE_SEP_SETTINGS: FieldSpec[] = [
  { key: 'sepMin', label: '分离打印·最小手数', kind: 'number', default: TOKENS.tape.separatedMinVolume },
  { key: 'sepMax', label: '分离打印·最大手数（0=无上限）', kind: 'number', default: TOKENS.tape.separatedMaxVolume },
]

const TAPE_SETTINGS: FieldSpec[] = [...TAPE_MAIN_SETTINGS, ...TAPE_SEP_SETTINGS]

export function TapePanel({
  quote,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  /** Smart Tape 实例配置（issue #15），走 PanelInstance.config 随工作区持久化 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const cfg = useMemo(() => readTapeConfig(config), [config])
  const tick = inferTick(quote.price)
  const symRef = useRef(quote.symbol)
  const [prints, setPrints] = useState<TradePrint[]>(() =>
    genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
  )

  // Freeze（spec A 节）：冻结后新数据仍在后台累积计数但不渲染；解冻走 v1「跳过」策略
  // （spec 参数表 freeze 行的推断决策：避免长时间冻结后瞬间涌入大量行造成卡顿）。
  const [frozen, setFrozen] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const frozenRef = useRef(frozen)
  frozenRef.current = frozen

  // Speed of Tape 采样缓冲（ring buffer 封顶见 pushSpeedSample）；冻结期间继续采样——
  // 速度指示反映市场本身的节奏，与显示是否冻结无关。
  const [speedSamples, setSpeedSamples] = useState<TapeSpeedSample[]>([])

  // 设置抽屉（#19 机制）
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 实盘态判定（P3）：live-source 轮询开启（isLivePolling）且当前标的是 A 股 → 本面板接 TDX 真分笔。
  // isLivePolling() 本身非响应式，借 kd-feed subscribeFeedStatus 的 quality 变化触发重渲染
  // （live-source 的 startLivePoll/stopLivePoll 都会经 setFeedLiveMode 更新该 quality）。
  const [feedQuality, setFeedQuality] = useState<'FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE'>('FIXTURE')
  useEffect(() => {
    const unsub = subscribeFeedStatus((s) => setFeedQuality(s.quality))
    return unsub
  }, [])
  const isLiveSymbol = isAShareSymbol(quote.symbol)
  const liveActive = isLivePolling() && isLiveSymbol
  // 实盘态徽章：盘中数据新鲜=LIVE；盘外/取数暂时失败=STALE（收盘冻结值，诚实标注非伪造跳动）
  const [liveBadge, setLiveBadge] = useState<'LIVE' | 'STALE'>('STALE')
  // 轮询去重 key 集合：/api/atrade 每次回整批快照（非增量），按 tapeTickKey 过滤出真正新笔
  const knownKeysRef = useRef<Set<number>>(new Set())
  const liveFailSinceRef = useRef<number | null>(null)
  // TradePrint.side 只有 buy/sell（既有类型契约，聚合/买卖力量指示器等下游逻辑依赖），
  // 中性笔（direction=0）的原始方向单独存一份 id→dir 映射，供渲染层显示"中性"视觉态而不
  // 摊平进 smart-tape 的 side 语义（tape-live.ts diffNewTicks 已把 dir=0 映射为延续上一笔 side）。
  const [dirById, setDirById] = useState<Map<number, 1 | -1 | 0>>(new Map())

  // 切换标的时重置到确定性首帧（SSR-safe），随后由 kd-feed 'tape' lane 或实盘轮询接管跳动
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      setPrints(
        genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
      )
      setSpeedSamples([])
      setPendingCount(0)
      knownKeysRef.current = new Set()
      liveFailSinceRef.current = null
      setLiveBadge('STALE')
      setDirById(new Map())
    }
  }, [quote.symbol, quote.price, tick])

  // 订阅 kd-feed 'tape' lane：单一主时钟产出新逐笔成交，追加到滚动缓冲（封顶 MAX_ROWS）。
  // 实盘态（liveActive）本标的改由下方轮询 effect 接管，此订阅原地跳过（不清零，只是不消费帧）
  // ——切回非实盘/切标的时无缝续用同一条 kd-feed 订阅，零重挂。
  useEffect(() => {
    const unsub = subscribeLane(quote.symbol, 'tape', (frame) => {
      if (liveActive) return // 实盘接管期间 fixture 帧原地丢弃，不进渲染缓冲
      const f = frame as TapeFrame
      if (f.prints.length === 0) return
      setSpeedSamples((s: TapeSpeedSample[]) =>
        pushSpeedSample(s, { t: Date.now(), n: f.prints.length }),
      )
      if (frozenRef.current) {
        // 冻结态：只计数不渲染（spec 状态模型 frozen：角标小计待更新笔数）
        setPendingCount((c: number) => c + f.prints.length)
        return
      }
      setPrints((prev: TradePrint[]) => [...f.prints.slice().reverse(), ...prev].slice(0, MAX_ROWS))
    })
    return unsub
  }, [quote.symbol, liveActive])

  // 实盘轮询（P3）：liveActive 时打 /api/atrade，把真分笔去重后映射进同一条 prints 缓冲。
  // 切 symbol/切实盘态时下方 cleanup 清 interval，避免残留轮询打错标的或叠加多个定时器。
  useEffect(() => {
    if (!liveActive) return
    let cancelled = false
    // 进入实盘态：清空 fixture 遗留缓冲，从真分笔起步（避免真假数据混排）
    setPrints([])
    knownKeysRef.current = new Set()
    liveFailSinceRef.current = null
    setLiveBadge('STALE')
    setDirById(new Map())

    async function pollOnce() {
      try {
        const { ticks } = await fetchAtrade(quote.symbol)
        if (cancelled) return
        const { rows, keys } = diffNewTicks(ticks, knownKeysRef.current)
        if (keys.length > 0) {
          for (const k of keys) knownKeysRef.current.add(k)
          setSpeedSamples((s: TapeSpeedSample[]) => pushSpeedSample(s, { t: Date.now(), n: rows.length }))
          setDirById((prev: Map<number, 1 | -1 | 0>) => {
            const next = new Map(prev)
            for (const r of rows) next.set(r.id, r.dir)
            // 封顶随 MAX_ROWS：avoid unbounded growth across a long-running live session
            if (next.size > MAX_ROWS * 2) {
              const ids = [...next.keys()].slice(0, next.size - MAX_ROWS * 2)
              for (const id of ids) next.delete(id)
            }
            return next
          })
          if (frozenRef.current) {
            setPendingCount((c: number) => c + rows.length)
          } else {
            setPrints((prev: TradePrint[]) => [...rows, ...prev].slice(0, MAX_ROWS))
          }
        }
        liveFailSinceRef.current = null
        setLiveBadge('LIVE')
      } catch {
        // 取数失败：保留已有缓冲，若持续失败超阈值才降级 STALE（偶发抖动不闪烁徽章）
        if (liveFailSinceRef.current === null) liveFailSinceRef.current = Date.now()
        if (Date.now() - liveFailSinceRef.current > LIVE_STALE_AFTER_MS) setLiveBadge('STALE')
      }
    }

    void pollOnce()
    const id = setInterval(() => void pollOnce(), LIVE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [quote.symbol, liveActive])

  // 渲染管线：原始打印 → 聚合（可开关）→ 行级标注（过滤降权/大单分级/分离命中/tick方向）
  const rows = useMemo(
    () => annotateTapeRows(aggregateTapePrints(prints, cfg.aggregate), cfg),
    [prints, cfg],
  )
  const { avgVol, buyRatio } = useMemo(() => computeVisibleStats(rows), [rows])
  const maxSize = useMemo(() => Math.max(1, ...rows.map((r: TapeRowView) => r.size)), [rows])

  // Speed of Tape：帧到达驱动重渲染（500ms 节拍），render 时按当前时刻求滚动窗口速度
  const speed = computeTapeSpeed(speedSamples, Date.now())

  const motion = getEffectiveMotionTokens()
  const fmtQty = (n: number) => (cfg.compactVolume ? fmtVolume(n) : n.toLocaleString('en-US'))

  function toggleFreeze() {
    if (frozen) setPendingCount(0) // 解冻：丢弃积压计数，直接跳到实时流（v1 跳过不补渲染）
    setFrozen(!frozen)
  }

  const settingsValues = (config ?? {}) as Record<string, boolean | string | number>

  return (
    <PanelShell
      icon="receipt_long"
      title="逐笔成交 TAPE"
      hint={quote.symbol}
      headerExtra={
        <>
          {liveActive ? (
            <span
              className={`tape-source-badge is-${liveBadge.toLowerCase()} md-typescale-label-small`}
              role="status"
              aria-label={`数据源状态：${liveBadge === 'LIVE' ? 'LIVE 实盘 TDX 真分笔' : 'STALE 已收盘/暂时掉线，展示冻结分笔'}`}
            >
              {liveBadge}
            </span>
          ) : (
            <span
              className="tape-source-badge is-fixture md-typescale-label-small"
              role="status"
              aria-label="数据源状态：FIXTURE PLAYBACK"
            >
              FIXTURE
            </span>
          )}
          <span className="tape-imb md-typescale-label-small" aria-label="主动买卖占比">
            <span className="value-up">买 {(buyRatio * 100).toFixed(0)}%</span>
            {/* 买卖力量指示器（spec A 节 buySellStrengthIndicator）：渲染形式未文档化，
                推断为水平力量条——填充宽度=买方占比 */}
            <span className="tape-strength" aria-hidden="true">
              <span className="tape-strength-fill" style={{ width: `${(buyRatio * 100).toFixed(0)}%` }} />
            </span>
            <span className="value-down">卖 {((1 - buyRatio) * 100).toFixed(0)}%</span>
          </span>
          <button
            type="button"
            className={`panel-settings-btn no-drag${frozen ? ' active' : ''}`}
            aria-label={frozen ? `解冻 TAPE（${pendingCount} 笔待更新）` : '冻结 TAPE'}
            aria-pressed={frozen}
            title={frozen ? '解冻（冻结期间新增成交已跳过）' : '冻结数据流'}
            onClick={toggleFreeze}
            onMouseDown={(e: MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
          >
            <md-icon aria-hidden="true">{frozen ? 'play_arrow' : 'pause'}</md-icon>
            {frozen && pendingCount > 0 && (
              <span className="tape-freeze-badge num" aria-hidden="true">
                +{pendingCount}
              </span>
            )}
          </button>
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="TAPE 设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v: boolean) => !v)}
            onMouseDown={(e: MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <div className="settings-drawer-title md-typescale-label-large">TAPE 设置</div>
              <FieldSpecForm
                schema={TAPE_MAIN_SETTINGS}
                values={settingsValues}
                onChange={(next) => onConfigChange?.(next)}
              />
              {/* 官方约束（spec C 节）：分离打印过滤器仅在聚合关闭时生效——聚合开启时整体
                  置灰不可交互（fieldset disabled 原生禁用 + pointer-events 断言点，spec 验收#3） */}
              <fieldset
                className="tape-sep-fieldset"
                disabled={cfg.aggregate}
                title="官方约束：分离打印过滤器仅在聚合打印关闭时生效"
              >
                <legend className="md-typescale-label-small">
                  分离打印过滤{cfg.aggregate ? '（聚合开启时不可用）' : ''}
                </legend>
                <FieldSpecForm
                  schema={TAPE_SEP_SETTINGS}
                  values={settingsValues}
                  onChange={(next) => onConfigChange?.(next)}
                />
              </fieldset>
            </SettingsPopover>
          )}
        </>
      }
      onClose={onClose}
      bodyClassName="tape-body"
    >
      {cfg.showSpeed && (
        /* Speed of Tape（spec D 节）：原厂页面正文抓取失败，按推断实现为滚动窗口
           笔/秒 力度条 + 四级活跃度（平静/活跃/急速/爆发），窗口与阈值走 token */
        <div
          className={`tape-speed st-l${speed.level} md-typescale-label-small`}
          role="status"
          aria-label={`TAPE 速度 ${speed.perSec.toFixed(1)} 笔每秒，${TAPE_SPEED_LABELS[speed.level]}`}
        >
          <span className="tape-speed-name">速度</span>
          <span className="tape-speed-bar" aria-hidden="true">
            <span
              className="tape-speed-fill"
              style={{
                width: `${Math.min(100, (speed.perSec / TOKENS.tape.speedLevelThresholds[2]) * 100).toFixed(0)}%`,
              }}
            />
          </span>
          <span className="num">{speed.perSec.toFixed(1)} 笔/s</span>
          <span className="tape-speed-label">{TAPE_SPEED_LABELS[speed.level]}</span>
        </div>
      )}
      <div
        className={`tape-head md-typescale-label-small${cfg.showNotional ? ' has-notional' : ''}`}
        aria-hidden="true"
      >
        <span>时间</span>
        <span className="num">价格</span>
        <span className="num">手数</span>
        {cfg.showNotional && <span className="num">成交额</span>}
        <span className="tape-col-dir">方向</span>
      </div>
      <div
        className="tape-scroll"
        role="log"
        aria-label={`${quote.symbol} 逐笔成交`}
        style={
          {
            '--tape-row-h': `${cfg.rowHeight}px`,
            '--tape-flash-ms': `${motion.tradeFlashDecayMs}ms`,
            '--tape-dim-opacity': TOKENS.tape.filteredRowOpacity,
          } as CSSProperties
        }
      >
        {rows.map((r: TapeRowView) => {
          const buy = r.side === 'buy'
          // 实盘真分笔中性方向（TDX direction=0，无法判定主动方）：side 已按 tape-live.ts
          // 的回退规则摊平为 buy/sell（供聚合/买卖占比等既有逻辑消费），但行上单独叠加
          // is-neutral 视觉态还原"中性"语义——不冒犯涨跌色铁律（仍是 --term-up/--term-down
          // 的 is-buy/is-sell 底色，中性只降低方向箭头的确定性展示）。
          const rawDir = dirById.get(r.id)
          const neutral = rawDir === 0
          const w = `${Math.min(100, (r.size / maxSize) * 100)}%`
          const cls = [
            'tape-row',
            buy ? 'is-buy' : 'is-sell',
            neutral ? 'is-neutral' : '',
            r.magnitude > 0 ? `is-lg${r.magnitude}` : '',
            r.dimmed ? 'is-dim' : '',
            r.sepHit ? 'is-sep' : '',
            cfg.showNotional ? 'has-notional' : '',
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <div
              key={r.id}
              className={cls}
              role="row"
              title={r.count > 1 ? `聚合 ${r.count} 笔原始打印` : undefined}
            >
              <span className="tape-size-bar" style={{ width: w }} aria-hidden="true" />
              <span className="tape-time num md-typescale-label-small">{r.time}</span>
              <span className={`tape-price num ${buy ? 'value-up' : 'value-down'}`}>
                {/* tickDirection（spec A 节）：相对上一笔的 +/− UpTick/DownTick，联动配色 */}
                <span
                  className={`tape-tickdir ${r.tickDir > 0 ? 'value-up' : r.tickDir < 0 ? 'value-down' : 'is-flat'}`}
                  aria-hidden="true"
                >
                  {r.tickDir > 0 ? '+' : r.tickDir < 0 ? '−' : '·'}
                </span>
                {fmtPrice(r.price)}
              </span>
              <span className="tape-qty num">
                {fmtQty(r.size)}
                {r.count > 1 && <span className="tape-agg-count num">×{r.count}</span>}
              </span>
              {cfg.showNotional && (
                <span className="tape-notional num">{fmtVolume(Math.round(r.price * r.size))}</span>
              )}
              <span className="tape-dir" aria-label={neutral ? '中性（无法判定主动方）' : buy ? '主动买' : '主动卖'}>
                <md-icon aria-hidden="true">{neutral ? 'remove' : buy ? 'arrow_upward' : 'arrow_downward'}</md-icon>
              </span>
            </div>
          )
        })}
      </div>
      <div className="tape-foot md-typescale-label-small" aria-hidden="true">
        <span>
          窗口 {rows.length} 行{cfg.aggregate ? '（聚合）' : ''}
        </span>
        {/* Avg. Vol（spec A 节）：可见行窗口滚动平均（窗口大小未文档化，推断=当前可见行） */}
        <span>均量 {avgVol.toFixed(1)}</span>
        <span>大单 ≥ {cfg.largeThreshold} 手</span>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// settings 非空 → panel-registry.withSettingsProps 自动注入 config/onConfigChange（#19 机制），
// 注册表本身零改动。
export const TAPE_SPEC: PanelSpec<'tape'> = {
  type: 'tape',
  component: TapePanel,
  meta: {
    label: '逐笔成交 TAPE',
    icon: 'receipt_long',
    w: 2,
    h: 16,
    minW: 2,
    minH: 8,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['TAPE', 'TIME', 'TS'],
  quoteBound: true,
  multiInstance: true,
  settings: TAPE_SETTINGS,
}
