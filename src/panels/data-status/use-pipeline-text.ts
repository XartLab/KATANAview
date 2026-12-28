// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DailyCheck } from '../../connections/sources/data-health'
import type {
  PipelineNote,
  PipelineWaiting,
  RunStatus,
  RunVia,
  StageId,
  StageState,
} from '../../connections/sources/close-pipeline'
import { minutesSeconds } from './close-pipeline-model'
import { useHealthText } from './use-health-text'

// 「数据 › 盘后」的文字（#2998）：服务只回阶段 id、状态码、说明码与数，界面按语言拼成句子；上游的原话（detail）原样跟在后面。

export type PipelineText = {
  stage: (id: StageId) => string
  stageHint: (id: StageId) => string
  stageState: (state: StageState) => string
  status: (status: RunStatus) => string
  via: (via: RunVia) => string
  dataset: (id: string) => string
  note: (note: PipelineNote) => string
  waiting: (waiting: PipelineWaiting) => string
  duration: (ms: number) => string
}

const CHECKS: ReadonlySet<string> = new Set<DailyCheck>([
  'symbol-missing',
  'date-invalid',
  'volume-invalid',
  'open-invalid',
  'high-invalid',
  'low-invalid',
  'close-invalid',
  'non-positive-price',
  'high-below',
  'low-above',
  'date-mismatch',
  'amount-invalid',
  'non-trading-day',
])

export function usePipelineText(): PipelineText {
  const { t } = useLingui()
  const health = useHealthText()
  const stage = (id: StageId) => (id === 'fetch' ? t`取数` : id === 'validate' ? t`校验` : t`重算增强表`)
  const stageHint = (id: StageId) =>
    id === 'fetch'
      ? t`那天有行情的股票逐只取日线，顺带读那天的涨停池、炸板池、跌停池、涨停原因、龙虎榜`
      : id === 'validate'
        ? t`那天的日 K 跑「体检」的判据，坏行剔出不算`
        : t`每只票算 37 列指标（均线、MACD、KDJ、RSI、布林、量比、动量……），存那天的一行`
  const stageState = (state: StageState) => {
    switch (state) {
      case 'pending':
        return t`未开始`
      case 'running':
        return t`在跑`
      case 'done':
        return t`完成`
      case 'partial':
        return t`部分完成`
      case 'failed':
        return t`失败`
      case 'skipped':
        return t`跳过`
    }
  }
  const status = (value: RunStatus) =>
    value === 'running' ? t`在跑` : value === 'done' ? t`成功` : value === 'partial' ? t`部分成功` : t`失败`
  const via = (value: RunVia) =>
    value === 'schedule' ? t`收盘后自动` : value === 'catchUp' ? t`补跑` : value === 'refill' ? t`补齐后重算` : t`手动`
  const dataset = (id: string) => {
    switch (id) {
      case 'cn.limitUp':
        return t`涨停池`
      case 'cn.broken':
        return t`炸板池`
      case 'cn.limitDown':
        return t`跌停池`
      case 'cn.limitUpReasons':
        return t`涨停原因`
      case 'cn.dragonTiger':
        return t`龙虎榜`
      default:
        return id
    }
  }
  const samples = (note: PipelineNote) =>
    note.samples && note.samples.length > 0
      ? note.count !== undefined && note.count > note.samples.length
        ? t`：${note.samples.join('、')} 等`
        : t`：${note.samples.join('、')}`
      : ''
  const detail = (note: PipelineNote) => (note.detail ? t`（${note.detail}）` : '')
  const checks = (value: string | undefined) =>
    (value ?? '')
      .split(',')
      .filter((id) => CHECKS.has(id))
      .map((id) => health.check(id as DailyCheck))
      .join(t`；`)
  const note = (value: PipelineNote): string => {
    const count = value.count ?? 0
    switch (value.code) {
      case 'no_source':
        return t`没有 A 股数据源：连上 A 股公开数据（开发与测试时是模拟行情）才能跑`
      case 'universe':
        return t`列不出那天的股票${detail(value)}`
      case 'not_ready':
        return value.detail ? t`全市场日线存档还没存到这一天，最晚到 ${value.detail}` : t`全市场日线存档还没存到这一天`
      case 'not_on_date':
        return t`${count} 只那天没有日线（停牌或还没上市），不算${samples(value)}`
      case 'load_failed':
        return t`${count} 只取不到日线${detail(value)}${samples(value)}`
      case 'dataset_failed':
        return t`没读到那天的${dataset(value.dataset ?? '')}${detail(value)}`
      case 'bad_rows':
        return value.detail
          ? t`${count} 只那天的日 K 不合判据（${checks(value.detail)}），剔出不算${samples(value)}`
          : t`${count} 只那天的日 K 都不合判据，没有可算的`
      case 'gaps':
        return t`${count} 只日线中间缺日：只用缺日之后的一段复权、算指标${samples(value)}`
      case 'short':
        return t`${count} 只不够 61 根日线（新股、长期停牌），长窗口的列（60 日均线、60 日动量等）是空的${samples(value)}`
      case 'write_failed':
        return t`增强表写不进去${detail(value)}`
      case 'interrupted':
        return t`没跑完服务就关了；点下面的「重跑」再跑一遍`
      case 'error':
        return t`出错了${detail(value)}`
    }
  }
  const waiting = (value: PipelineWaiting) =>
    value.reason === 'history'
      ? t`等日线存档补齐：${value.date} 的日线到了，但到那天只存了 ${value.have} 天，增强表最长要回看 ${value.need} 天（首次安装时存档从新往旧补，约一小时）`
      : value.reason === 'close'
        ? t`等 ${value.date} 收盘：北京时间 15:35 之后跑（科创板、创业板盘后固定价 15:30 才停）`
        : value.reason === 'source'
          ? t`等 A 股数据源：连上之后跑 ${value.date}`
          : value.detail && /^\d{4}-\d{2}-\d{2}$/.test(value.detail)
            ? t`等 ${value.date} 的全市场日线：存档最晚到 ${value.detail}（盘后包 17 点前后发布）`
            : value.detail
              ? t`等 ${value.date} 的全市场日线：${value.detail}`
              : t`等 ${value.date} 的全市场日线`
  const duration = (ms: number) => {
    if (ms < 1000) return t`不到 1 秒`
    const { minutes, seconds } = minutesSeconds(ms)
    return minutes > 0 ? t`${minutes} 分 ${seconds} 秒` : t`${seconds} 秒`
  }
  return { stage, stageHint, stageState, status, via, dataset, note, waiting, duration }
}
