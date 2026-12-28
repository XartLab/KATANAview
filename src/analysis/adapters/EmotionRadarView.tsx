// SPDX-License-Identifier: AGPL-3.0-only
import { RadarChart } from '@katana-ui/react/quant'
import {
  factoryTuning,
  isFactoryTuning,
  normalizeThresholds,
  parseTuning,
  tunedScore,
  type EmotionLevel,
  type EmotionTuning,
} from '@katanaview/market/emotion-score'
import { useLingui } from '@lingui/react/macro'
import { useId, useState } from 'react'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import type { MoodLack } from '../mood-lack'
import { useMoodLackWord } from './SentimentView'

// 情绪雷达（#2670，TSP 对齐表 D06 / E02，复盘吧 Z02）：六个维度分画成雷达，中心写总分与档位；权重与档位线可在格子里调，存为该格的参数（/params），
// 改了就按六个维度分实时重算（emotion-score.ts 的 tunedScore，出厂口径跟服务算的逐位一致）。画法照 tick-stock-panel 的 EmotionRadar（MIT），件是 KatanaUI 的 RadarChart。
// 档名用报头那套（强势 / 偏强 / 震荡 / 偏弱 / 弱势，ashare-tools.ts 的 levelText），跟档位线一一对应。

/** 维度键，顺序就是雷达顶点顺序（TSP DIMENSION_ORDER）。 */
export const EMOTION_DIMENSIONS = ['index', 'profit', 'money', 'speculation', 'resilience', 'mainline'] as const
type Dimension = (typeof EMOTION_DIMENSIONS)[number]

/** 权重框：0 到 10、步长 0.1。依据：TSP merge_config 只要求权重 ≥ 0；上限 10 防手滑（出厂都是 1，10 倍已让一维占 2/3），待定；步长同 TSP 子项权重的精度。 */
const WEIGHT = { min: 0, max: 10, step: 0.1 }
/** 权重框宽 56：最长「9.9」三个字加步进钮放得下；六个一行（6 × (56 + 12) = 408）放进宽格子右栏（约 430）不折行。依据：推导。 */
const WEIGHT_WIDTH = 56
/** 档位线：0 到 100 的整数。依据：总分是 0–100 的整数（emotion-score.ts 取整），TSP _normalize_thresholds 同样夹到 0..100。 */
const LINE = { min: 0, max: 100, step: 1 }

const THRESHOLDS = ['strong', 'warm', 'neutral', 'cold'] as const

export function EmotionRadarView({
  values,
  reasons,
  tuning: tuningText,
  onTuning,
  lack = null,
  stale,
}: {
  /** 六个维度分（0–100），缺数是 null。 */
  values: Readonly<Record<string, number | null>>
  /** 某一维取不到的原因（来源给的），读数行里写。 */
  reasons?: Readonly<Record<string, string | undefined>>
  /** 存在格子参数里的口径文字（JSON），空是 TSP 出厂口径。 */
  tuning: string
  /** 改口径：整份口径的 JSON 文字，空串是恢复出厂。没给（没绑参数）就不能调。 */
  onTuning?: (text: string) => void
  /** 没有总分是因为还在取、往日没有还是没取到（cn.sentiment 那张表说的）。 */
  lack?: MoodLack | null
  /** 维度分取自停住的表（决策记录 0037）：照最后一次的画，下面写停在什么时候、为什么。 */
  stale?: Stale
}) {
  const moodWord = useMoodLackWord()
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  // 读不懂的口径是 null：不给总分、不标出厂，只给恢复出厂（下面的调节控件要从一份读得懂的口径起步）。
  const parsed = parseTuning(tuningText)
  const invalid = parsed === null
  const tuning = parsed ?? factoryTuning()
  const custom = !isFactoryTuning(tuning)
  const scored = tunedScore(values, tuning)
  const result = invalid ? { ...scored, score: null, level: null } : scored
  const names: Record<Dimension, string> = {
    index: t`指数`,
    profit: t`赚钱`,
    money: t`资金`,
    speculation: t`投机`,
    resilience: t`抗跌`,
    mainline: t`主线`,
  }
  const levels: Record<EmotionLevel, string> = {
    strong: t`强势`,
    warm: t`偏强`,
    neutral: t`震荡`,
    cold: t`偏弱`,
    frozen: t`弱势`,
  }
  const save = (next: EmotionTuning) => onTuning?.(isFactoryTuning(next) ? '' : JSON.stringify(next))
  const setWeight = (key: Dimension, weight: number) =>
    save({ ...tuning, weights: { ...tuning.weights, [key]: weight } })
  const setLine = (key: (typeof THRESHOLDS)[number], line: number) =>
    save({ ...tuning, thresholds: normalizeThresholds({ ...tuning.thresholds, [key]: line }) })
  const axes = EMOTION_DIMENSIONS.map((key) => ({ key, label: names[key], value: values[key] ?? null }))
  const weightOf = (key: Dimension) => Number(tuning.weights[key].toFixed(2))
  const missing = result.missing.map((key) => names[key as Dimension] ?? key)

  const center = (
    <div className="kc-emo-center" data-level={result.level ?? undefined}>
      <b className="kc-emo-score" data-slot="emotion-score">
        {result.score ?? '—'}
      </b>
      <span className="kc-emo-level" data-slot="emotion-level">
        {result.level ? levels[result.level] : invalid ? t`口径无效` : lack ? moodWord(lack) : t`缺${missing.length}维`}
      </span>
    </div>
  )

  return (
    <section className="kc-emo" data-custom={custom ? 'true' : undefined} aria-label={t`情绪雷达`}>
      <header className="kc-emo-head">
        <span className="kc-emo-basis">
          {invalid ? (
            <span className="kc-emo-custom" data-slot="emotion-invalid">
              {t`口径参数读不懂，不给总分`}
            </span>
          ) : custom ? (
            <span className="kc-emo-custom" data-slot="emotion-custom">
              {t`自定义口径`}
            </span>
          ) : (
            t`TSP 出厂口径`
          )}
          <span className="kc-emo-sep" aria-hidden="true">
            ·
          </span>
          {t`规则评分 · 未历史校准`}
        </span>
        {onTuning && invalid && (
          <Button size="sm" onClick={() => save(factoryTuning())}>
            {t`恢复 TSP 出厂口径`}
          </Button>
        )}
        {onTuning && !invalid && (
          <Button size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
            {open ? t`收起口径` : t`调口径`}
          </Button>
        )}
      </header>
      <div className="kc-emo-main" data-open={open && onTuning && !invalid ? 'true' : undefined}>
        <RadarChart
          axes={axes}
          label={t`情绪六维`}
          center={center}
          describe={(axis) => {
            const why = reasons?.[axis.key]
            const weight = weightOf(axis.key as Dimension)
            if (axis.value === null) return t`${axis.label}：缺数${why ? `（${why}）` : ''}`
            // 读不懂的口径没有权重可报（下面的 tuning 只是给控件兜形状的出厂值）。
            return invalid ? t`${axis.label} ${axis.value} 分` : t`${axis.label} ${axis.value} 分 · 权重 ${weight}`
          }}
          idle={
            invalid
              ? t`口径参数读不懂，不给总分`
              : result.score === null && lack
                ? lack.detail || moodWord(lack)
                : result.score === null
                  ? t`缺${missing.join('、')}，不给总分（不拿 50 充数）`
                  : custom
                    ? t`总分按自定义权重算`
                    : t`悬停或用方向键看一维`
          }
          note={t`没叠昨日：往日只存了涨停四池（投机一维），另外五维要当天的全市场快照，没有存档。`}
        />
        {open && onTuning && !invalid && (
          <div className="kc-emo-tune" id={panelId} data-slot="emotion-tune">
            <fieldset className="kc-emo-group">
              <legend>{t`维度权重`}</legend>
              {EMOTION_DIMENSIONS.map((key) => (
                <label key={key} className="kc-emo-field" data-key={key}>
                  <span>{names[key]}</span>
                  <NumberInput
                    size="sm"
                    width={WEIGHT_WIDTH}
                    label={t`${names[key]}权重`}
                    value={weightOf(key)}
                    min={WEIGHT.min}
                    max={WEIGHT.max}
                    step={WEIGHT.step}
                    onValue={(weight) => setWeight(key, weight)}
                  />
                </label>
              ))}
            </fieldset>
            <fieldset className="kc-emo-group">
              <legend>{t`档位线（总分 ≥）`}</legend>
              {THRESHOLDS.map((key) => (
                <label key={key} className="kc-emo-field" data-key={key}>
                  <span>{levels[key]}</span>
                  <NumberInput
                    size="sm"
                    width={64}
                    label={t`${levels[key]}档位线`}
                    value={tuning.thresholds[key]}
                    min={LINE.min}
                    max={LINE.max}
                    step={LINE.step}
                    onValue={(line) => setLine(key, line)}
                  />
                </label>
              ))}
              <span className="kc-emo-below">{t`其下为${levels.frozen}`}</span>
            </fieldset>
            <div className="kc-emo-actions">
              <span className="kc-emo-hint">{t`权重为 0 的维度不算进总分（全设 0 时六维等权）；档位线填乱了按大小重排（同 TSP）。`}</span>
              <Button size="sm" disabled={!custom} onClick={() => save(factoryTuning())}>
                {t`恢复 TSP 出厂口径`}
              </Button>
            </div>
          </div>
        )}
      </div>
      {stale && <StaleNote className="is-inline kc-an-pulse-stale" at={stale.at} reason={stale.reason} />}
    </section>
  )
}
