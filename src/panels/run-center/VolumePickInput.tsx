// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { ENGINE_STALE_MS, engineFresh, type EngineVolumesResult } from '@katanaview/market/wire/engine'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { FEED_STALE_MS } from '../../connections/sources/feed-health'
import { symbolRef } from '../kit/engine-symbol'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import { volumeCandidates, volumeRows, type VolumeDraft } from './exit-limits-model'

/** 未选品种只列前几项，其余可以检索。 */
const SHOWN = 20

/**
 * 按成交额挑品种（k-atana volume_top）：默认关。打开后勾候选、填前几名，"N:品种,…" 由界面拼，人不用手打。
 * 品种和 24 小时成交额按引擎给的顺序摆（market.volumes）；名次怎么排、什么时候换由引擎定。
 */
export function VolumePickInput({
  store,
  instruments,
  value,
  error,
  onChange,
}: {
  store: EngineStore
  /** 实例自己的品种：一定在候选里。 */
  instruments: readonly string[]
  value: VolumeDraft
  error: string | undefined
  onChange: (value: VolumeDraft) => void
}) {
  const { t, i18n } = useLingui()
  const directory = useDirectoryView().byRef
  const [result, setResult] = useState<EngineVolumesResult | 'expired' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!value.on) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const scope = () => {
      const view = store.get().view
      if (!view?.snapshot || view.protocolMismatch || !engineFresh(view, Date.now())) return null
      const { engine, account } = view.snapshot
      return JSON.stringify([view.url, engine.node, engine.exec, engine.venue, account.accountId])
    }
    const initial = scope()
    // 引擎不带交易所采集时刻。请求发出至今超过行情静默线，就不再显示上次读到的金额。
    const expires = Date.now() + FEED_STALE_MS
    const invalidate = () => {
      if (!live) return
      clearTimeout(timer)
      if (!initial || scope() !== initial || Date.now() >= expires) {
        live = false
        setResult('expired')
        return
      }
      const received = store.get().view?.receivedAt
      if (received != null)
        timer = setTimeout(invalidate, Math.max(1, Math.min(expires, received + ENGINE_STALE_MS + 1) - Date.now()))
    }
    const release = store.subscribe(invalidate)
    invalidate()
    if (live)
      void store.volumes().then((next) => {
        invalidate()
        if (live) setResult(next)
      })
    return () => {
      live = false
      clearTimeout(timer)
      release()
    }
  }, [value.on, attempt, store])

  const candidates = volumeCandidates(instruments, value.picked)
  const total = candidates.length
  const rows = result !== 'expired' && result?.ok ? volumeRows(result.instruments, candidates, directory) : []
  const volumes = new Map(rows.map((row) => [row.ref, row]))
  const selected = new Set(candidates.map(symbolRef))
  const typed = search.trim().toUpperCase()
  const others = rows
    .filter((row) => !selected.has(row.ref) && row.id.toUpperCase().includes(typed))
    .map((row) => row.id)
    .slice(0, SHOWN)
  const compact = new Intl.NumberFormat(i18n.locale, { notation: 'compact', maximumFractionDigits: 2 })
  const volumeText = (id: string) => {
    const volume = volumes.get(symbolRef(id))
    if (volume === undefined) return ''
    const shown = compact.format(volume.amount)
    const quote = volume.quote
    return t`24 小时 ${shown} ${quote}`
  }
  const toggle = (id: string, checked: boolean) =>
    onChange({
      ...value,
      picked: checked ? [...value.picked, id] : value.picked.filter((item) => symbolRef(item) !== symbolRef(id)),
    })

  return (
    <div className="kc-run-field kc-run-volume">
      <Checkbox
        checked={value.on}
        onChange={(on) => {
          setResult(null)
          onChange({ ...value, on })
        }}
      >
        {t`按成交额挑品种`}
      </Checkbox>
      {value.on && (
        <>
          <p className="kc-run-field-help">
            {t`只有实例的品种在候选里成交额排进前几名时才开新仓；跌出去只是不开新的，平仓和止损照常。名次按前天（UTC）一天的成交额排，取不到就不开仓。下面列的是最近 24 小时成交额，只用来挑候选。`}
          </p>
          <label>
            <span>{t`只在前几名开新仓`}</span>
            <TextInput
              aria-label={t`只在前几名开新仓`}
              aria-invalid={error ? true : undefined}
              inputMode="numeric"
              autoComplete="off"
              value={value.count}
              onChange={(event) => onChange({ ...value, count: event.target.value })}
            />
          </label>
          {error && (
            <p className="kc-run-field-error" role="alert">
              {error}
            </p>
          )}
          <p className="kc-run-field-help">{t`候选 ${total} 个`}</p>
          <TextInput
            aria-label={t`搜索候选品种`}
            placeholder={t`搜索候选品种`}
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ul className="kc-run-volume-list" aria-label={t`候选品种`}>
            {[...candidates, ...others].map((id) => {
              const own = instruments.includes(id)
              return (
                <li key={id}>
                  <Checkbox
                    checked={candidates.includes(id)}
                    disabled={own}
                    onChange={(checked) => toggle(id, checked)}
                  >
                    {own ? t`${id}（本实例）` : id}
                  </Checkbox>
                  <span className="kc-run-range">{volumeText(id)}</span>
                </li>
              )
            })}
          </ul>
          {result === null && <p className="kc-run-field-help">{t`正在读引擎的成交额…`}</p>}
          {result && (
            <>
              {result === 'expired' ? (
                <p className="kc-run-note-inline is-warn" role="alert">{t`引擎行情已过期或切换账户，请重新读取。`}</p>
              ) : !result.ok ? (
                <p className="kc-run-note-inline is-warn" role="alert">
                  {result.kind === 'too_old'
                    ? t`引擎版本旧，读不到成交额。要用先升级引擎。`
                    : t`读不到成交额：${result.message}`}
                </p>
              ) : !rows.length ? (
                <p role="status">{t`没有同场所、同产品和同报价币的有效成交额。`}</p>
              ) : null}
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  setResult(null)
                  setAttempt((count) => count + 1)
                }}
              >
                {t`重新读取`}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  )
}
