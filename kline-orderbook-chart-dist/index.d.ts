export declare function createChartBridge(
  canvas: HTMLCanvasElement,
  options?: ChartBridgeOptions,
): Promise<ChartEngine>;

/**
 * Eagerly fetch and compile the native engine module in the background.
 * Fire-and-forget — call as early as you can in your app's lifecycle.
 * When createChartBridge() runs later, it reuses the already-loaded
 * module instead of waiting on the network.
 */
export declare function prefetchEngine(): void;

/**
 * @deprecated since v1.2 — use {@link prefetchEngine} instead. Kept as a
 * back-compat alias so existing integrations keep working without code
 * changes. Will not be removed in 1.x.
 */
export declare function prefetchWasm(): void;

export interface ChartBridgeOptions {
  /** Ed25519-signed license token, or 'trial' / null for the 30-day trial. */
  licenseKey?: string | null;
  key?: string | null;
  /** Mobile platform identifier (bundle id) for license domain checks. */
  appId?: string;
  /**
   * Customise the trial-expired watermark CTA. The watermark only renders
   * once the 30-day trial elapses (or a paid license expires) — at that
   * point the badge in the top-right corner of the canvas (and the centred
   * "License expired" overlay, when the chart is fully blocked) become
   * clickable affordances that open the pricing page in a new tab.
   *
   * Default: opens https://app.tapedelta.com/charting-library/pricing.
   *
   * Customers embedding the engine in their own trading product can
   * point trial-expired users at THEIR upgrade page instead.
   */
  brand?: {
    /** Destination opened in a new tab when the user clicks the badge. */
    url?: string;
    /** Sub-text on the badge (default: "Open the full app"). */
    text?: string;
    /** Bold title on the badge (default: "Tape Delta"). */
    title?: string;
  };
}
export declare function dispatchCommands(ctx: CanvasRenderingContext2D, memory: WebAssembly.Memory, ptr: number, len: number): void;
export declare function setupEvents(canvas: HTMLCanvasElement, engine: any, callbacks: any): () => void;
export declare function createCustomIndicatorManager(engine: any, memory: WebAssembly.Memory, dispatch: any): any;

export interface ChartEngine {
  engine: any;
  start(): void;
  stop(): void;
  resize(retries?: number): void;
  /**
   * Re-render the current chart frame to a fresh offscreen canvas at
   * `cssSize × scale` device px (true supersampling), for crisp
   * snapshots/exports independent of the screen's devicePixelRatio.
   * Returns null when the candle engine isn't the active painter
   * (e.g. tick mode) — blit the live canvas in that case.
   */
  captureFrame(scale?: number): HTMLCanvasElement | null;
  destroy(): void;
  pause(): void;
  resume(): void;
  readonly isPaused: boolean;

  // Data
  setKlines(klines: any[]): void;
  updateLastKline(t: number, o: number, h: number, l: number, c: number, v: number): void;
  appendKline(t: number, o: number, h: number, l: number, c: number, v: number): void;
  setHeatmap(data: Float32Array, rows: number, cols: number, priceMin: number, priceMax: number, timeStart: number, timeEnd: number): void;

  // Indicators
  enableVolume(on: boolean): void;
  enableRsi(on: boolean, period?: number): void;
  enableOi(on: boolean): void;
  enableFootprint(on: boolean): void;
  enableHeatmap(on: boolean): void;

  // Drawing
  startDrawing(tool: string, style?: any): void;
  cancelDrawing(): void;

  // Settings
  setPrecision(decimals: number): void;
  setCandleInterval(seconds: number): void;
  setTheme(name: 'dark' | 'light'): void;
  getTheme(): 'dark' | 'light';

  // Events
  onTooltip(cb: (json: string | null, sx: number, sy: number) => void): void;

  // Gesture-busy signal (pan / wheel-zoom). Subscribe to park background work
  // during interaction; returns an unsubscribe fn. NEVER gates the money path.
  onGestureChange(cb: (busy: boolean) => void): () => void;
  readonly isChartBusy: boolean;

  // Custom Indicators
  addIndicator(config: any): string;
  removeIndicator(id: string): void;
  updateIndicatorParams(id: string, params: any): void;
  setIndicatorEnabled(id: string, enabled: boolean): void;
  listIndicators(): any[];

  // Focus mode (paired with useChartFocusMode)
  hideCustomPanesForFocus(): number[];
  restoreCustomPanesFromFocus(snap: number[]): void;

  // View resets (paired with main-chart context menu / R shortcut)
  resetPriceScale(): void;
  resetView(opts?: { isMobile?: boolean }): void;
}

/** @deprecated Renamed to {@link ChartEngine}. Kept as a back-compat alias. */
export type MrdChart = ChartEngine;

// ── Orderbook Engine ──

export declare function createOrderbookBridge(
  canvas: HTMLCanvasElement,
  options?: OrderbookBridgeOptions,
): Promise<OrderbookEngine>;

export interface OrderbookBridgeOptions {
  /** Ed25519-signed license token. Requires the Enterprise tier; without a
   *  covering license the panel renders an "Enterprise license required"
   *  notice and never paints orderbook data. */
  licenseKey?: string | null;
  key?: string | null;
  symbol?: string;
  tickSize?: number;
  visibleTicks?: number;
  heatmapCols?: number;
  exchangeCount?: number;
  pricePrecision?: number;
  theme?: 'dark' | 'light';
  ringCols?: number;
  ringRows?: number;
}

export interface OrderbookEngine {
  engine: any;
  start(): void;
  stop(): void;
  resize(): void;
  destroy(): void;
  clear(): void;

  pushSnapshot(bids: [number, number][], asks: [number, number][], midPrice: number): void;
  pushSnapshotFlat(bidFlat: Float64Array, askFlat: Float64Array, midPrice: number): void;

  setSymbol(s: string): void;
  setTickSize(t: number): void;
  setVisibleTicks(n: number): void;
  setHeatmapCols(n: number): void;
  setExchangeCount(n: number): void;
  setPrecision(d: number): void;
  setAutoCenter(b: boolean): void;
  centerOnMid(): void;
  setTheme(name: 'dark' | 'light'): void;

  getHoverPrice(): number;
  getHoverQty(): number;
  getHoverSide(): number;
}

/** @deprecated Renamed to {@link OrderbookEngine}. Kept as a back-compat alias. */
export type MrdOrderbook = OrderbookEngine;
