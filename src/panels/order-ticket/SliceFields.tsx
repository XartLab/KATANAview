// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, type SliceMethod } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { Select } from '../../ui/Select'
import { StepField } from './StepField'
import { conditions, methodNames, newMethod, offsets, speeds, type Trigger } from './slice-method'

type Props = {
  method: SliceMethod | null
  change: (next: SliceMethod | null) => void
  noChase?: boolean
  step: string
  tick: string
  base: string
  last: string | null
}

function choice<K extends string>(
  label: string,
  names: Record<K, string>,
  value: K,
  change: (next: K) => void,
  disabled?: ReadonlySet<string>,
) {
  const keys = Object.keys(names) as K[]
  return (
    <div className="kc-ot-tif">
      <span className="kc-ot-label">{label}</span>
      <Select
        label={label}
        value={value}
        options={keys.map((key) => [key, names[key]] as const)}
        disabledOptions={disabled}
        onValue={(next) => {
          const key = keys.find((id) => id === next)
          if (key && key !== value) change(key)
        }}
      />
    </div>
  )
}

export function SliceFields({ method, change, noChase, step, tick, base, last }: Props) {
  const { t } = useLingui()
  const names = methodNames()
  if (noChase) names.chase = t`追单（仅期货和永续）`
  const field = (
    label: string,
    value: string | undefined,
    onValue: (v: string) => void,
    increment: string,
    start: string | null = '0',
  ) => (
    <div className="kc-ot-block">
      <span className="kc-ot-label">{label}</span>
      <StepField label={label} value={value ?? ''} onValue={onValue} step={increment} base={start} />
    </div>
  )
  const fields = (m: SliceMethod) => {
    switch (m.kind) {
      case 'twap': {
        const { kind, szLimit, pxLimit, timeInterval } = m
        const common = { kind, szLimit, pxLimit, timeInterval }
        return (
          <>
            {field(t`平均每笔数量（${base}）`, szLimit, (szLimit) => change({ ...m, szLimit }), step)}
            {field(t`限价`, pxLimit, (pxLimit) => change({ ...m, pxLimit }), tick, last)}
            {field(t`间隔（秒）`, timeInterval, (timeInterval) => change({ ...m, timeInterval }), '1')}
            {choice(t`浮动方式`, { spread: t`固定价差`, ratio: t`比例` }, 'pxVar' in m ? 'ratio' : 'spread', (mode) =>
              change(mode === 'ratio' ? { ...common, pxVar: '' } : { ...common, pxSpread: '' }),
            )}
            {'pxVar' in m
              ? field(t`浮动比例（0.0001 至 0.01）`, m.pxVar, (pxVar) => change({ ...common, pxVar }), '0.0001')
              : field(t`浮动价差`, m.pxSpread, (pxSpread) => change({ ...common, pxSpread }), tick)}
          </>
        )
      }
      case 'smart_iceberg': {
        const minimum = parseDec(m.szLimit)
        const lot = parseDec(step)
        const trigger = m.triggerParams?.[0]
        const setTrigger = (next: Trigger) => change({ ...m, triggerParams: [next] })
        return (
          <>
            {field(t`每笔最少数量（${base}）`, m.szLimit, (szLimit) => change({ ...m, szLimit }), step)}
            {minimum?.gt(0) && lot?.gt(0) && !minimum.mod(lot).isZero() && (
              <p role="alert">{t`每笔最少数量须为数量步长 ${step} 的整数倍`}</p>
            )}
            {field(t`限价单笔数`, m.lmtOrderNumber, (lmtOrderNumber) => change({ ...m, lmtOrderNumber }), '1')}
            {choice(t`成交偏好`, speeds(), m.aggressiveness, (aggressiveness) => change({ ...m, aggressiveness }))}
            <details>
              <summary>{t`更多`}</summary>
              {field(
                t`限价（选填）`,
                m.pxLimit,
                (pxLimit) => change({ ...m, pxLimit: pxLimit || undefined }),
                tick,
                last,
              )}
              {choice(
                t`启动条件`,
                { instant: t`立即`, price: t`指定价格`, rsi: t`RSI 指标` },
                trigger?.triggerStrategy ?? 'instant',
                (triggerStrategy) =>
                  setTrigger(
                    triggerStrategy === 'rsi'
                      ? {
                          triggerAction: 'start',
                          triggerStrategy,
                          triggerCond: 'cross',
                          timeframe: '3m',
                          timePeriod: '14',
                        }
                      : { triggerAction: 'start', triggerStrategy },
                  ),
              )}
              {trigger?.triggerStrategy === 'price' &&
                field(t`触发价`, trigger.triggerPx, (triggerPx) => setTrigger({ ...trigger, triggerPx }), tick, last)}
              {trigger?.triggerStrategy === 'rsi' && (
                <>
                  {choice(
                    t`K 线周期`,
                    { '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1H': '1H', '4H': '4H', '1D': '1D' },
                    trigger.timeframe ?? '3m',
                    (timeframe) => setTrigger({ ...trigger, timeframe }),
                  )}
                  {choice(t`RSI（14）`, conditions(), trigger.triggerCond ?? 'cross', (triggerCond) =>
                    setTrigger({ ...trigger, triggerCond }),
                  )}
                  {field(t`阈值（1 至 100）`, trigger.thold, (thold) => setTrigger({ ...trigger, thold }), '1')}
                </>
              )}
            </details>
          </>
        )
      }
      case 'chase': {
        const units = { distance: t`价差`, ratio: t`比例（0.1 表示 10%）` }
        return (
          <>
            <p className="kc-ot-hint">{t`只挂单，跟随买一或卖一，不能手动改价。`}</p>
            <details>
              <summary>{t`更多`}</summary>
              {choice(t`偏移方式`, units, m.chaseType ?? 'distance', (chaseType) =>
                change({ ...m, chaseType, chaseVal: undefined }),
              )}
              {field(
                t`偏移量（默认 0）`,
                m.chaseVal,
                (chaseVal) => change({ ...m, chaseVal: chaseVal || undefined }),
                m.chaseType === 'ratio' ? '0.01' : tick,
              )}
              {choice(t`最大追价`, { none: t`不设置`, ...units }, m.maxChaseType ?? 'none', (mode) =>
                change({ ...m, maxChaseType: mode === 'none' ? undefined : mode, maxChaseVal: undefined }),
              )}
              {m.maxChaseType &&
                field(
                  t`最大追价幅度`,
                  m.maxChaseVal,
                  (maxChaseVal) => change({ ...m, maxChaseVal }),
                  m.maxChaseType === 'ratio' ? '0.01' : tick,
                )}
            </details>
          </>
        )
      }
      case 'pullback':
      case 'close_chase':
        return (
          <>
            {choice(t`偏移方式`, offsets(), m.offsetMode, (offsetMode) => change({ ...m, offsetMode, offset: '' }))}
            {field(t`偏移量`, m.offset, (offset) => change({ ...m, offset }), m.offsetMode === 'price' ? tick : '1')}
          </>
        )
    }
  }
  return (
    <div className="kc-ot-block">
      {choice(
        t`单型`,
        { regular: t`普通委托`, ...names },
        method?.kind ?? 'regular',
        (kind) => change(kind === 'regular' ? null : newMethod(kind)),
        noChase ? new Set(['chase']) : undefined,
      )}
      {method && (
        <div key={method.kind} className="kc-ot-block">
          {fields(method)}
        </div>
      )}
    </div>
  )
}
