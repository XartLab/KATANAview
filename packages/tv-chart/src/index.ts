export { TvChart, loadTradingView } from "./TvChart";
export type { TvChartProps } from "./TvChart";

export { TradingTerminal } from "./TradingTerminal";
export type { TradingTerminalProps } from "./TradingTerminal";
export { TvGpuOverlayRenderer } from "./gpu-overlay";
export type { TvGpuOverlayLine } from "./gpu-overlay";
export { TRADING_TERMINAL_FEATURES, resolveTradingTerminalPolicy } from "./trading-terminal-policy";
export type { BrokerFactory, BrokerMode } from "./trading-terminal-policy";

export { createMockBroker } from "./broker/mock";
export type { MockBrokerConfig } from "./broker/mock";
export { createGatewayBrokerFactory, GatewayBrokerRejectedError } from "./broker/gateway";
export type { GatewayBrokerConfig } from "./broker/gateway";

export {
  Side,
  OrderType,
  OrderStatus,
  StopType,
  PriceType,
  ConnectionStatus,
} from "./broker/types";
export type {
  PreOrder,
  Order,
  Position,
  Execution,
  DOMData,
  DOMLevel,
  BrokerConfigFlags,
  SingleBrokerMetaInfo,
  AccountManagerInfo,
  InstrumentInfo,
  IBrokerTerminal,
  IBrokerConnectionAdapterHost,
} from "./broker/types";

export { createMockDatafeed, DEMO_SYMBOLS } from "./datafeed/mock";
export type { MockDatafeedConfig } from "./datafeed/mock";
export type { TvTradingDatafeed } from "./datafeed/port";

// --- Footprint / orderflow (self-made, route 3) ---
export { FootprintChart } from "./footprint/FootprintChart";
export type { FootprintChartProps, FootprintColors } from "./footprint/FootprintChart";
export { createMockOrderflowFeed } from "./datafeed/orderflow-mock";
export type { MockOrderflowConfig } from "./datafeed/orderflow-mock";
export { barDelta, levelDelta, barVolume, cumulativeDelta } from "./datafeed/orderflow-types";
export type { OfTrade, OfPriceLevel, OfBar, OrderflowFeed } from "./datafeed/orderflow-types";

export {
  buildOverrides,
  DARK_PALETTE,
  LIGHT_PALETTE,
  DARK_OVERRIDES,
  LIGHT_OVERRIDES,
  CN_DARK_OVERRIDES,
  DISABLED_FEATURES_EMBEDDED,
  ENABLED_FEATURES_EMBEDDED,
  FULL_WIDGETBAR,
} from "./theme/presets";
export type { TvPalette } from "./theme/presets";

// --- TT internal-injection (drive features TT ships but hides; private surface) ---
export {
  injectReplayButton,
  getInternalChart,
  SELECT_POINT_MODE_REPLAY,
} from "./inject/tt-internals";
export type { TtChartWidget, TtModel } from "./inject/tt-internals";

// --- SaveLoad adapter (localStorage IExternalSaveLoadAdapter → Save/Manage layouts) ---
export {
  createLocalStorageSaveLoadAdapter,
  removeWorkspaceLayouts,
} from "./adapters/localStorageSaveLoad";
export type { SaveLoadAdapter, SaveLoadAdapterOptions } from "./adapters/localStorageSaveLoad";

export type {
  TvBar,
  TvQuoteValues,
  TvQuoteData,
  TvSymbolInfo,
  TvPeriodParams,
  TvDatafeed,
  TvOverrides,
  TvWidgetOptions,
  TvWidget,
} from "./types";
