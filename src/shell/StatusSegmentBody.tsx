// SPDX-License-Identifier: AGPL-3.0-only
import { Led, type LedState } from '../ui/Led'

// 底栏一段的里面（组件卡 StatusBar）：LED（可选）· 点阵键名 ink-300 · 值 ink-100。
// 外层是按钮还是静态块由各段自己定；名字由外层的 aria-label 给，这里的内容对读屏是装饰。
export function StatusSegmentBody({ led, name, value }: { led?: LedState; name: string; value: string }) {
  return (
    <>
      {led && (
        <span aria-hidden="true" className="kc-status-led">
          <Led state={led} label={name} />
        </span>
      )}
      <span className="kc-status-key" aria-hidden="true">
        {name}
      </span>
      <span className="kc-status-val" aria-hidden="true">
        {value}
      </span>
    </>
  )
}
