import { useEffect, useRef, type CSSProperties } from 'react';
import type { TvOverrides, TvWidget, TvWidgetOptions } from './types';
import { loadTradingView } from './TvChart';
import { createMockDatafeed, type TvTradingDatafeed } from './datafeed/mock';
import { createMockBroker, type MockBrokerConfig } from './broker/mock';
import type { BrokerConfigFlags, IBrokerConnectionAdapterHost, IBrokerTerminal } from './broker/types';

export interface TradingTerminalProps {
  symbol?: string;
  interval?: string;
  /**
   * Depth-capable datafeed for the chart + DOM widget; omit for the built-in
   * mock feed (synthetic bars / quotes / depth).
   */
  datafeed?: TvTradingDatafeed;
  /**
   * Broker factory. Omit to use the in-memory `createMockBroker`. Receives the
   * Trading Host and returns an `IBrokerTerminal`.
   */
  brokerFactory?: (host: IBrokerConnectionAdapterHost) => IBrokerTerminal;
  /** Tweaks for the default mock broker (ignored when `brokerFactory` is set). */
  mockBroker?: MockBrokerConfig;
  /** Broker config flags merged over the terminal defaults. */
  brokerConfigFlags?: BrokerConfigFlags;
  /** Where the vendored bundle is served. Run `copy-assets` to stage it. */
  libraryPath?: string;
  theme?: 'Dark' | 'Light';
  locale?: string;
  timezone?: string;
  autosize?: boolean;
  debug?: boolean;
  overrides?: TvOverrides;
  studiesOverrides?: TvOverrides;
  enabledFeatures?: string[];
  disabledFeatures?: string[];
  customCssUrl?: string;
  /** Right-hand widget panel config. Defaults to `{ details: true }`. */
  widgetbar?: Record<string, unknown>;
  /** Escape hatch: merged last over everything above. */
  options?: Partial<TvWidgetOptions>;
  /** Fires once the chart is interactive, with the live widget handle. */
  onReady?: (widget: TvWidget) => void;
  className?: string;
  style?: CSSProperties;
}

const DEFAULT_LIB_PATH = '/charting_library/';
const fill: CSSProperties = { width: '100%', height: '100%' };

// Trading chrome the terminal needs on top of the plain chart: account manager,
// DOM (depth) widget, order panel + buy/sell buttons, panel-on-start.
const DEFAULT_TRADING_FEATURES = [
  'trading_account_manager',
  'dom_widget',
  'order_panel',
  'order_info',
  'buy_sell_buttons',
  // NOTE: 'show_order_panel_on_start' removed — auto-opening the order ticket at
  // init races TT's custom-fields model construction (crash: customFieldsModel
  // undefined). Panel opens fine on demand via buy/sell once broker is ready.
];

const DEFAULT_CONFIG_FLAGS: BrokerConfigFlags = {
  supportPositions: true,
  supportClosePosition: true,
  supportLevel2Data: true,
  supportPLUpdate: true,
  supportEditAmount: true,
  supportModifyOrderPrice: true,
  showQuantityInsteadOfAmount: true,
  supportOrdersHistory: false,
};

/**
 * Hosts the vendored TradingView **Trading Terminal** with a mock broker wired
 * in. Same StrictMode-safe lifecycle as `TvChart` (the `disposed` flag guards an
 * unmounted host; remount only on identity-bearing prop change). Pure front end —
 * the default broker matches orders in memory; pass `brokerFactory` for real
 * trading. The datafeed must implement `subscribeDepth` for the DOM widget.
 */
export function TradingTerminal({
  symbol = 'BTC-USDT-SWAP.OKX',
  interval = '1',
  datafeed,
  brokerFactory,
  mockBroker,
  brokerConfigFlags,
  libraryPath = DEFAULT_LIB_PATH,
  theme = 'Dark',
  locale = 'zh',
  timezone = 'Asia/Shanghai',
  autosize = true,
  debug = false,
  overrides,
  studiesOverrides,
  enabledFeatures,
  disabledFeatures,
  customCssUrl,
  widgetbar,
  options,
  onReady,
  className,
  style,
}: TradingTerminalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    let widget: TvWidget | undefined;
    let disposed = false;
    const feed = datafeed ?? createMockDatafeed();
    const makeBroker =
      brokerFactory ?? ((host: IBrokerConnectionAdapterHost) => createMockBroker(host, mockBroker));
    const configFlags: BrokerConfigFlags = { ...DEFAULT_CONFIG_FLAGS, ...brokerConfigFlags };
    const features = enabledFeatures ?? DEFAULT_TRADING_FEATURES;

    loadTradingView(libraryPath)
      .then(() => {
        // RE (standalone `_create`): the widget injects an iframe into the
        // container then wires `innerWindow().addEventListener('innerWindowLoad')`.
        // A detached container yields a null iframe.contentWindow -> that throws.
        // `isConnected` skips construction on a container that's left the DOM
        // (StrictMode double-invoke / hidden-panel race); real mounts are connected.
        if (disposed || !ref.current || !ref.current.isConnected || !window.TradingView) return;
        const opts: TvWidgetOptions = {
          container: ref.current,
          library_path: libraryPath,
          datafeed: feed,
          symbol,
          interval,
          locale,
          theme,
          autosize,
          timezone,
          debug,
          broker_factory: makeBroker,
          broker_config: {
            configFlags,
            durations: [
              { name: 'DAY', value: 'DAY' },
              { name: 'GTC', value: 'GTC' },
            ],
          },
          widgetbar: widgetbar ?? { details: true },
          enabled_features: features,
          ...(overrides ? { overrides } : {}),
          ...(studiesOverrides ? { studies_overrides: studiesOverrides } : {}),
          ...(customCssUrl ? { custom_css_url: customCssUrl } : {}),
          ...(disabledFeatures ? { disabled_features: disabledFeatures } : {}),
          ...options,
        };
        widget = new window.TradingView.widget(opts);
        const cb = onReadyRef.current;
        if (cb) widget.onChartReady(() => { if (!disposed && widget) cb(widget); });
      })
      .catch((err) => {
        window.dispatchEvent(new ErrorEvent('error', { message: `TV load: ${err?.message ?? err}` }));
      });

    return () => {
      disposed = true;
      try { widget?.remove(); } catch { /* not fully initialised */ }
    };
    // Identity-bearing deps only; cosmetic props applied at construction time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, libraryPath, datafeed, brokerFactory]);

  return <div ref={ref} className={className} style={style ?? fill} />;
}
