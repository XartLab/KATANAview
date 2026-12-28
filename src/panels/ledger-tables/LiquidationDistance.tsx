// SPDX-License-Identifier: AGPL-3.0-only
import { distanceHint, distanceText, riskWord, type PositionRisk } from './position-risk'

/** 强平距离：近的时候前面写「接近强平 / 极近强平」，颜色只是补充。 */
export function LiquidationDistance({ risk }: { risk: PositionRisk }) {
  const word = riskWord(risk.level)
  return (
    <span
      className={risk.stoppedAt === null ? 'kc-liq' : 'kc-liq kc-stopped'}
      data-slot="position-distance"
      data-risk={risk.level}
      title={distanceHint(risk)}
    >
      {word && <b className="kc-liq-word">{word}</b>}
      <span>{distanceText(risk)}</span>
    </span>
  )
}
