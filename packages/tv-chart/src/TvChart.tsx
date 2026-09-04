import { useEffect, useRef, type CSSProperties } from 'react';
import type { TvDatafeed, TvOverrides, TvWidget, TvWidgetOptions } from './types';
import { createMockDatafeed } from './datafeed/mock';

export interface TvChartProps {
  symbol?: string;
  interval?: string;
  /** Implement `TvDatafeed` for real data; omit for the built-in mock feed. */
  datafeed?: TvDatafeed;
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

/** Inject the vendored standalone bundle once; resolves when `window.TradingView` is ready. Shared by `TradingTerminal`. */
export function loadTradingView(libraryPath: string): Promise<void> {
  if (window.TradingView?.widget) return Promise.resolve();
  const src = `${libraryPath}charting_library.standalone.js`;
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('TV library failed to load')));
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('TV library failed to load'));
    document.head.appendChild(script);
  });
}

/**
 * Hosts the vendored TradingView Trading Terminal widget. StrictMode-safe via the
 * `disposed` flag (don't keep a widget for an unmounted host). Re-creates only
 * when an identity-bearing prop (symbol / interval / library path / datafeed)
 * changes; cosmetic prop churn does not remount the chart.
 */
export function TvChart({
  symbol = 'BTC-USDT-SWAP.OKX',
  interval = '1',
  datafeed,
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
}: TvChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);
  useEffect(() => {
    let widget: TvWidget | undefined;
    let disposed = false;
    const feed = datafeed ?? createMockDatafeed();

    loadTradingView(libraryPath)
      .then(() => {
        if (disposed || !ref.current || !window.TradingView) return;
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
          ...(overrides ? { overrides } : {}),
          ...(studiesOverrides ? { studies_overrides: studiesOverrides } : {}),
          ...(customCssUrl ? { custom_css_url: customCssUrl } : {}),
          ...(enabledFeatures ? { enabled_features: enabledFeatures } : {}),
          ...(disabledFeatures ? { disabled_features: disabledFeatures } : {}),
          ...(widgetbar ? { widgetbar } : {}),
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
  }, [symbol, interval, libraryPath, datafeed]);

  return <div ref={ref} className={className} style={style ?? fill} />;
}
