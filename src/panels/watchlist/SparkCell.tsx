// SPDX-License-Identifier: AGPL-3.0-only
import { sparkNote, sparkSummary, sparkValues } from './spark-model'
import { SparkCanvas } from './SparkCanvas'
import { useSpark } from './use-spark'

// 「走势」列的一格（#704）：画布上一条最近 24 小时的走势线（图表包的 drawSparkline），画在 SparkCanvas。
// 还在取写「…」；取不到写短原因，长句在悬停和读屏名里（#442）。画布是装饰，读屏读 aria-label 那一句。

export function SparkCell({
  symbol,
  connections,
  live,
  precision,
}: {
  symbol: string
  connections: readonly string[]
  /** 实时现价：走势的最后一点换成它，跟价格列对得上。 */
  live: number | null
  precision: number | null
}) {
  const spark = useSpark(symbol, connections)
  if (spark?.kind !== 'ready') {
    const note = sparkNote(spark)
    return (
      <div role="gridcell" className="kc-wl-spark is-note" title={note.long}>
        <span aria-hidden="true">{note.short}</span>
        <span className="kc-visually-hidden">{note.long}</span>
      </div>
    )
  }
  const values = sparkValues(spark.closes, live)
  const summary = sparkSummary(values, precision)
  return (
    <div role="gridcell" className="kc-wl-spark" title={summary}>
      <span className="kc-wl-spark-box">
        <SparkCanvas values={values} label={summary} />
      </span>
    </div>
  )
}
