import type { TvOverrides } from '../types';

// Theming the closed-source core = overrides + featuresets + (optional) custom
// CSS. These presets are the editable knobs; copy one and tweak, or feed your
// own palette through `buildOverrides`.

export interface TvPalette {
  background: string;
  grid: string;
  text: string;
  up: string;
  down: string;
  /** wick colors default to up/down when omitted */
  wickUp?: string;
  wickDown?: string;
}

/** Map a flat palette to the candle/grid/scale override keys TV expects. */
export function buildOverrides(p: TvPalette): TvOverrides {
  const wickUp = p.wickUp ?? p.up;
  const wickDown = p.wickDown ?? p.down;
  return {
    'paneProperties.background': p.background,
    'paneProperties.backgroundType': 'solid',
    'paneProperties.vertGridProperties.color': p.grid,
    'paneProperties.horzGridProperties.color': p.grid,
    'scalesProperties.textColor': p.text,
    'scalesProperties.lineColor': p.grid,
    'mainSeriesProperties.candleStyle.upColor': p.up,
    'mainSeriesProperties.candleStyle.downColor': p.down,
    'mainSeriesProperties.candleStyle.borderUpColor': p.up,
    'mainSeriesProperties.candleStyle.borderDownColor': p.down,
    'mainSeriesProperties.candleStyle.wickUpColor': wickUp,
    'mainSeriesProperties.candleStyle.wickDownColor': wickDown,
  };
}

// Standard rising/falling semantics; locale only affects formatting.
export const DARK_PALETTE: TvPalette = {
  background: '#0f0f0f',
  grid: '#2e2e2e',
  text: '#8c8c8c',
  up: '#22ab94',
  down: '#f23645',
};

export const LIGHT_PALETTE: TvPalette = {
  background: '#ffffff',
  grid: '#e6e9ef',
  text: '#4a5568',
  up: '#089981',
  down: '#f23645',
};

export const DARK_OVERRIDES: TvOverrides = buildOverrides(DARK_PALETTE);
export const LIGHT_OVERRIDES: TvOverrides = buildOverrides(LIGHT_PALETTE);

// Explicit opt-in for clients that need the CN color convention.
export const CN_DARK_OVERRIDES: TvOverrides = buildOverrides({
  ...DARK_PALETTE,
  up: DARK_PALETTE.down,
  down: DARK_PALETTE.up,
});

// Featureset presets — strings are TV "featureset" ids toggled via
// enabled_features / disabled_features. Keep settings in-memory (no localStorage
// bleed across embedded panels) and strip the chrome an embedded workbench
// doesn't need.
export const DISABLED_FEATURES_EMBEDDED: string[] = [
  'use_localstorage_for_settings',
  'header_symbol_search',
  'header_compare',
  'header_saveload',
  'popup_hints',
];

export const ENABLED_FEATURES_EMBEDDED: string[] = [
  'hide_left_toolbar_by_default',
];

// Full terminal chrome (watchlist / details / DOM) — pass to `widgetbar`.
export const FULL_WIDGETBAR = {
  watchlist: true,
  details: true,
  datawindow: true,
} as const;
