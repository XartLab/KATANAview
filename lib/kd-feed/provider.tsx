'use client'

// kd-feed React 绑定：Provider 启动/停止唯一数据源，hooks 供面板订阅。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { getPlaybackSource, type PlaybackSource } from './playback-source'
import type {
  Channel,
  MessageFor,
  SourceQuality,
  SourceStatusMsg,
  SubscriptionKey,
  Timeframe,
} from './types'
import { DEFAULT_SYMBOL, resolveSymbol } from './fixtures'

interface KdFeedContextValue {
  source: PlaybackSource
  activeSymbol: string
  setActiveSymbol: (raw: string) => boolean
}

const KdFeedContext = createContext<KdFeedContextValue | null>(null)

export function KdFeedProvider({ children }: { children: React.ReactNode }) {
  const sourceRef = useRef<PlaybackSource | null>(null)
  if (!sourceRef.current) sourceRef.current = getPlaybackSource()
  const source = sourceRef.current

  const [activeSymbol, setActiveSymbolState] = useState(DEFAULT_SYMBOL)

  useEffect(() => {
    source.start()
    return () => source.stop()
  }, [source])

  const setActiveSymbol = useCallback((raw: string) => {
    const resolved = resolveSymbol(raw)
    if (!resolved) return false
    setActiveSymbolState(resolved)
    return true
  }, [])

  return (
    <KdFeedContext.Provider value={{ source, activeSymbol, setActiveSymbol }}>
      {children}
    </KdFeedContext.Provider>
  )
}

export function useKdFeed(): KdFeedContextValue {
  const ctx = useContext(KdFeedContext)
  if (!ctx) throw new Error('useKdFeed 必须在 KdFeedProvider 内使用')
  return ctx
}

/**
 * 订阅任意频道，返回最新一条消息。
 * 面板通过此 hook 接数据，绝不自建 setInterval。
 */
export function useKdSubscription<C extends Channel>(
  key: (SubscriptionKey & { channel: C }) | null,
): MessageFor<C> | null {
  const { source } = useKdFeed()
  const [msg, setMsg] = useState<MessageFor<C> | null>(null)

  const depKey = key
    ? `${key.channel}|${key.symbol ?? '*'}|${key.timeframe ?? '*'}`
    : null

  useEffect(() => {
    if (!key) return
    const unsub = source.subscribe(key, (m) => setMsg(m as MessageFor<C>))
    return unsub
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, depKey])

  return msg
}

/** 一次订阅多个标的的报价，返回 symbol → QuoteMsg 映射 */
export function useKdQuotes(symbols: string[]): Record<string, MessageFor<'quote'>> {
  const { source } = useKdFeed()
  const [quotes, setQuotes] = useState<Record<string, MessageFor<'quote'>>>({})
  const symKey = symbols.join(',')

  useEffect(() => {
    const unsubs = symbols.map((symbol) =>
      source.subscribe({ channel: 'quote', symbol }, (m) =>
        setQuotes((prev) => ({ ...prev, [symbol]: m })),
      ),
    )
    return () => unsubs.forEach((u) => u())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, symKey])

  return quotes
}

/** 订阅数据源状态 */
export function useSourceStatus(): SourceStatusMsg | null {
  return useKdSubscription({ channel: 'source.status' })
}

/** 面板标的：优先用 params.symbol，否则跟随全局当前标的 */
export function usePanelSymbol(paramSymbol?: string): string {
  const { activeSymbol } = useKdFeed()
  return paramSymbol && paramSymbol.length > 0 ? paramSymbol : activeSymbol
}

/** 数据源控制（速度 / 质量 / 播放） */
export function useSourceControls() {
  const { source } = useKdFeed()
  return {
    setSpeed: (m: number) => source.setSpeed(m),
    getSpeed: () => source.getSpeed(),
    setQuality: (q: SourceQuality) => source.setQuality(q),
    play: () => source.start(),
    pause: () => source.stop(),
    isRunning: () => source.isRunning(),
  }
}

export type { Timeframe }
