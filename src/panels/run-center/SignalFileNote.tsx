// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'

// 启动弹窗是模态的，帮助面板开在后面看不了：信号文件怎么放直接写在表单里（全文见 docs/user/engine.md）。
const EXAMPLE = '{"signal": "buy", "time": "2026-01-01T00:00:00Z"}'

export function SignalFileNote({ exec }: { exec: string }) {
  const { t } = useLingui()
  const folder = `engine/${exec}/plans/<${t`实例号`}>.signals/`
  return (
    <div className="kc-run-note-inline is-warn">
      <p>{t`这版没有接收 TradingView webhook 的地址，只认本机收件目录里的信号文件。`}</p>
      <p>
        {t`启动后把 *.json 文件放进引擎状态目录下的：`} <code>{folder}</code>
      </p>
      {exec === 'sandbox' && (
        <p>
          {t`本机模拟撮合时，引擎状态目录在本机服务数据目录下：`} <code>engine/state-sandbox</code>
        </p>
      )}
      <p>
        {t`一个文件一个信号，只能有这两个字段：`} <code>{EXAMPLE}</code>
      </p>
      <p>{t`buy 买一份，sell 全部卖出。先用别的扩展名写好再改名；time 比现在早超过 60 秒的不执行。`}</p>
    </div>
  )
}
