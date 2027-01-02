// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../ui/Button'
import { Led } from '../../../ui/Led'
import type { SearchMarket } from '../../kit/symbol/search-market'
import { missingNeeds, type DataHave } from '../data-needs'
import { needOf } from './indicator-needs'
import { indicatorDef, needName, presetsFor, type IndicatorPreset } from './indicators'

/** 常用组合：一套内置指标一次加上；数据源给不了要的数据就写明缺什么、不让加（#1653）。 */
export function IndicatorPresets({
  market,
  onAddPreset,
  have,
  onConnect,
}: {
  market: SearchMarket
  onAddPreset: (preset: IndicatorPreset) => void
  /** 当前品种的数据源能给什么数据；没有数据源（没选品种、没连上）是 null。 */
  have: DataHave | null
  onConnect: () => void
}) {
  const { t, i18n } = useLingui()
  const [flowOpen, setFlowOpen] = useState(false)
  const { shown: presets, folded } = presetsFor(market)
  const card = (preset: IndicatorPreset, index: number) => {
    const items = preset.refs.flatMap((ref) => indicatorDef(ref) ?? [])
    const needs = [...new Set(items.flatMap((item) => needOf(item) ?? []))]
    const missing = missingNeeds(needs, have)
    const list = (parts: readonly string[]) =>
      new Intl.ListFormat(i18n.locale, { style: 'narrow', type: 'conjunction' }).format(parts)
    // 缺的数据写在卡片上：数据源有就写「有」，没有就禁用「全部添加」，指到连接窗；不让人加一套永远空着的指标（#1653）
    const lack = missing.length
      ? have
        ? t`要${list(missing.map(needName))}，当前数据源没有`
        : t`要${list(missing.map(needName))}，还没有连接数据源`
      : null
    return (
      <article className="kc-ib-preset" key={preset.id}>
        <span className="kc-ib-preset-tag">SET {String(index + 1).padStart(2, '0')}</span>
        <h4>{preset.title}</h4>
        <p>{preset.purpose}</p>
        <div className="kc-ib-preset-items">
          {items.map((item) => (
            <span key={item.ref}>{item.name}</span>
          ))}
        </div>
        <footer>
          <span className="kc-ib-preset-need" role={lack ? 'status' : undefined}>
            <Led
              state={needs.length > 0 && !lack ? 'on' : undefined}
              label={lack ?? (needs.length ? t`${list(needs.map(needName))}数据，当前数据源有` : t`只需 K 线`)}
            />
            {lack ?? (needs.length ? t`需${needs.map(needName).join(' · ')} · 当前数据源有` : t`只需 K 线`)}
          </span>
          <span className="kc-ib-preset-acts">
            {lack && (
              <Button size="sm" variant="link" onClick={onConnect}>
                <Trans>去连接</Trans>
              </Button>
            )}
            <Button size="sm" disabled={lack !== null} title={lack ?? undefined} onClick={() => onAddPreset(preset)}>
              <Plus />
              <Trans>全部添加</Trans>
            </Button>
          </span>
        </footer>
      </article>
    )
  }
  return (
    <>
      <div className="k-label kc-ib-head">
        <Trans>常用组合</Trans>
        <span>{presets.length}</span>
      </div>
      <div className="kc-ib-presets">{presets.map((preset, index) => card(preset, index))}</div>
      {folded.length > 0 && (
        <>
          <button
            type="button"
            className="kc-ib-fold"
            aria-expanded={flowOpen}
            onClick={() => setFlowOpen((open) => !open)}
          >
            <ChevronRight aria-hidden />
            <Trans>订单流组合（要逐笔）</Trans>
            <span>{folded.length}</span>
          </button>
          {flowOpen && (
            <div className="kc-ib-presets">{folded.map((preset, index) => card(preset, presets.length + index))}</div>
          )}
        </>
      )}
    </>
  )
}
