// SPDX-License-Identifier: AGPL-3.0-only
import {
  FEAR_GREED_FULL_SAMPLE,
  FEAR_GREED_KEYS,
  FEAR_GREED_LOOKBACK,
  FEAR_GREED_MIN_PARTS,
  FEAR_GREED_MIN_SAMPLE,
  FEAR_GREED_UNITS,
  FEAR_GREED_WINDOW,
  fearGreedBack,
  fearGreedSeries,
  type FearGreedDay,
  type FearGreedInputRow,
  type FearGreedKey,
  type FearGreedPart,
} from '@katanaview/market/cn-fear-greed'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import type { TableData } from '../table-rows'
import { FearGreedTrend } from './FearGreedTrend'

// 恐贪指数的一格（#2679，复盘吧 Z23 / Z65）：大读数加五档条、昨日 / 一周前 / 一月前对照、逐日走势、成分拆解。
// 读数由市场包的 fearGreedSeries 现算（成分对自身近一年的分位、等权合成），输入是情绪走势 cn.sentimentHistory 的行；
// 定义里给的表已按交易日截到那一天（服务按 date 取），这里另按 asOf 再截一次（PIT，单测在市场包）。
// 版式靠容器查询：宽格里读数与对照并排，窄格（约 520px）上下排、拆解收成三列；读数始终在最上面。

const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

const fixed = (value: number, digits: number) => value.toFixed(digits)

/**
 * 取数的 query 把单位是「%」的列换成了小数（functions.ts，字段说明的单位随之写成 ratio）；这里按字段说明换回百分数，
 * 跟市场包与数据集的口径一致（62.5 就是 62.5%）。分位本身不受单位影响，只为原始值写对。
 */
function wireRows(data: TableData): FearGreedInputRow[] {
  const ratio = new Set((data.fields ?? []).filter((field) => field.unit === 'ratio').map((field) => field.name))
  if (ratio.size === 0) return data.rows as unknown as FearGreedInputRow[]
  return data.rows.map((row) => {
    const out: Record<string, unknown> = { ...row }
    for (const name of ratio) if (typeof out[name] === 'number') out[name] = (out[name] as number) * 100
    return out as unknown as FearGreedInputRow
  })
}

/** 成分原始值的写法：百分数带 %，倍数带 ×，家数取整；昨日涨停表现与涨停减跌停带正负号。 */
function rawText(key: FearGreedKey, value: number | null): string {
  if (value === null) return '—'
  const signed = key === 'premium' || key === 'netLimit'
  const sign = signed && value > 0 ? '+' : ''
  const unit = FEAR_GREED_UNITS[key]
  if (unit === 'percent') return `${sign}${fixed(value, key === 'premium' ? 2 : 1)}%`
  if (unit === 'ratio') return `${fixed(value, 2)}×`
  return `${sign}${Math.round(value).toLocaleString('en-US')}`
}

export function FearGreedBoardView({
  data,
  asOf,
  onPick,
}: {
  data: TableData
  asOf: string | null
  onPick?: (date: string) => void
}) {
  const { t } = useLingui()
  const series = useMemo(() => fearGreedSeries(wireRows(data), { asOf }), [data, asOf])
  const bands = [t`极度恐慌`, t`恐慌`, t`中性`, t`贪婪`, t`极度贪婪`]
  const names: Record<FearGreedKey, string> = {
    breadth: t`上涨比例`,
    volume: t`量能`,
    newHigh: t`百日新高`,
    netLimit: t`涨停减跌停`,
    sealRate: t`封板率`,
    streak: t`连板高度`,
    premium: t`昨日涨停表现`,
  }
  const hints: Record<FearGreedKey, string> = {
    breadth: t`上涨家数占全市场的比例`,
    volume: t`两市成交额 ÷ 近 20 个交易日均额`,
    newHigh: t`收盘创 100 日新高的家数（数据里没有新低）`,
    netLimit: t`涨停家数减跌停家数`,
    sealRate: t`涨停封住的比例，炸板越多越低`,
    streak: t`当天最高连板数`,
    premium: t`昨天涨停的票今天的平均涨幅`,
  }
  const gapText = (part: FearGreedPart) =>
    part.gap?.kind === 'thinSample' ? t`样本不足（${part.sample} 日，至少 ${FEAR_GREED_MIN_SAMPLE} 日）` : t`当天没有数`
  const sampleNote = (day: FearGreedDay) =>
    day.sample !== null && day.sample < FEAR_GREED_FULL_SAMPLE ? t`校准样本不足（${day.sample} 日）` : null

  if (data.reason) {
    return (
      <div className="kc-an-fg is-empty">
        <p className="kc-an-fg-empty">
          <ReasonText reason={data.reason} />
        </p>
      </div>
    )
  }
  const today = series.at(-1)
  if (!today) {
    return (
      <div className="kc-an-fg is-empty">
        <p className="kc-an-fg-empty">{t`情绪走势的存档里还没有这一天及以前的数据，算不了恐贪读数。`}</p>
      </div>
    )
  }

  const scoreText = (day: FearGreedDay | undefined) => (day?.score == null ? '—' : String(Math.round(day.score)))
  const compare = [
    { id: 'day', label: t`昨日`, day: fearGreedBack(series, FEAR_GREED_LOOKBACK.day) },
    { id: 'week', label: t`一周前`, day: fearGreedBack(series, FEAR_GREED_LOOKBACK.week) },
    { id: 'month', label: t`一月前`, day: fearGreedBack(series, FEAR_GREED_LOOKBACK.month) },
  ]
  const used = today.parts.filter((part) => part.contribution !== null)
  const drivers = (sign: 1 | -1) =>
    used
      .filter((part) => part.contribution! * sign > 0.5)
      .sort((a, b) => (b.contribution! - a.contribution!) * sign)
      .slice(0, 3)
      .map((part) => names[part.key])
  const toFear = drivers(-1)
  const toGreed = drivers(1)
  const note = sampleNote(today)
  const tip = (day: FearGreedDay) => (
    <>
      <div className="kc-an-fg-tip-head">
        <span>{day.date}</span>
        <b data-band={day.band ?? undefined}>{scoreText(day)}</b>
        <span>{day.band === null ? t`没有读数` : bands[day.band]}</span>
      </div>
      {sampleNote(day) && <div className="kc-an-fg-tip-warn">{sampleNote(day)}</div>}
      <dl className="kc-an-fg-tip-parts">
        {day.parts.map((part) => (
          <div key={part.key}>
            <dt>{names[part.key]}</dt>
            <dd data-tone={tone(part.contribution)}>{part.percentile === null ? '—' : Math.round(part.percentile)}</dd>
          </div>
        ))}
      </dl>
    </>
  )

  return (
    <div className="kc-an-fg">
      {/* 定时刷新失败时 query 留着上一次的表并带 stale（决策记录 0037）：照表格与仪表的做法，顶上写「停在 14:32 · 原因」，不让读数看着像还在更新。 */}
      {data.stale && <StaleNote className="is-inline" at={data.stale.at} reason={data.stale.reason} />}
      <div className="kc-an-fg-body">
        <div className="kc-an-fg-top">
          <section className="kc-an-fg-reading" aria-label={t`恐贪读数`}>
            <div className="kc-an-fg-head">
              <b
                className="kc-an-fg-score"
                data-band={today.band ?? undefined}
                title={
                  today.score === null
                    ? t`进合成的成分只有 ${today.included} 个（至少 ${FEAR_GREED_MIN_PARTS} 个）`
                    : undefined
                }
              >
                {scoreText(today)}
              </b>
              <div className="kc-an-fg-level">
                <span className="kc-an-fg-band-name" data-band={today.band ?? undefined}>
                  {today.band === null ? t`没有读数` : bands[today.band]}
                </span>
                <span className="kc-an-fg-date">{today.date}</span>
              </div>
            </div>
            <div className="kc-an-fg-scale" aria-hidden="true">
              {bands.map((name, band) => (
                <span key={name} data-band={band} data-current={band === today.band ? 'true' : undefined} />
              ))}
              {compare.map(
                ({ id, day }) =>
                  day?.score != null && (
                    <i key={id} className="kc-an-fg-ghost" data-ago={id} style={{ left: `${day.score}%` }} />
                  ),
              )}
              {today.score !== null && <i className="kc-an-fg-marker" style={{ left: `${today.score}%` }} />}
            </div>
            <div className="kc-an-fg-scale-names" aria-hidden="true">
              {bands.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
            <p className="kc-an-fg-basis">
              {today.score === null
                ? t`进合成的成分只有 ${today.included} 个（至少 ${FEAR_GREED_MIN_PARTS} 个），这一天不出读数。`
                : t`${today.included} 项成分各按近 ${FEAR_GREED_WINDOW} 个交易日的分位等权合成`}
              {note && <span className="kc-an-fg-warn"> · {note}</span>}
            </p>
          </section>
          <dl className="kc-an-fg-compare" aria-label={t`对照`}>
            {compare.map(({ id, label, day }) => {
              const delta =
                day?.score != null && today.score !== null ? Math.round(today.score) - Math.round(day.score) : null
              return (
                <div key={id} data-ago={id}>
                  <dt>{label}</dt>
                  <dd>
                    <b data-band={day?.band ?? undefined} title={day ? day.date : t`走势里没有这一天`}>
                      {scoreText(day)}
                    </b>
                    <span className="kc-an-fg-compare-band">{day?.band == null ? '' : bands[day.band]}</span>
                  </dd>
                  <dd className="kc-an-fg-delta" data-tone={tone(delta)}>
                    {!day
                      ? t`走势不够长`
                      : day.score === null
                        ? t`${day.date.slice(5)} 没有读数`
                        : delta === null
                          ? ''
                          : delta > 0
                            ? t`今天高 ${delta}`
                            : delta < 0
                              ? t`今天低 ${-delta}`
                              : t`今天持平`}
                  </dd>
                </div>
              )
            })}
          </dl>
        </div>

        <section className="kc-an-fg-section is-trend" aria-label={t`逐日走势`}>
          <h4 className="kc-an-fg-title">
            {t`逐日走势`}
            <span className="kc-an-fg-title-note">
              {t`近 ${series.length} 个交易日 · 虚线表示校准样本不足 · 点一天翻到那天`}
            </span>
          </h4>
          {series.some((day) => day.score !== null) ? (
            <FearGreedTrend series={series} onPick={onPick} tip={tip} />
          ) : (
            <p className="kc-an-fg-empty">{t`这段时间每天进合成的成分都不到 ${FEAR_GREED_MIN_PARTS} 个，画不出走势。`}</p>
          )}
        </section>

        <section className="kc-an-fg-section is-parts" aria-label={t`成分拆解`}>
          <h4 className="kc-an-fg-title">
            {t`成分拆解`}
            <span className="kc-an-fg-title-note">
              {today.score === null
                ? t`这一天没有读数，各成分照实列出`
                : toFear.length === 0 && toGreed.length === 0
                  ? t`各项都在中位附近`
                  : [
                      toFear.length > 0 ? t`拖向恐慌：${toFear.join('、')}` : '',
                      toGreed.length > 0 ? t`推向贪婪：${toGreed.join('、')}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
            </span>
          </h4>
          <table className="kc-an-fg-parts">
            <thead>
              <tr>
                <th scope="col">{t`成分`}</th>
                <th scope="col" className="is-raw">
                  {t`原始值`}
                </th>
                <th scope="col">{t`在近一年的分位`}</th>
                <th scope="col" className="is-num">
                  {t`贡献`}
                </th>
              </tr>
            </thead>
            <tbody>
              {FEAR_GREED_KEYS.map((key) => {
                const part = today.parts.find((item) => item.key === key)!
                const pct = part.percentile
                return (
                  <tr key={key} data-key={key} data-out={pct === null ? 'true' : undefined}>
                    <th scope="row" title={hints[key]}>
                      {names[key]}
                    </th>
                    <td className="is-raw is-num">{rawText(key, part.raw)}</td>
                    <td>
                      {pct === null ? (
                        <span
                          className="kc-an-fg-out"
                          title={part.gap?.kind === 'noData' ? (part.gap.note ?? undefined) : undefined}
                        >
                          {gapText(part)}
                        </span>
                      ) : (
                        <span className="kc-an-fg-pct">
                          <span className="kc-an-fg-pct-track" aria-hidden="true">
                            <i
                              data-tone={tone(pct - 50)}
                              style={{ left: `${Math.min(pct, 50)}%`, width: `${Math.abs(pct - 50)}%` }}
                            />
                          </span>
                          <span className="kc-an-fg-pct-value">{Math.round(pct)}</span>
                        </span>
                      )}
                    </td>
                    <td className="is-num" data-tone={tone(part.contribution)}>
                      {part.contribution === null
                        ? '—'
                        : `${part.contribution > 0 ? '+' : ''}${fixed(part.contribution, 1)}`}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="kc-an-fg-foot">{t`分位 50 是近一年的中位；贡献等于（分位减 50）除以项数，各项相加再加 50 就是读数`}</p>
        </section>
      </div>
    </div>
  )
}
