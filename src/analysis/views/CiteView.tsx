// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { Cite } from '../../ui/Cite'
import type { CitedSource } from '../cite-source'
import type { OpenTable } from '../functions'

/** 分析组件里的来源角标：「打开原表」交给宿主开面板，开不成的原因写在角标旁边。没有来源（值还没到、取不到）不画。 */
export function CiteView({ sources, openTable }: { sources: readonly CitedSource[]; openTable?: OpenTable }) {
  const [problem, setProblem] = useState<string | null>(null)
  if (sources.length === 0) return null
  return (
    <>
      <Cite
        sources={sources}
        onOpen={
          openTable &&
          ((source: CitedSource) => {
            const result = openTable(source.id, source.params)
            setProblem(result.ok ? null : result.message)
          })
        }
      />
      {problem && (
        <span className="kc-an-cite-problem" role="alert">
          {problem}
        </span>
      )}
    </>
  )
}
