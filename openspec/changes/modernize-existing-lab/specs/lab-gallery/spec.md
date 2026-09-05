## ADDED Requirements

### Requirement: Preserve existing backtest capabilities with explicit context
The existing lab SHALL display the selected strategy and explicit example-data identity in both dashboard and gallery views, while preserving its existing six chart components and dashboard factor evaluation.

#### Scenario: Change strategy while previewing components
- **GIVEN** the user has selected the gallery view
- **WHEN** the user selects another existing strategy
- **THEN** the previews use that strategy's existing data and the visible context identifies the selection
- **AND** returning to the dashboard retains that selection

### Requirement: Navigable component previews
The gallery SHALL expose a named index pointing to all six existing preview sections, with readable headings and keyboard-accessible navigation.

#### Scenario: Locate a component
- **GIVEN** the gallery displays its existing component previews
- **WHEN** the user activates an index link
- **THEN** the corresponding preview section is reached without losing the selected strategy

### Requirement: Accessible view switching and responsive presentation
The lab SHALL associate each view tab with its panel, support keyboard tab selection, and keep the page controls usable on a 390-pixel viewport and in the existing themes.

#### Scenario: Switch views with the keyboard
- **GIVEN** focus is on a view tab
- **WHEN** the user presses an arrow key or Home/End
- **THEN** focus and selection move to the corresponding tab and its associated panel is displayed

#### Scenario: Narrow viewport
- **GIVEN** a 390-pixel viewport
- **WHEN** the user opens either lab view
- **THEN** the document has no horizontal overflow and all controls and preview sections remain reachable
- **AND** existing data tables may retain their own internal horizontal scrolling
