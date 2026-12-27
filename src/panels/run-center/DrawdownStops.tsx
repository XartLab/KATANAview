// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { type EngineException } from '@katanaview/market/wire/engine'
import { Button } from '../../ui/Button'
import { isDrawdownStop } from './ExceptionFacts'

/** 滚到「要处理」里第一张账户回撤停止单，焦点落上去。 */
export function goToDrawdownStop(from: Element): void {
  const row = from.closest('.kc-run')?.querySelector<HTMLElement>('[data-drawdown-stop]')
  row?.scrollIntoView({ block: 'nearest' })
  row?.focus()
}

/** 回撤闸下面一句：有账户回撤停止单时指到「要处理」，恢复只在那里做。快照过期或老引擎不报，什么都没有。 */
export function DrawdownStops({
  exceptions,
  current,
}: {
  exceptions: EngineException[] | undefined
  current: boolean
}) {
  const { t } = useLingui()
  if (!current || !exceptions?.some(isDrawdownStop)) return null
  return (
    <p className="kc-run-note is-warn" role="status">
      <Button size="sm" variant="ghost" onClick={(event) => goToDrawdownStop(event.currentTarget)}>
        {t`已停，去要处理里恢复`}
      </Button>
    </p>
  )
}
