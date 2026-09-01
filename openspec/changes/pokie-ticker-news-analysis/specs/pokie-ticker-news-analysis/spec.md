## ADDED Requirements

### Requirement: Fixture-backed five-capability news analysis

The news analysis capability SHALL return K-line event markers, directional impact classification, range explanation, similar historical-event candidates, and a news-plus-candle forecast from the existing fixture provider. It SHALL identify the result as `FIXTURE PLAYBACK` and SHALL NOT imply real-time data or ML.

#### Scenario: Analysis returns all five capabilities

- **WHEN** an operator requests analysis for a supported symbol and timeframe
- **THEN** the response contains `events`, `rangeExplanation`, `similarEvents`, `forecast`, and `provenance.sourceMode = "FIXTURE PLAYBACK"`

### Requirement: Explicit event contract

Each event SHALL expose `id`, `headline`, `source`, `time`, `category`, `impact`, and `candleIndex`; `category` SHALL be mapped from the existing `NewsItem.tag` field.

#### Scenario: Frontend consumes event without guessing fields

- **WHEN** the API returns a fixture news event
- **THEN** the event contains non-empty headline, source, time and category fields plus a directional impact object

### Requirement: Supported timeframe and bounded values

The read-only API SHALL accept `1D`, `5D`, `1M`, and `1Y`. Every marker index SHALL be within the generated candle array, and forecast probability SHALL be between 0 and 1 inclusive.

#### Scenario: One-year analysis is renderable

- **WHEN** the operator requests `GET /api/news-analysis?symbol=BTC-USDT&timeframe=1Y`
- **THEN** the API returns 200, `timeframe = "1Y"`, marker indices in the one-year candle range, and a probability in `[0,1]`

#### Scenario: Unsupported input is rejected

- **WHEN** the request omits `symbol` or supplies an unsupported timeframe
- **THEN** the API returns 400 without creating an external data request

### Requirement: Forecast is a bounded hypothesis

The forecast SHALL state a deterministic fixture method and SHALL remain a non-executing hypothesis; it MUST NOT route to an account, broker, order, or trading lock.

#### Scenario: Forecast provenance is visible

- **WHEN** an analysis response includes a forecast
- **THEN** its method identifies deterministic fixture sentiment plus candle momentum and the response retains `FIXTURE PLAYBACK` provenance
### Requirement: NewsFeed renders the five capabilities

The NewsFeed panel SHALL request the analysis endpoint for its selected `1D`, `5D`, `1M`, or `1Y` range and SHALL render event impact detail, range explanation, similar events, and the forecast alongside the fixture news list. It SHALL expose loading, empty, and error states.

#### Scenario: Operator changes the analysis range

- **WHEN** an operator selects `1Y` in the NewsFeed timeframe toolbar
- **THEN** the panel requests the same linked symbol with `timeframe=1Y`, displays the `FIXTURE PLAYBACK` source badge, and renders the returned bounded events and forecast

#### Scenario: Analysis request fails or has no events

- **WHEN** the analysis request fails or returns no events
- **THEN** NewsFeed shows an accessible error or empty status and does not present stale analysis as current

### Requirement: Chart overlay and NewsFeed selection are linked

The PriceChart SHALL fetch analysis for its current quote symbol and timeframe, render event markers as a non-executing DOM overlay, and dispatch `news-event-selected` when a marker is activated. NewsFeed SHALL resolve that event and show its headline, source, time, category, direction and rationale. PanelRegistry SHALL provide NewsFeed the symbol from the A (主联动组) `groupQuotes` context.

#### Scenario: Marker selection opens the corresponding explanation

- **WHEN** an operator activates a chart marker
- **THEN** the NewsFeed selects the same event by id and shows its impact explanation without creating an order or changing the trading lock

### Requirement: News analysis states are accessible and source-labeled

The NewsFeed and chart overlay SHALL use semantic labels and existing design tokens: timeframe controls use toolbar/pressed semantics, loading and empty states use status semantics, errors use alert semantics, selected impact is polite live content, and keyboard focus remains visible. The source badge SHALL identify `FIXTURE PLAYBACK`; fixture analysis SHALL NOT be labeled live or ML.

#### Scenario: Keyboard operator can inspect a fixture event

- **WHEN** an operator tabs to a timeframe control or marker
- **THEN** the control exposes its pressed/label state, focus-visible outline is rendered, and activating the marker exposes a labeled event explanation
