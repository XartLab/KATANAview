// SPDX-License-Identifier: AGPL-3.0-only
import { type EngineException } from '@katanaview/market/wire/engine'
import type { EngineStore } from '../../connections/service/engine'
import { ExceptionFacts, isDrawdownStop } from './ExceptionFacts'
import { useExceptionResolve } from './use-exception-resolve'

/** 回撤闸下面：挡着开仓的账户回撤停止单，一张一行带「恢复」。别的例外单这里不画；老引擎不报，什么都没有。 */
export function DrawdownStops({
  exceptions,
  store,
  current,
  locked,
}: {
  exceptions: EngineException[] | undefined
  store: EngineStore
  current: boolean
  locked: boolean
}) {
  const resolve = useExceptionResolve({ store, current, locked })
  return (
    <>
      {exceptions?.filter(isDrawdownStop).map((row, index) => (
        <div key={`${row.id}|${index}`} className="kc-run-note is-warn" role="status">
          <ExceptionFacts row={row} />
          {resolve.button(row)}
        </div>
      ))}
      {resolve.outcome}
    </>
  )
}
