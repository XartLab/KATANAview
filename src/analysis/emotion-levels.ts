// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { levelOf, TSP_EMOTION_CONFIG, type EmotionLevel } from '@katanaview/market/emotion-score'

// 情绪档位只有一套名字（#3115）：情绪雷达、市场环境的情绪档位和情绪温度件都从这里取，件不再用自带的「冰点…高潮」。
// 档位与切点是数据里的 emotionLabel（市场包 emotion-score.ts 的 TSP 口径：≥70 强势、≥55 偏强、≥45 震荡、≥30 偏弱、其余弱势；
// shy3130/tick-stock-panel backend/app/services/emotion_score.py 的 thresholds，2026-12-24 核对、读的提交 56a0b78；TSP 自己的档名是
// 强势 / 偏暖 / 震荡 / 偏冷 / 冰点，名字用我们报头条已有的一套，只取切点）。服务端只用出厂口径，没有用户自定的切点。
export const EMOTION_LEVELS = ['frozen', 'cold', 'neutral', 'warm', 'strong'] as const satisfies readonly EmotionLevel[]

export const emotionLabels = (): Record<EmotionLevel, string> => ({
  frozen: t`弱势`,
  cold: t`偏弱`,
  neutral: t`震荡`,
  warm: t`偏强`,
  strong: t`强势`,
})

export function emotionLevelNames(): [string, string, string, string, string] {
  const labels = emotionLabels()
  return [labels.frozen, labels.cold, labels.neutral, labels.warm, labels.strong]
}

/** 档位号 0 到 4：数据给了 emotionLabel 就照它；没给（Agent 只传了分数）按出厂切点从分数算；都没有是 null。 */
export function emotionLevelIndex(label: unknown, score: number | null): number | null {
  const given = EMOTION_LEVELS.indexOf(label as EmotionLevel)
  if (given >= 0) return given
  if (score === null || !Number.isFinite(score)) return null
  return EMOTION_LEVELS.indexOf(levelOf(score, TSP_EMOTION_CONFIG.thresholds))
}

/** 色带五段的宽度（CSS grid 的列），按出厂切点：0–30、30–45、45–55、55–70、70–100，标记照分数落在同一条 0–100 的轴上。 */
export function emotionBandColumns(): string {
  const { cold, neutral, warm, strong } = TSP_EMOTION_CONFIG.thresholds
  const edges = [0, cold, neutral, warm, strong, 100]
  return edges
    .slice(1)
    .map((edge, i) => `${edge - edges[i]!}fr`)
    .join(' ')
}
