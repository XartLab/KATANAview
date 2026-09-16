import { useEffect, useRef, type CSSProperties } from "react";
import type { TvOverrides, TvWidget, TvWidgetOptions } from "./types";
import { loadTradingView } from "./TvChart";
import { TvGpuOverlayRenderer } from "./gpu-overlay";
import { createMockDatafeed, type TvTradingDatafeed } from "./datafeed/mock";
import type { SaveLoadAdapter } from "./adapters/localStorageSaveLoad";
import type { MockBrokerConfig } from "./broker/mock";
import type { BrokerConfigFlags } from "./broker/types";
import {
  resolveTradingTerminalPolicy,
  type BrokerFactory,
  type BrokerMode,
} from "./trading-terminal-policy";

export interface TradingTerminalProps {
  symbol?: string;
  interval?: string;
  /**
   * Depth-capable datafeed for the chart + DOM widget; omit for the built-in
   * mock feed (synthetic bars / quotes / depth).
   */
  datafeed?: TvTradingDatafeed;
  /**
   * Explicit broker authority. When omitted, the terminal is read-only.
   */
  brokerFactory?: BrokerFactory;
  /** Built-in mock broker is available only through explicit `brokerMode="mock"`. */
  brokerMode?: BrokerMode;
  /** Tweaks for explicit mock mode (ignored when `brokerFactory` is set). */
  mockBroker?: MockBrokerConfig;
  /** Broker config flags merged over the terminal defaults. */
  brokerConfigFlags?: BrokerConfigFlags;
  /** Where the vendored bundle is served. Run `copy-assets` to stage it. */
  libraryPath?: string;
  theme?: "Dark" | "Light";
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
  /** Escape hatch for non-security widget options; broker/feature keys are sanitized. */
  options?: Partial<TvWidgetOptions>;
  /** Optional GPU line overlay rendered above the isolated TradingView iframe. */
  gpuOverlay?: TvGpuOverlayRenderer;
  /** Fires once the chart is interactive, with the live widget handle. */
  onReady?: (widget: TvWidget) => void;
  /** Reports vendor loading failures to the embedding panel. */
  onError?: (error: Error) => void;
  /** Optional local or remote layout persistence adapter. */
  saveLoadAdapter?: SaveLoadAdapter;
  className?: string;
  style?: CSSProperties;
}

const DEFAULT_LIB_PATH = "/charting_library/";
const fill: CSSProperties = { width: "100%", height: "100%" };

/**
 * Hosts the vendored TradingView **Trading Terminal**. It is read-only unless a
 * dedicated broker factory or explicit mock mode is supplied. The datafeed must
 * implement `subscribeDepth` when broker-backed DOM is enabled.
 */
export function TradingTerminal({
  symbol = "BTC-USDT-SWAP.OKX",
  interval = "1",
  datafeed,
  brokerFactory,
  brokerMode = "disabled",
  mockBroker,
  brokerConfigFlags,
  libraryPath = DEFAULT_LIB_PATH,
  theme = "Dark",
  locale = "zh",
  timezone = "Asia/Shanghai",
  autosize = true,
  debug = false,
  overrides,
  studiesOverrides,
  enabledFeatures,
  disabledFeatures,
  customCssUrl,
  widgetbar,
  options,
  gpuOverlay,
  onReady,
  onError,
  saveLoadAdapter,
  className,
  style,
}: TradingTerminalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onReadyRef.current = onReady;
    onErrorRef.current = onError;
  }, [onReady, onError]);

  useEffect(() => {
    let widget: TvWidget | undefined;
    let disposed = false;
    const feed = datafeed ?? createMockDatafeed();
    const notifyError = (error: unknown) => {
      const normalized = error instanceof Error ? error : new Error(String(error));
      onErrorRef.current?.(normalized);
      window.dispatchEvent(new ErrorEvent("error", { message: `TV load: ${normalized.message}` }));
    };
    const policy = resolveTradingTerminalPolicy({
      brokerFactory,
      brokerMode,
      mockBroker,
      brokerConfigFlags,
      enabledFeatures,
      disabledFeatures,
      options,
    });

    loadTradingView(libraryPath)
      .then(() => {
        // RE (standalone `_create`): the widget injects an iframe into the
        // container then wires `innerWindow().addEventListener('innerWindowLoad')`.
        // A detached container yields a null iframe.contentWindow -> that throws.
        // `isConnected` skips construction on a container that's left the DOM
        // (StrictMode double-invoke / hidden-panel race); real mounts are connected.
        if (disposed || !ref.current || !ref.current.isConnected) return;
        if (!window.TradingView) {
          notifyError(new Error("TradingView vendor missing; run sync-tv-vendor"));
          return;
        }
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
          widgetbar: widgetbar ?? { details: true },
          ...(overrides ? { overrides } : {}),
          ...(studiesOverrides ? { studies_overrides: studiesOverrides } : {}),
          ...(customCssUrl ? { custom_css_url: customCssUrl } : {}),
          ...(saveLoadAdapter ? { save_load_adapter: saveLoadAdapter } : {}),
          ...policy.sanitizedOptions,
          enabled_features: policy.enabledFeatures,
          disabled_features: policy.disabledFeatures,
          ...(policy.hasBroker
            ? { broker_factory: policy.brokerFactory, broker_config: policy.brokerConfig }
            : {}),
        };
        widget = new window.TradingView.widget(opts);
        const cb = onReadyRef.current;
        if (cb)
          widget.onChartReady(() => {
            if (!disposed && widget) cb(widget);
          });
      })
      .catch((err) => {
        notifyError(err);
      });

    return () => {
      disposed = true;
      try {
        widget?.remove();
      } catch {
        /* not fully initialised */
      }
    };
    // Identity-bearing deps only; cosmetic props applied at construction time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, libraryPath, datafeed, brokerFactory, brokerMode]);
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!gpuOverlay || !canvas) return;
    let active = true;
    let raf = 0;
    const render = () => {
      if (!active) return;
      const host = canvas.parentElement;
      if (host) {
        const dpr = window.devicePixelRatio || 1;
        gpuOverlay.render(undefined, host.clientWidth, host.clientHeight, dpr);
      }
      raf = requestAnimationFrame(render);
    };
    queueMicrotask(() => {
      if (!active) return;
      void gpuOverlay.attach(canvas).then((ready) => {
        if (!active) {
          gpuOverlay.detach();
          return;
        }
        canvas.classList.toggle("is-ready", ready);
        if (ready) render();
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      gpuOverlay.detach();
    };
  }, [gpuOverlay]);

  return (
    <div className={`tv-terminal-host${className ? ` ${className}` : ""}`} style={style ?? fill}>
      <div ref={ref} style={fill} />
      {gpuOverlay && (
        <canvas
          ref={overlayCanvasRef}
          className="tv-terminal-gpu-overlay"
          aria-label="TradingView GPU overlay"
        />
      )}
    </div>
  );
}
