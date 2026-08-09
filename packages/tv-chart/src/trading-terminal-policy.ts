import { createMockBroker, type MockBrokerConfig } from './broker/mock'
import type {
  BrokerConfigFlags,
  IBrokerConnectionAdapterHost,
  IBrokerTerminal,
} from './broker/types'
import type { TvWidgetOptions } from './types'

export type BrokerFactory = (host: IBrokerConnectionAdapterHost) => IBrokerTerminal
export type BrokerMode = 'disabled' | 'mock'

export const TRADING_TERMINAL_FEATURES = [
  'trading_account_manager',
  'open_account_manager',
  'dom_widget',
  'order_panel',
  'order_info',
  'buy_sell_buttons',
  'broker_button',
  'show_order_panel_on_start',
] as const

const DEFAULT_TRADING_FEATURES = [
  'trading_account_manager',
  'dom_widget',
  'order_panel',
  'order_info',
  'buy_sell_buttons',
]

const DEFAULT_CONFIG_FLAGS: BrokerConfigFlags = {
  supportPositions: true,
  supportClosePosition: true,
  supportLevel2Data: true,
  supportPLUpdate: true,
  supportEditAmount: true,
  supportModifyOrderPrice: true,
  showQuantityInsteadOfAmount: true,
  supportOrdersHistory: false,
}

export type TradingTerminalPolicyInput = {
  brokerFactory?: BrokerFactory
  brokerMode?: BrokerMode
  mockBroker?: MockBrokerConfig
  brokerConfigFlags?: BrokerConfigFlags
  enabledFeatures?: string[]
  disabledFeatures?: string[]
  options?: Partial<TvWidgetOptions>
}

export type ResolvedTradingTerminalPolicy = {
  hasBroker: boolean
  brokerFactory?: BrokerFactory
  brokerConfig?: {
    configFlags: BrokerConfigFlags
    durations: Array<{ name: string; value: string }>
  }
  enabledFeatures: string[]
  disabledFeatures: string[]
  sanitizedOptions: Partial<TvWidgetOptions>
}

const unique = (values: readonly string[]) => Array.from(new Set(values))

function sanitizeOptions(options: Partial<TvWidgetOptions> | undefined): Partial<TvWidgetOptions> {
  if (!options) return {}
  const sanitized = { ...options }
  delete sanitized.broker_factory
  delete sanitized.broker_config
  delete sanitized.brokerConfig
  delete sanitized.enabled_features
  delete sanitized.disabled_features
  return sanitized
}

export function resolveTradingTerminalPolicy(
  input: TradingTerminalPolicyInput,
): ResolvedTradingTerminalPolicy {
  const brokerFactory = input.brokerFactory
    ?? (input.brokerMode === 'mock'
      ? (host: IBrokerConnectionAdapterHost) => createMockBroker(host, input.mockBroker)
      : undefined)
  const hasBroker = brokerFactory !== undefined
  const disabledFeatures = unique([
    ...(input.disabledFeatures ?? []),
    ...(!hasBroker ? TRADING_TERMINAL_FEATURES : []),
  ])
  const disabledSet = new Set(disabledFeatures)
  const tradingSet = new Set<string>(TRADING_TERMINAL_FEATURES)
  const requestedEnabled = input.enabledFeatures ?? (hasBroker ? DEFAULT_TRADING_FEATURES : [])
  const enabledFeatures = unique(requestedEnabled).filter(
    (feature) => !disabledSet.has(feature) && (hasBroker || !tradingSet.has(feature)),
  )

  return {
    hasBroker,
    brokerFactory,
    brokerConfig: hasBroker
      ? {
          configFlags: { ...DEFAULT_CONFIG_FLAGS, ...input.brokerConfigFlags },
          durations: [
            { name: 'DAY', value: 'DAY' },
            { name: 'GTC', value: 'GTC' },
          ],
        }
      : undefined,
    enabledFeatures,
    disabledFeatures,
    sanitizedOptions: sanitizeOptions(input.options),
  }
}
