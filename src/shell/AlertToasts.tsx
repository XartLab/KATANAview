import { Toast } from '@base-ui/react/toast'
import { parseSymbolRef } from '@katanaview/market'
import { useSelector } from '@tanstack/react-store'
import { BellRing, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { playTone } from '../panels/kit/alert-sound'
import { conditionName, type AlertTrigger } from '../panels/kit/alerts'
import { formatTime } from '../panels/kit/time-format'
import type { ConsoleController } from '../workspace/store'

// 告警触发时的弹出提示与提示音（#40：界面弹出提示、播放声音）。照 TradingView 的告警弹窗：品种、条件、触发价，几秒后自己收起，
// 也能点 × 关掉。看触发记录长出来的新条目，所以别的标签页判断出来的（存储同步过来的）这里也弹；声音只在看得见的标签页响，
// 免得开着几个标签页响几遍。打开页面时记录里已有的不弹。

const TIMEOUT_MS = 10_000

export function AlertToasts({ controller }: { controller: ConsoleController }) {
  return <Toast.Provider timeout={TIMEOUT_MS} limit={4}>
    <AlertFeed controller={controller} />
    <Toast.Portal>
      <Toast.Viewport className="kc-toasts">
        <ToastList />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
}

function AlertFeed({ controller }: { controller: ConsoleController }) {
  const log = useSelector(controller.store, (state) => state.prefs.alerts.log)
  const alerts = useSelector(controller.store, (state) => state.prefs.alerts.alerts)
  const seen = useRef<Set<string> | null>(null)
  const manager = Toast.useToastManager()
  useEffect(() => {
    if (seen.current === null) { seen.current = new Set(log.map((item) => item.id)); return }
    const fresh = log.filter((item) => !seen.current!.has(item.id)).reverse()
    for (const item of fresh) {
      seen.current.add(item.id)
      const note = alerts.find((alert) => alert.id === item.alert)?.note
      manager.add({ title: toastTitle(item), description: toastText(item, note), priority: 'high' })
    }
    if (fresh.length && document.visibilityState === 'visible') playTone('chime')
  }, [log])
  return null
}

/** 价格照原样的小数位，加千分位（这里不知道品种的精度，告警价是用户填的，成交价是数据源给的）。 */
const price = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 10 })
const toastTitle = (item: AlertTrigger) => `${parseSymbolRef(item.symbol).code} ${conditionName(item.condition)} ${price(item.price)}`
const toastText = (item: AlertTrigger, note?: string) => `${formatTime(item.at)} 成交 ${price(item.last)}${note ? ` · ${note}` : ''}`

function ToastList() {
  const { toasts } = Toast.useToastManager()
  return toasts.map((toast) => <Toast.Root key={toast.id} toast={toast} className="kc-toast">
    <Toast.Content className="kc-toast-content">
      <BellRing className="kc-toast-icon" aria-hidden="true" />
      <div className="kc-toast-text">
        <Toast.Title className="kc-toast-title" />
        <Toast.Description className="kc-toast-description" />
      </div>
      <Toast.Close className="k-icon-btn kc-toast-close" aria-label="关掉这条提示"><X /></Toast.Close>
    </Toast.Content>
  </Toast.Root>)
}
