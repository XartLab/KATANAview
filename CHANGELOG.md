# Changelog

All notable changes to KatanaConsole, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0, behaviour and saved-workspace formats may
still change; breaking changes are marked **Breaking** under *Changed*.

Changes to the chart engine are recorded in its own [changelog](packages/chart/CHANGELOG.md).

## [Unreleased]

Nothing has been released yet. This entry describes what the application does today.

### Added

- **Workspaces you shape yourself.** Split layouts, panel tabs, linked groups that keep panels
  on the same instrument, settings, templates and persistence across reloads.
- **One panel contract.** Every panel declares its settings, columns, toolbar tools, layers and
  body; the settings dialog, the nine template actions, column and toolbar customisation,
  context menus and empty states come from the shared panel kit.
- **The chart panel.** KatanaViewChart with chart styles, intervals, indicators (with an
  indicator dialog and an object tree), a symbol block and a legend.
- **Live Binance market data.** Spot and USDⓈ-M perpetual futures through public APIs, with
  no account or API key, turned on under **菜单 › 连接**. The instrument directory and symbol
  search come from the market package.
- **An agent interface.** `window.katana` reads application state and changes panels through
  the same controller as the UI, with an action log.
- **Honest empty states.** Panels without a connection, an instrument or an implementation say
  so; the application never shows sample data.
