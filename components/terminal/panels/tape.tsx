'use client'

// Smart Tape / 逐笔成交面板（issue #15 专业化，spec=docs/ux/atas-capture/smart-tape.md）
// Fixture symbols consume kd-feed; supported A-share/Crypto symbols consume the
// validated real orderflow adapter. Aggregation/filtering/rendering remain shared.
// The real source never falls back to fixture data.
// 涨跌色铁律：只用 --term-up/--term-down（CSS 类），本文件零硬编码颜色。

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { genTrades, inferTick, type TradePrint } from '@/lib/orderflow-data'
import { subscribeLane, type TapeFrame } from '@/lib/kd-feed'
import { getEffectiveMotionTokens, INTERACTION_TOKENS } from '@/lib/interactionTokens'
import {
  aggregateTapePrints,
  annotateTapeRows,
  computeTapeSpeed,
  computeVisibleStats,
  formatTapeTime,
  pushSpeedSample,
  readTapeConfig,
  TAPE_SPEED_LABELS,
  type TapeSpeedSample,
} from '@/lib/smart-tape'
import { TerminalStatus } from '../terminal-status'
import { useOrderflowTrades } from '@/lib/orderflow-live'
import { PanelShell } from '../panel-shell'
import { FieldSpecForm, SettingsPopover } from '../settings-drawer'
import type { FieldSpec, PanelSpec } from '@/lib/panel-spec'

const TOKENS = INTERACTION_TOKENS
// ring buffer 封顶：保留的逐笔原始打印上限（#10 尾巴迁移：原本地常量 MAX_ROWS=44 → token）
const MAX_ROWS = TOKENS.visibility.maxTapeRows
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
  { key: 'showMilliseconds', label: '时间显示毫秒', kind: 'boolean', default: false },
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
  const liveTrades = useOrderflowTrades(quote.symbol)
  const liveActive = liveTrades.source !== null
  const tick = inferTick(quote.price)
  const symRef = useRef(quote.symbol)
  const [prints, setPrints] = useState<TradePrint[]>(() =>
    liveActive ? [] : genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse(),
  )

  // Speed of Tape 采样缓冲（ring buffer 封顶见 pushSpeedSample）；冻结期间继续采样——
  // 速度指示反映市场本身的节奏，与显示是否冻结无关。
  const [speedSamples, setSpeedSamples] = useState<TapeSpeedSample[]>([])

  // 设置抽屉（#19 机制）
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [dirById, setDirById] = useState<Map<number, 1 | -1 | 0>>(new Map())
  const liveTradeIdsRef = useRef<Set<number>>(new Set())
  const [frozen, setFrozen] = useState(false)
  const frozenRef = useRef(false)
  useEffect(() => {
    frozenRef.current = frozen
  }, [frozen])
  const [pendingCount, setPendingCount] = useState(0)

  // Reset the ring when the instrument changes. Real symbols start empty until
  // their provider emits data; this prevents a false fixture first frame.
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      const next = liveActive
        ? []
        : genTrades(quote.symbol + ':tape', quote.price, tick, 0, MAX_ROWS, 0).reverse()
      setPrints(next)
      setSpeedSamples([])
      setPendingCount(0)
      liveTradeIdsRef.current.clear()
      setDirById(new Map())
    }
  }, [quote.symbol, quote.price, tick, liveActive])


  // Fixture/replay lane，仅在非实时标的消费；真实适配器状态（含 ERROR/STALE）不混入 kd-feed。
  useEffect(() => {
    if (liveActive) return
    const unsub = subscribeLane(quote.symbol, 'tape', (frame) => {
      const f = frame as TapeFrame
      if (f.prints.length === 0) return
      setSpeedSamples((s) =>
        pushSpeedSample(s, { t: Date.now(), n: f.prints.length }),
      )
      if (frozenRef.current) {
        // 冻结态：只计数不渲染（spec 状态模型 frozen：角标小计待更新笔数）
        setPendingCount((c) => c + f.prints.length)
        return
      }
      setPrints((prev) => [...f.prints.slice().reverse(), ...prev].slice(0, MAX_ROWS))
    })
    return unsub
  }, [quote.symbol, liveActive])
  // Real symbols are fed by the shared adapter store. No fixture frame is
  // consumed while a real provider is selected, including ERROR/STALE states.
  useEffect(() => {
    const previousIds = liveTradeIdsRef.current
    const nextTrades = liveTrades.trades
    const nextIds = new Set(nextTrades.map((trade) => trade.id))
    let newCount = 0
    for (const trade of nextTrades) {
      if (!previousIds.has(trade.id)) newCount += 1
    }
    liveTradeIdsRef.current = nextIds
    queueMicrotask(() => {
      setDirById((previous) => {
        const next = new Map(previous)
        for (const trade of nextTrades) {
          if (trade.direction !== undefined) next.set(trade.id, trade.direction)
        }
        return next
      })
    })
    if (newCount > 0) {
      queueMicrotask(() => {
        setSpeedSamples((samples) => pushSpeedSample(samples, { t: Date.now(), n: newCount }))
      })
    }
    if (frozenRef.current) {
      if (newCount > 0) {
        queueMicrotask(() => setPendingCount((count) => count + newCount))
      }
      return
    }
    queueMicrotask(() => setPrints(nextTrades))
  }, [liveActive, liveTrades.trades])


  // 渲染管线：原始打印 → 聚合（可开关）→ 行级标注（过滤降权/大单分级/分离命中/tick方向）
  const rows = useMemo(
    () => annotateTapeRows(aggregateTapePrints(prints, cfg.aggregate), cfg),
    [prints, cfg],
  )

  // 滚动锚定：新成交插在列表顶部，若不补偿，用户回溯时视口里的内容会被不断往下推。
  // 实测（真实 OS 滚轮，2026-09-17）：手离开鼠标后 scrollTop 3 秒内 184 → 162 → 140 → 118 自行漂移。
  // 规则：用户不在顶部（scrollTop > 0，即处于回溯态）时，插入新行的同时把 scrollTop 加上新增高度，
  // 保持视口内容不动；回到顶部则恢复跟随最新。
  const tapeScrollRef = useRef<HTMLDivElement>(null)
  const tapeAnchorRef = useRef<{ top: number; height: number } | null>(null)

  const rememberTapeScroll = useCallback(() => {
    const el = tapeScrollRef.current
    if (!el) return
    tapeAnchorRef.current = { top: el.scrollTop, height: el.scrollHeight }
  }, [])

  useLayoutEffect(() => {
    const el = tapeScrollRef.current
    if (!el) return
    const prev = tapeAnchorRef.current
    tapeAnchorRef.current = { top: el.scrollTop, height: el.scrollHeight }
    if (!prev || prev.top <= 0) return // 顶部 = 跟随最新，不补偿
    const grew = el.scrollHeight - prev.height
    if (grew <= 0) return
    el.scrollTop = prev.top + grew
    tapeAnchorRef.current = { top: el.scrollTop, height: el.scrollHeight }
  }, [rows])
  const { avgVol, buyRatio } = useMemo(() => computeVisibleStats(rows), [rows])
  const maxSize = useMemo(() => Math.max(1, ...rows.map((r) => r.size)), [rows])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  const speed = computeTapeSpeed(speedSamples, now)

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
      metadata={<span className="panel-header-instrument num">{quote.symbol}</span>}
      status={
        liveActive ? (
          <TerminalStatus
            status={liveTrades.status}
            detail={liveTrades.source ?? 'REAL PROVIDER'}
            title={liveTrades.error?.message}
          />
        ) : (
          <TerminalStatus status="FIXTURE" label="FIXTURE PLAYBACK" />
        )
      }
      toolbar={
        <>
          <span className="tape-imb md-typescale-label-small" aria-label="主动买卖占比">
            <span className="value-up">买 {(buyRatio * 100).toFixed(0)}%</span>
            <span className="tape-strength" aria-hidden="true">
              <span className="tape-strength-fill" style={{ width: `${(buyRatio * 100).toFixed(0)}%` }} />
            </span>
            <span className="value-down">卖 {((1 - buyRatio) * 100).toFixed(0)}%</span>
          </span>
          <span aria-hidden="true" className="panel-toolbar-divider" />
          <button
            type="button"
            className={`panel-settings-btn no-drag${frozen ? ' active' : ''}`}
            aria-label={frozen ? `解冻 TAPE（${pendingCount} 笔待更新）` : '冻结 TAPE'}
            aria-pressed={frozen}
            title={frozen ? '解冻（冻结期间新增成交已跳过）' : '冻结数据流'}
            onClick={toggleFreeze}
            onMouseDown={(e) => e.stopPropagation()}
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
            onClick={() => setSettingsOpen((v) => !v)}
            onMouseDown={(e) => e.stopPropagation()}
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
              {/* 官方约束：分离打印过滤器仅在聚合打印关闭时生效。 */}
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
      density="compact"
    >
      {liveActive && liveTrades.status !== 'LIVE' && (
        <div
          className={`tape-state-message is-${liveTrades.status.toLowerCase()} md-typescale-label-small`}
          role={liveTrades.status === 'ERROR' ? 'alert' : 'status'}
        >
          SOURCE {liveTrades.source ?? 'REAL PROVIDER'} · STATUS {liveTrades.status}
          {liveTrades.error ? ` · ${liveTrades.error.message}` : ''}
        </div>
      )}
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
        ref={tapeScrollRef}
        onScroll={rememberTapeScroll}
        className="tape-scroll"
        role="log"
        aria-label={`${quote.symbol} 逐笔成交`}
        style={
          {
            '--tape-row-h': `${cfg.rowHeight}px`,
            '--tape-flash-ms': `${motion.tradeFlashDecayMs}ms`,
            '--tape-dim-opacity': TOKENS.tape.filteredRowOpacity,
          } as React.CSSProperties
        }
      >
        {liveActive && rows.length === 0 && (
          <div className="tape-empty md-typescale-body-small" role="status">
            NO REAL DATA — {liveTrades.status}
            {liveTrades.error ? ` · ${liveTrades.error.message}` : ''}
          </div>
        )}
        {rows.map((r) => {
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
              <span className="tape-time num md-typescale-label-small">
                {formatTapeTime(r.time, r.eventTime, cfg.showMilliseconds)}
              </span>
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
