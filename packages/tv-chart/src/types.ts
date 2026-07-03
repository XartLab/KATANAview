// Typed surface for the TradingView Trading Terminal (TT v31.2.0) global widget.
//
// The full contract ships in `vendor/charting_library/charting_library.d.ts`
// (30k+ lines) — import from there for exhaustive typing. This file covers the
// surface we actually drive, kept strict so consumers get IntelliSense on the
// datafeed contract + the widget options without dragging in the giant ambient
// declaration. See README "Full typings" for wiring the vendored .d.ts.

export interface TvBar {
  time: number; // epoch ms, UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface TvQuoteValues {
  lp?: number; // last price (load-bearing for the watchlist)
  ch?: number;
  chp?: number;
  volume?: number;
  short_name?: string;
  exchange?: string;
  description?: string;
  original_name?: string;
  bid?: number;
  ask?: number;
}

export interface TvQuoteData {
  s: 'ok' | 'error';
  n: string; // symbol id — MUST echo the requested id exactly
  v: TvQuoteValues;
}

export interface TvSymbolInfo {
  name: string;
  ticker: string;
  description: string;
  type: string;
  session: string;
  timezone: string;
  exchange: string;
  listed_exchange: string;
  format: 'price';
  minmov: number;
  pricescale: number;
  has_intraday: boolean;
  supported_resolutions: string[];
  volume_precision: number;
  data_status: string;
}

export interface TvPeriodParams {
  from: number;
  to: number;
  countBack: number;
  firstDataRequest: boolean;
}

// The datafeed IS the main editable surface — implement this to feed any source
// (exchange WS, Rust backend, UDF server). `createMockDatafeed` ships one demo.
export interface TvDatafeed {
  onReady(cb: (config: unknown) => void): void;
  searchSymbols(
    userInput: string,
    exchange: string,
    symbolType: string,
    onResult: (items: unknown[]) => void,
  ): void;
  resolveSymbol(
    symbolName: string,
    onResolve: (info: TvSymbolInfo) => void,
    onError: (reason: string) => void,
  ): void;
  getBars(
    symbolInfo: TvSymbolInfo,
    resolution: string,
    periodParams: TvPeriodParams,
    onResult: (bars: TvBar[], meta: { noData: boolean }) => void,
    onError: (reason: string) => void,
  ): void;
  subscribeBars(
    symbolInfo: TvSymbolInfo,
    resolution: string,
    onTick: (bar: TvBar) => void,
    listenerGuid: string,
    onReset: () => void,
  ): void;
  unsubscribeBars(listenerGuid: string): void;
  getQuotes?(
    symbols: string[],
    onData: (data: TvQuoteData[]) => void,
    onError: (reason: string) => void,
  ): void;
  subscribeQuotes?(
    symbols: string[],
    fastSymbols: string[],
    onRealtime: (data: TvQuoteData[]) => void,
    listenerGuid: string,
  ): void;
  unsubscribeQuotes?(listenerGuid: string): void;
  getServerTime?(cb: (unixSeconds: number) => void): void;
}

export type TvOverrides = Record<string, string | number | boolean>;

export interface TvWidgetOptions {
  container: HTMLElement | string;
  library_path: string;
  datafeed: TvDatafeed;
  symbol: string;
  interval: string;
  locale?: string;
  theme?: 'Dark' | 'Light';
  autosize?: boolean;
  fullscreen?: boolean;
  timezone?: string;
  debug?: boolean;
  // adjustment surface ↓
  overrides?: TvOverrides;
  studies_overrides?: TvOverrides;
  custom_css_url?: string;
  loading_screen?: { backgroundColor?: string; foregroundColor?: string };
  enabled_features?: string[];
  disabled_features?: string[];
  widgetbar?: Record<string, unknown>;
  custom_indicators_getter?: unknown;
  [key: string]: unknown; // escape hatch for the rest of the (huge) option set
}

export interface TvWidget {
  onChartReady(cb: () => void): void;
  headerReady(): Promise<void>;
  remove(): void;
  applyOverrides(overrides: TvOverrides): void;
  setSymbol(symbol: string, interval: string, cb?: () => void): void;
  activeChart?(): unknown;
  chart?(index?: number): unknown;
  // Extension surface — inject Katana things onto the TT chrome.
  createButton(options?: { align?: 'left' | 'right'; useTradingViewStyle?: boolean }): HTMLElement;
  onContextMenu(callback: (unixTime: number, price: number) => unknown[]): void;
  setCSSCustomProperty?(name: string, value: string): void;
}

declare global {
  interface Window {
    TradingView?: { widget: new (options: TvWidgetOptions) => TvWidget };
  }
}
