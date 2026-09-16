# Vendor capability matrix — A 类静态存在性（tasks 0.3 前半）

**Vendor 版本（锁）**：Trading Terminal **v31.2.0**，internal id `36c4a425f144924fd9ef50c4e2b95f86ab93be96`，
构建时间 `2026-05-05T15:26:11.008Z`（来源：`D:/projects/workbench-kernel/packages/tv-chart/vendor/charting_library/package.json`）。
类型定义 `charting_library.d.ts` 1,104,947 字节，mtime `2026-05-20T14:55:46Z`。

**方法**：直接解析 vendor 的 `charting_library.d.ts`，抽出 `ChartingLibraryFeatureset`（148 个）与
`TradingTerminalFeatureset` 独有项（39 个）共 **187 个 featureset**，以及
`ChartingLibraryWidgetOptions`（55 个）+ `TradingTerminalWidgetOptions` 独有项（12 个）共 **67 个构造选项**，
连同各自的 `@default` 与文档注释。脚本式抽取，非人工誊抄。

**这份文件回答的问题**：采集到的目标页特征里，哪些是「改一个 featureset / option 就能兑现」的 A 类。
**它不回答**：这些开关在浏览器里实际启用后是否达到目标手感——那要 §0 采集完 + 浏览器 smoke 才有结论。

## 本仓当前实际设置（交叉核对）

`packages/tv-chart/src/trading-terminal-policy.ts` 的 `TRADING_TERMINAL_FEATURES` 关掉 8 个交易类
（`trading_account_manager`、`open_account_manager`、`dom_widget`、`order_panel`、`order_info`、
`buy_sell_buttons`、`broker_button`、`show_order_panel_on_start`）；
`components/terminal/panels/tv-terminal.tsx` 在其上再加 `right_toolbar`、`show_object_tree`。
构造选项目前只传：`locale='zh'`、`theme='Dark'`、`autosize=true`、`widgetbar`（默认 `{details:true}`，
面板未传因而右栏已整体关闭）、可选 `overrides` / `studies_overrides` / `custom_css_url`。

即 187 个 featureset 里本仓显式动过 10 个，67 个 option 里用了 7 个。其余全走 vendor 默认值——
采集结果如果与默认值不同，差异点就在下面这些表里找。

## Featureset 全表（按目标页采集清单分组）

### 顶栏 header（19）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `compare_symbol_search_spread_operators` | false | CL+TT | Shows the spread operators in the Compare Search dialog - needs to be used in conjunction to show_spread_operators |
| `display_market_status` | true | CL+TT | Hides the market status from the legend |
| `header_chart_type` | true | CL+TT | Hides the chart type button from the header |
| `header_compare` | true | CL+TT | Hides the compare button from the header |
| `header_fullscreen_button` | true | CL+TT | Hides the fullscreen button from the header |
| `header_in_fullscreen_mode` | false | CL+TT | Enables header widget DOM element in the fullscreen mode |
| `header_indicators` | true | CL+TT | Hides the indicators button from the header |
| `header_layouttoggle` | true | TT only | Shows the Select Layout button in the header |
| `header_quick_search` | true | CL+TT | Hides the quick search button from the header |
| `header_resolutions` | true | CL+TT | Hides the resolution button from the header |
| `header_saveload` | true | CL+TT | Hides save/load buttons (the feature is not part of `header_widget` featureset) |
| `header_screenshot` | true | CL+TT | Hides the screenshot button from the header |
| `header_settings` | true | CL+TT | Relates to Chart Properties button |
| `header_symbol_search` | true | CL+TT | Hides the symbol search button from the header |
| `header_undo_redo` | true | CL+TT | Hides the undo/redo button from the header |
| `header_widget` | true | CL+TT | Removes the header from the chart |
| `show_chart_property_page` | true | CL+TT | Turning this feature off disables Properties |
| `show_interval_dialog_on_key_press` | true | CL+TT | Displays a `Change interval` dialog to specify another resolution |
| `symbol_search_hot_key` | true | CL+TT | Symbol search by pressing any key |

### 左侧绘图栏 left toolbar（9）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `charting_library_debug_mode` | false | CL+TT | Enables logs |
| `drawing_templates` | true | TT only | Enables Drawing Templates on Drawing toolbar. If disabled users will still be able to apply the default settings for their selection. |
| `image_drawingtool` | — | TT only |  |
| `left_toolbar` | true | CL+TT | Hides the left toolbar aka drawings toolbar |
| `lock_visible_time_range_on_resize` | false | CL+TT | Prevents changing visible time area on chart resizing |
| `lock_visible_time_range_when_adjusting_percentage_right_margin` | — | CL+TT |  |
| `saveload_separate_drawings_storage` | — | CL+TT |  |
| `show_object_tree` | true | CL+TT | Shows the object tree button in the left or right panel depending on the product and configuration |
| `snapshot_trading_drawings` | false | CL+TT | Includes orders/positions/executions in the screenshot |

### 右侧栏 widgetbar（9）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `add_to_watchlist` | true | TT only | Enables "Add symbol to Watchlist" item in the menu |
| `dom_widget` | false | TT only | Enables DOM widget visibility |
| `keep_object_tree_widget_in_right_toolbar` | false | TT only | Keeps Object Tree widget in the right toolbar. If the right toolbar is not enabled this feature will have no effect. |
| `multiple_watchlists` | true | TT only | Enables creating of multiple watchlists |
| `right_toolbar` | true | TT only | Shows the right buttons toolbar |
| `show_dom_first_time` | false | CL+TT | Shows DOM panel when a user opens the Chart for the first time |
| `watchlist_cross_tab_sync` | — | TT only |  |
| `watchlist_import_export` | true | TT only | Enables watchlist export and import |
| `watchlist_sections` | — | TT only |  |

### 底栏 / 时间轴（7）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `countdown` | true | CL+TT | Displays a countdown label on a price scale |
| `datasource_copypaste` | true | CL+TT | Enables copying of drawings and studies |
| `go_to_date` | true | CL+TT | Allows you to jump to a particular bar using 'Go to' dialog |
| `remove_library_container_border` | true | CL+TT | Sets the border style to 0px & padding to 1px |
| `seconds_resolution` | false | CL+TT | Enables the support of resolutions that start from 1 second |
| `tick_resolution` | false | CL+TT | Enables the support of tick resolution |
| `timeframes_toolbar` | true | CL+TT | Hide the timeframe toolbar at the bottom of the chart |

### 交易 trading（20）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `always_pass_called_order_to_modify` | false | TT only | If a bracket order is modified, the terminal passes its parent order to `modifyOrder`. The featureset disables this behavior |
| `border_around_the_chart` | true | CL+TT | Adds a 2px padding to the chart |
| `broker_button` | true | TT only | Shows the Broker Button in Legend |
| `buy_sell_buttons` | true | TT only | Shows the Buy/Sell Buttons in Legend |
| `chart_crosshair_menu` | true | TT only | Enables the "plus" button on the price scale for quick trading |
| `chart_hide_close_order_button` | false | TT only | Hide the close button for order |
| `chart_hide_close_position_button` | false | TT only | Hide the close button for position |
| `chart_property_page_trading` | true | CL+TT | This feature is for the Trading Platform only |
| `open_account_manager` | true | TT only | Keeps the Account Manager opened by default |
| `order_info` | true | TT only | Shows the Order info section in the Order Ticket |
| `order_panel` | true | TT only | Shows the Order Panel |
| `order_panel_close_button` | true | TT only | Shows close Order Panel button |
| `order_panel_undock` | true | TT only | Shows the Undock button in the Order Panel Settings |
| `show_order_panel_on_start` | false | TT only | Order Panel is visible when the chart opens |
| `show_symbol_logo_in_account_manager` | — | TT only |  |
| `show_symbol_logo_in_cancel_order_dialog` | — | TT only |  |
| `show_symbol_logo_in_close_position_dialog` | — | TT only |  |
| `show_trading_notifications_history` | true | TT only | Enables the Notifications Log tab in the bottom panel |
| `trading_account_manager` | true | TT only | Shows the Account Manager Widget |
| `trading_notifications` | true | TT only | Shows trading notifications on the chart |

### 指标 studies（14）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `always_show_study_symbol_input_values_in_legend` | — | CL+TT |  |
| `create_volume_indicator_by_default` | true | CL+TT | Add the volume indicator upon initialisation of the chart |
| `create_volume_indicator_by_default_once` | true | CL+TT | Prevent the volume indicator from being recreated when an instrument or a resolution is switched |
| `dont_show_boolean_study_arguments` | false | CL+TT | Hides true/false study arguments |
| `hide_last_na_study_output` | false | CL+TT | Hides last n/a study output data |
| `hide_main_series_symbol_from_indicator_legend` | true | CL+TT | Hide the optional symbol input value from the indicator's legend if 'Main chart symbol' option is selected |
| `insert_indicator_dialog_shortcut` | true | CL+TT | Enables insert indicator dialog shortcut (/) |
| `show_average_close_price_line_and_label` | false | CL+TT | Hide the visibility settings of the label and the average close price line |
| `show_symbol_logo_for_compare_studies` | — | CL+TT |  |
| `studies_extend_time_scale` | — | CL+TT | Enable studies to extend the time scale, if enabled in the study metainfo |
| `studies_symbol_search_spread_operators` | false | CL+TT | Shows the spread operators for Studies - needs to be used in conjunction to show_spread_operators |
| `study_overlay_compare_legend_option` | false | CL+TT | Applies symbol display mode (ticker/description) to overlay/compare studies in the status line |
| `study_symbol_ticker_description` | false | CL+TT | Applies symbol display mode (ticker/description) to indicator inputs in the status line |
| `study_templates` | false | CL+TT | Enables a button in the header to load/save `Indicator template` |

### 价格轴 / 图表区（38）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `always_show_legend_values_on_mobile` | — | CL+TT |  |
| `axis_pressed_mouse_move_scale` | true | CL+TT | If enabled, axis scaling with left mouse button pressed is allowed |
| `chart_property_page_right_margin_editor` | true | CL+TT | Shows the right margin editor in the setting dialog |
| `chart_property_page_scales` | true | CL+TT | Allows overrides for the price scale |
| `chart_style_hilo` | true | CL+TT | Adds High-low option to chart style controls |
| `chart_style_hilo_last_price` | false | CL+TT | Enables last price line and price axis label on High-low chart style |
| `clear_price_scale_on_error_or_empty_bars` | true | CL+TT | Clear pane price scales when the main series has an error or has no bars. |
| `delete_button_in_legend` | true | CL+TT | Removes the delete button |
| `disable_legend_inplace_resolution_change` | false | CL+TT | Disables the ability to in-place change the resolution of a series in the legend. |
| `disable_legend_inplace_symbol_change` | false | CL+TT | Disables the ability to in-place change the symbol of a series or study in the legend. |
| `display_legend_on_all_charts` | false | CL+TT | Display legend on all diagrams regardless of crosshair synchronization |
| `edit_buttons_in_legend` | true | CL+TT | Removes all buttons from the legend except the ellipsis menu |
| `end_of_period_timescale_marks` | false | CL+TT | Toggles the timeline marks to display the bar's end time |
| `format_button_in_legend` | true | CL+TT | Removes the cog icon for accessing chart/indicator's settings |
| `hide_object_tree_and_price_scale_exchange_label` | false | CL+TT | Show/Hide the exchange label from the displayed label |
| `hide_price_scale_global_last_bar_value` | false | CL+TT | Hide the global last price label on price scale if last bar is outside of visible range |
| `hide_price_scale_if_all_sources_hidden` | — | TT only | Hide price scales when all sources attached to the price scale are hidden. |
| `hide_resolution_in_legend` | false | CL+TT | Hide the interval (D, 2D, W, M, etc.) in the chart legend and the data window |
| `hide_unresolved_symbols_in_legend` | false | CL+TT | Hide unresolved symbols in the chart legend and the data window |
| `legend_bar_change_colors_based_on_value` | — | CL+TT |  |
| `legend_context_menu` | true | CL+TT | Doesn't display the context menu when right clicking on the legend |
| `legend_inplace_edit` | true | CL+TT | Enables the ability to in-place edit of studies or series in legend. |
| `legend_last_day_change` | false | TT only | Adds the _Last day change values_ option to the _Chart Settings_ dialog in the UI. This option allows users to show/hide the last day change values in |
| `legend_widget` | true | CL+TT | Disabling this feature hides the legend widget |
| `main_series_scale_menu` | true | CL+TT | Displays the settings button in the bottom right corner of the chart |
| `mouse_wheel_scale` | true | CL+TT | If enabled, series scaling with a mouse wheel is enabled |
| `object_tree_legend_mode` | true | CL+TT | Display object tree button in the legend at a small width |
| `pinch_scale` | true | CL+TT | If enabled, series scaling with pinch/zoom gestures (this option is supported on touch devices) is enabled |
| `pricescale_currency` | false | CL+TT | Displays the currency in which the instrument is traded on the price axes |
| `pricescale_unit` | false | CL+TT | Displays the unit in which the instrument is traded on the price axes |
| `scales_context_menu` | true | CL+TT | Doesn't display the context menu when right clicking on either price scale or timescale |
| `scales_date_format` | true | CL+TT | Displays Date Format selector in Chart Settings |
| `scales_time_hours_format` | true | CL+TT | Displays Time Format selector in Chart Settings |
| `secondary_series_extend_time_scale` | false | CL+TT | Enables a feature to allow an additional series to extend the time scale |
| `show_hide_button_in_legend` | true | CL+TT | Removes the eye button that hides/shows a chart |
| `show_last_price_and_change_only_in_series_legend` | false | TT only | Show only the last price and change values in the main series legend |
| `show_symbol_logo_in_legend` | — | CL+TT |  |
| `use_last_visible_bar_value_in_legend` | false | CL+TT | Use the last (rightmost) visible bar value in the legend |

### 多图 / 布局（4）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `confirm_overwrite_if_chart_layout_with_name_exists` | false | CL+TT | By default many chart layouts can be saved with the same name. If this feature is enabled then the library will prompt to confirm overwriting chart la |
| `save_chart_properties_to_local_storage` | true | CL+TT | Can be disabled to forbid storing chart properties to the localstorage while allowing to save other properties. The other properties are favorites in  |
| `support_multicharts` | true | TT only | Enables context menu actions (Clone, Sync) related to Multiple Chart Layout |
| `use_localstorage_for_settings` | true | CL+TT | Allows storing all properties (including favorites) to the localstorage |

### 手感 / 交互（11）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `aria_crosshair_price_description` | — | CL+TT |  |
| `chart_scroll` | true | CL+TT | Allows chart scrolling |
| `chart_zoom` | true | CL+TT | Allows chart zooming |
| `context_menus` | true | CL+TT | Doesn't display any context menu when right clicking anywhere in the UI |
| `disable_pulse_animation` | — | CL+TT |  |
| `horz_touch_drag_scroll` | true | CL+TT | If enabled, the chart handles horizontal pointer movements on touch screens. In this case the webpage is not scrolled. If disabled, the webpage is scr |
| `mouse_wheel_scroll` | true | CL+TT | If enabled, chart scrolling with horizontal mouse wheel is enabled |
| `pressed_mouse_move_scroll` | true | CL+TT | If enabled, chart scrolling with left mouse button pressed is allowed |
| `right_bar_stays_on_scroll` | true | CL+TT | Determines the behavior of Zoom feature: bar under the mouse cursor stays in the same place if this feature is disabled |
| `show_zoom_and_move_buttons_on_touch` | false | CL+TT | On touch device show the zoom and move buttons at the bottom of the chart |
| `vert_touch_drag_scroll` | true | CL+TT | If enabled, the chart handles vertical pointer movements on touch screens. In this case the webpage is not scrolled. If disabled, the webpage is scrol |

### 移动端 / 触屏（1）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `adaptive_logo` | true | CL+TT | Allows you to hide 'charts by TradingView' text on small-screen devices |

### 其余（55）

| featureset | 默认 | 版本 | 说明 |
|---|---|---|---|
| `accessible_keyboard_shortcuts` | false | CL+TT | Replace Alt + Z with Tab, Tab with Shift + Arrow right, Shift + Tab with Shift + Arrow left |
| `allow_arbitrary_symbol_search_input` | — | CL+TT |  |
| `aria_detailed_chart_descriptions` | — | CL+TT |  |
| `auto_enable_symbol_labels` | true | CL+TT | Displays Symbol Name Label when comparing Symbols |
| `chart_drag_export` | — | CL+TT |  |
| `chart_template_storage` | — | CL+TT | Enable saving/loading of chart templates. |
| `constraint_dialogs_movement` | true | CL+TT | Keeps the dialogs within the chart |
| `control_bar` | true | CL+TT | Relates to the navigation buttons at the bottom of the chart |
| `cropped_tick_marks` | true | CL+TT | If disabled, partially visible price labels on price axis will be hidden |
| `custom_resolutions` | false | CL+TT | If enabled, there is a possibility to add custom resolutions |
| `determine_first_data_request_size_using_visible_range` | false | CL+TT | By default the chart will request a small (fixed) number of bars for the initial data request when the chart is first created. If this feature is enab |
| `disable_resolution_rebuild` | false | CL+TT | Shows bar time exactly as provided by the data feed with no adjustments |
| `fix_left_edge` | false | CL+TT | Prevents scrolling to the left of the first historical bar |
| `hide_exponentiation_spread_operator` | false | CL+TT | Hide exponentiation spread operator (^) in the Symbol Search dialog |
| `hide_image_invalid_symbol` | false | CL+TT | Hide image shown to illustrate symbol is invalid |
| `hide_left_toolbar_by_default` | false | CL+TT | Hides left toolbar when a user opens the Chart for the first time |
| `hide_reciprocal_spread_operator` | false | CL+TT | Hide reciprocal spread operator (1/x) in the Symbol Search dialog |
| `hide_right_toolbar` | false | TT only | Hide the right_toolbar when initialising the chart. Can be expanded using the widgetBar API {@link IWidgetbarApi} |
| `hide_right_toolbar_tabs` | false | TT only | Hide the tabs within the right toolbar |
| `iframe_loading_compatibility_mode` | — | CL+TT |  |
| `iframe_loading_same_origin` | — | CL+TT |  |
| `inactivity_gaps` | — | CL+TT |  |
| `items_favoriting` | true | CL+TT | Disabling this feature hides "Favorite this item" icon for Drawings and Intervals |
| `library_custom_color_themes` | — | CL+TT |  |
| `long_press_floating_tooltip` | — | CL+TT |  |
| `low_density_bars` | false | CL+TT | Allows zooming in to show up to one bar in the viewport |
| `move_logo_to_main_pane` | false | CL+TT | Places the logo on the main series pane instead of the bottom pane |
| `no_min_chart_width` | false | CL+TT | Disables minimum chart width limitation |
| `pane_context_menu` | true | CL+TT | Doesn't display the context menu when right clicking on the chart |
| `popup_hints` | true | CL+TT | Displays popup hints about possible mouse/shortcuts/UI actions |
| `pre_post_market_price_line` | — | TT only |  |
| `pre_post_market_sessions` | false | CL+TT | Enable pre and post market session support |
| `prefer_quote_short_name` | — | TT only |  |
| `prefer_symbol_name_over_fullname` | — | TT only |  |
| `property_pages` | true | CL+TT | Disables all property pages |
| `request_only_visible_range_on_reset` | — | CL+TT |  |
| `save_shortcut` | true | CL+TT | Enables the save shortcut |
| `shift_visible_range_on_new_bar` | true | CL+TT | If disabled, adding a new bar zooms out the chart preserving the first visible point. Otherwise the chart is scrolled one point to the left when a new |
| `show_exchange_logos` | — | CL+TT |  |
| `show_percent_option_for_right_margin` | false | CL+TT | Show the option to specify the default right margin in percentage within chart settings dialog |
| `show_right_widgets_panel_by_default` | true | CL+TT | Opens right widget toolbar on first launch |
| `show_spread_operators` | false | CL+TT | Shows the spread operators in the Symbol Search dialog |
| `show_symbol_logos` | — | CL+TT |  |
| `side_toolbar_in_fullscreen_mode` | false | CL+TT | This enables Drawings Toolbar in the fullscreen mode |
| `source_selection_markers` | true | CL+TT | Disables selection markers for series and indicators |
| `static_dom` | — | TT only |  |
| `symbol_info` | true | CL+TT | Enables the symbol info dialog |
| `symbol_info_long_description` | — | CL+TT | Enable long symbol descriptions to be shown in the main series and compare studies legends, if provided in the symbol info data. |
| `symbol_info_price_source` | — | CL+TT | Enable symbol price source to be shown in the main series and compare studies legends, if provided in the symbol info data. |
| `timezone_menu` | true | CL+TT | Disables timezone context menu |
| `two_character_bar_marks_labels` | false | CL+TT | Display at most two characters in bar marks. The default behavior is to only display one character |
| `uppercase_instrument_names` | true | CL+TT | Disabling this feature allows a user to enter case-sensitive symbols |
| `use_na_string_for_not_available_values` | false | CL+TT | Show a literal "n/a" for not available values instead of "∅" |
| `use_symbol_name_for_header_toolbar` | — | CL+TT |  |
| `volume_force_overlay` | true | CL+TT | Places Volume indicator on the same pane with the main series |

## Widget 构造选项全表（67 个）

| option | 类型 | 默认 | 说明 |
|---|---|---|---|
| `additional_symbol_info_fields` | `AdditionalSymbolInfoField[]` | — | An optional field containing an array of custom symbol info fields to be shown in the Security Info dialog. Refer to [Symbology](https://www |
| `auto_save_delay` | `number` | — | A threshold delay in seconds that is used to reduce the number of `onAutoSaveNeeded` calls. |
| `autosize` | `boolean` | false | Boolean value showing whether the chart should use all the available space in the container and resize when the container itself is resized. |
| `broker_config` | `SingleBrokerMetaInfo` | — |  |
| `brokerConfig` | `SingleBrokerMetaInfo` | — | @deprecated Defines the [configuration flags](https://www.tradingview.com/charting-library-docs/latest/trading_terminal/trading-concepts/tra |
| `charts_storage_api_version` | `AvailableSaveloadVersions` | — | A version of your backend. Supported values are: `"1.0"` | `"1.1"`. Study Templates are supported starting from version `"1.1"`. |
| `charts_storage_url` | `string` | — | Set the storage URL endpoint for use with the high-level saving/loading chart API. Refer to [Save and load REST API](https://www.tradingview |
| `client_id` | `string` | — | Set the client ID for the high-level saving / loading charts API. Refer to [Saving and Loading Charts](https://www.tradingview.com/charting- |
| `compare_symbols` | `CompareSymbol[]` | — | an array of custom compare symbols for the Compare window. Example: |
| `container` | `HTMLElement | string` | — | The `container` can either be a reference to an attribute of a DOM element inside which the iframe with the chart will be placed or the `HTM |
| `context_menu` | `ContextMenuOptions` | — | Use this property to override the [context menu](https://www.tradingview.com/charting-library-docs/latest/ui_elements/context-menu). You can |
| `custom_chart_description_function` | `ChartDescriptorFunction` | — | Use this property to set your own chart description function. `context` will be passed to the function. This description is read aloud by sc |
| `custom_css_url` | `string` | — | Adds your custom CSS to the chart. `url` should be an absolute or relative path to the `static` folder. |
| `custom_font_family` | `string` | — | Changes the font family used on the chart including the [time scale](https://www.tradingview.com/charting-library-docs/latest/ui_elements/Ti |
| `custom_formatters` | `CustomFormatters` | — | Custom formatters for adjusting the display format of price, date, and time values. Example: **Remark**: `tickMarkFormatter` must display th |
| `custom_indicators_getter` | `(PineJS: PineJS) => Promise<readonly (CustomIndicator | Stud` | — | Function that returns a Promise object with an array of your custom indicators. `PineJS` variable will be passed as the first argument of th |
| `custom_themes` | `CustomThemes` | — | Custom theme colors to override the default light and dark themes. For more information on custom themes, refer to the [Custom themes API](h |
| `custom_timezones` | `CustomAliasedTimezone[]` | — | List of custom time zones. Refer to [Timezones](https://www.tradingview.com/charting-library-docs/latest/ui_elements/timezones) for more inf |
| `custom_translate_function` | `CustomTranslateFunction` | — | Use this property to set a custom translation function for UI strings. It accepts the original text, the singular form of the text, and the  |
| `datafeed` | `IBasicDataFeed | (IBasicDataFeed & IDatafeedQuotesApi)` | — | JavaScript object that implements the datafeed interface ({@link IBasicDataFeed}) to supply the chart with data. See [Connecting Data](https |
| `debug` | `boolean` | — | Setting this property to `true` makes the library write detailed [Datafeed API](https://www.tradingview.com/charting-library-docs/latest/con |
| `debug_broker` | `BrokerDebugMode` | — | Setting this property makes the library write detailed [Broker API](https://www.tradingview.com/charting-library-docs/latest/trading_termina |
| `disabled_features` | `ChartingLibraryFeatureset[]` | — | The array containing names of features that should be disabled by default. `Feature` means part of the functionality of the chart (part of t |
| `disabled_features` | `TradingTerminalFeatureset[]` | — | The array containing names of features that should be disabled by default. `Feature` means part of the functionality of the chart (part of t |
| `drawings_access` | `AccessList` | — | You can hide some drawings from the toolbar or add custom restrictions for applying them to the chart. This property has the same structure  |
| `enabled_features` | `ChartingLibraryFeatureset[]` | — | The array containing names of features that should be enabled by default. `Feature` means part of the functionality of the chart (part of th |
| `enabled_features` | `TradingTerminalFeatureset[]` | — | The array containing names of features that should be enabled by default. `Feature` means part of the functionality of the chart (part of th |
| `favorites` | `Favorites<ChartTypeFavorites>` | — | Elements that should be marked as favorites for a new browser or user. You can use this property to specify default favorite chart types, dr |
| `favorites` | `Favorites<TradingTerminalChartTypeFavorites>` | — | See {@link ChartingLibraryWidgetOptions.favorites} |
| `fullscreen` | `boolean` | false | Boolean value showing whether the chart should use all the available space in the window. |
| `header_widget_buttons_mode` | `HeaderWidgetButtonsMode` | — | An additional optional field to change the look and feel of buttons on the top toolbar. By default (if option is omitted) header will be in  |
| `height` | `number` | — | The desired height of a widget. Please make sure that there is enough space for the widget to be displayed correctly. **Remark**: If you wan |
| `image_storage_adapter` | `IImageStorageAdapter` | — | EXPERIMENTAL. Customise the storage of image data for the image drawing tool. By default images have no size limit and are saved in the char |
| `interval` | `ResolutionString` | — | The default interval for the chart. Example: |
| `library_path` | `string` | — | A path to a `static` folder. * If you would like to host the library on a separate origin to the page containing the chart then please view  |
| `load_last_chart` | `boolean` | — | Set to `true` to automatically load the user's most recently saved [chart layout](https://www.tradingview.com/charting-library-docs/latest/s |
| `loading_screen` | `LoadingScreenOptions` | — | Customization of the loading spinner. Value is an object with the following possible keys: * `backgroundColor` * `foregroundColor` Example: |
| `locale` | `LanguageCode` | — | Locale to be used by the library. See [Localization](https://www.tradingview.com/charting-library-docs/latest/configuration/Localization) se |
| `news_provider` | `GetNewsFunction` | — | Use this property to connect any custom news source to the _News_ widget. To do this, you should specify {@link GetNewsFunction} that the li |
| `nonce` | `string` | — | A cryptographic nonce (number used once) for Content Security Policy (CSP) compliance. When provided, the library applies this nonce to all  |
| `numeric_formatting` | `NumericFormattingParams` | — | The object containing formatting options for numbers. The only possible option is `decimal_sign` currently. |
| `overrides` | `Partial<WidgetOverrides>` | — | Override values for the default widget properties You can override most of the properties (which also may be edited by user through UI) usin |
| `restConfig` | `RestBrokerConnectionInfo` | — |  |
| `rss_news_feed` | `RssNewsFeedParams` | — | Use this property to connect a RSS feed to the _News_ widget. To do this, specify a {@link RssNewsFeedParams} object that should contain at  |
| `rss_news_title` | `string` | — | Title for the News Widget |
| `save_load_adapter` | `IExternalSaveLoadAdapter` | — | An object containing the save/load functions. It is used to implement a custom save/load algorithm. Refer to [API handlers](https://www.trad |
| `saved_data` | `object` | — | An object containing a saved [chart layout](https://www.tradingview.com/charting-library-docs/latest/saving_loading/#chart-layouts). Use thi |
| `saved_data_meta_info` | `SavedStateMetaInfo` | — | JS object containing saved chart content meta info. |
| `settings_adapter` | `ISettingsAdapter` | — | An object that contains set/remove functions. Use it to save [user settings](https://www.tradingview.com/charting-library-docs/latest/saving |
| `settings_overrides` | `Overrides` | — | The object that contains new values for values saved to the settings. These overrides will replace any matching values from the settings, re |
| `snapshot_url` | `string` | — | This URL is used to send a POST request with binary chart snapshots when a user clicks the [snapshot](https://www.tradingview.com/charting-l |
| `studies_access` | `AccessList` | — | You can hide some studies from the toolbar or add custom restrictions for applying them to the chart. @example |
| `studies_overrides` | `Partial<StudyOverrides>` | — | Use this option to customize the style or inputs of the indicators. You can also customize the styles and inputs of the `Compare` series usi |
| `study_count_limit` | `number` | — | Maximum amount of studies allowed at one time within the layout. Minimum value is 2. |
| `symbol` | `string` | — | The default symbol for the chart. Example: |
| `symbol_search_complete` | `SymbolSearchCompleteOverrideFunction` | — | Use this property to set a function to override the symbol input from the [Symbol Search](https://www.tradingview.com/charting-library-docs/ |
| `symbol_search_request_delay` | `number` | — | A threshold delay in milliseconds that is used to reduce the number of search requests when the user enters the symbol name in the [Symbol S |
| `theme` | `ThemeName` | — | Set predefined custom theme color for the chart. Supported values are: `"light"` | `"dark"`. |
| `time_frames` | `TimeFrameItem[]` | — | List of visible time frames that can be selected at the bottom of the chart. See [Time frame toolbar](https://www.tradingview.com/charting-l |
| `time_scale` | `TimeScaleOptions` | — | An additional optional field to add more bars on screen. Example: |
| `timeframe` | `TimeframeOption` | — | Sets the default time frame of the chart. The time frame can be relative to the current date, or a range. A relative time frame is a number  |
| `timezone` | `"exchange" | Timezone` | — | Default time zone of the chart. The time on the timescale is displayed according to this time zone. See the [list of supported time zones](h |
| `toolbar_bg` | `string` | — | Background color of the toolbars. |
| `trading_customization` | `TradingCustomization` | — |  |
| `user_id` | `string` | — | Set the user ID for the high-level saving / loading charts API. Refer to [Saving and Loading Charts](https://www.tradingview.com/charting-li |
| `widgetbar` | `WidgetBarParams` | — | Settings for the widget panel on the right side of the chart. Watchlist, news, details and data window widgets on the right side of the char |
| `width` | `number` | — | The desired width of a widget. Please make sure that there is enough space for the widget to be displayed correctly. **Remark**: If you want |
