// SPDX-License-Identifier: AGPL-3.0-only
import { CN_FORMULAS, type CnFormulaGroup } from '@katanaview/market/cn-formulas'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { formulaTexts, groupName } from '../formula-texts'

// 策略池（#2733，照 tick-stock-panel 的 StrategyPoolDialog：勾选哪些策略进页面）：按趋势、波段、区间分三组勾，勾掉的不出卡片、也不算进合并表。
// 改了立刻生效（写回工具参数，只在本机）；口径写在每一项的悬停提示里。

const GROUPS: readonly CnFormulaGroup[] = ['trend', 'swing', 'range']

export function FormulaPoolDialog({
  open,
  onOpenChange,
  hidden,
  onHidden,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hidden: readonly string[]
  onHidden: (hidden: string[]) => void
}) {
  const { t } = useLingui()
  const shown = CN_FORMULAS.length - hidden.length
  const toggle = (id: string, on: boolean) => onHidden(on ? hidden.filter((item) => item !== id) : [...hidden, id])
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`策略池`}
      meta={t`${shown} / ${CN_FORMULAS.length} 条`}
      plain
      description={t`勾选哪些选股公式出现在页面上；没勾的不出卡片，也不算进合并表`}
      width={520}
      footer={
        <>
          <Button size="sm" onClick={() => onHidden([])}>{t`全选`}</Button>
          <Button size="sm" onClick={() => onHidden(CN_FORMULAS.map((formula) => formula.id))}>{t`全不选`}</Button>
          <Button size="sm" variant="primary" onClick={() => onOpenChange(false)}>
            {t`完成`}
          </Button>
        </>
      }
    >
      <div className="kc-fs-pool">
        {GROUPS.map((group) => (
          <fieldset key={group} className="kc-fs-pool-group">
            <legend>{groupName(group)}</legend>
            {CN_FORMULAS.filter((formula) => formula.group === group).map((formula) => {
              const texts = formulaTexts(formula.id)
              return (
                <span key={formula.id} className="kc-fs-pool-item" title={texts.basis}>
                  <Checkbox checked={!hidden.includes(formula.id)} onChange={(on) => toggle(formula.id, on)}>
                    {texts.name}
                  </Checkbox>
                </span>
              )
            })}
          </fieldset>
        ))}
        {shown === 0 && <p className="kc-fs-pool-empty">{t`一条都没勾：页面上不会有卡片和结果`}</p>}
      </div>
    </ConsoleDialog>
  )
}
