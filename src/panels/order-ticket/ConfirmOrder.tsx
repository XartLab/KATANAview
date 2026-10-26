// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Side } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'

// 下单确认（#387 问题 3 用户选 B：复用 #349 平仓确认框的写法，全应用一种确认）：标题一句、几行摘要，取消与主按钮并排右下。
// 「一键交易」开着时不弹（照 TradingView 的 One-tap trading，下单面板、图、仓位簿共用一个开关）。
// 这里不下单：点主按钮回调面板，面板经 Execution Gateway 下（锁、校验都在那里）。

export function ConfirmOrder({
  side,
  title,
  lines,
  onConfirm,
  onClose,
}: {
  side: Side
  title: string
  /** 摘要：第一行是这张单本身，后面是灰字（账户、止盈止损、计划、估算）。 */
  lines: readonly string[]
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const [head, ...rest] = lines
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={t`确认后经执行网关下单；一键交易打开后不再弹这一步。`}
      width={400}
      className="kc-lt-dialog"
    >
      <div className="k-dlg-body kc-pb-confirm">
        <ul className="kc-pb-plan" aria-label={t`这张单`}>
          <li className="kc-pb-plan-item">
            <span className="kc-pb-plan-main">{head}</span>
            {rest.map((line) => (
              <span key={line} className="kc-pb-plan-sub">
                {line}
              </span>
            ))}
          </li>
        </ul>
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant={side === 'buy' ? 'primary' : 'danger'} onClick={onConfirm}>
          {side === 'buy' ? t`买入` : t`卖出`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
