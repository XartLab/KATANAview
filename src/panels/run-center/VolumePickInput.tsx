// SPDX-License-Identifier: AGPL-3.0-only
import { SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useState } from 'react'
import type { EngineVolumesResult } from '@katanaview/market/wire/engine'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import { volumeCandidates, type VolumeDraft } from './exit-limits-model'

/** 一次最多列这么多个没挑的品种（依据：OKX 永续几百个，整份画进弹窗又长又卡；要别的就搜）。起步值。 */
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
  const [result, setResult] = useState<EngineVolumesResult | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const listId = useId()

  useEffect(() => {
    if (!value.on) return
    let live = true
    void store.volumes().then((next) => live && setResult(next))
    return () => {
      live = false
    }
  }, [value.on, attempt, store])

  const candidates = volumeCandidates(instruments, value.picked)
  const total = candidates.length
  const rows = result?.ok ? result.instruments.filter((row) => row.instrumentId.endsWith('-SWAP.OKX')) : []
  const volumes = new Map(rows.map((row) => [row.instrumentId, row.quoteVolume24h]))
  const typed = search.trim().toUpperCase()
  const others = rows
    .map((row) => row.instrumentId)
    .filter((id) => !candidates.includes(id) && id.includes(typed))
    .slice(0, SHOWN)
  const compact = new Intl.NumberFormat(i18n.locale, { notation: 'compact', maximumFractionDigits: 2 })
  const volumeText = (id: string) => {
    const volume = volumes.get(id)
    if (volume === undefined) return ''
    const shown = compact.format(Number(volume))
    return t`24 小时 ${shown} USDT`
  }
  const toggle = (id: string, checked: boolean) =>
    onChange({
      ...value,
      picked: checked ? [...value.picked, id] : value.picked.filter((item) => item !== id),
    })

  return (
    <div className="kc-run-field kc-run-volume">
      <Checkbox checked={value.on} onChange={(on) => onChange({ ...value, on })}>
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
          <SearchField
            label={t`搜索候选品种`}
            labels={{ clear: t`清空搜索` }}
            aria-controls={listId}
            value={search}
            onValueChange={setSearch}
          />
          <ul id={listId} className="kc-run-volume-list" aria-label={t`候选品种`}>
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
          {result && !result.ok && (
            <>
              <p className="kc-run-note-inline is-warn" role="alert">
                {result.kind === 'too_old'
                  ? t`引擎版本旧，读不到成交额。要用先升级引擎。`
                  : t`读不到成交额：${result.message}`}
              </p>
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
