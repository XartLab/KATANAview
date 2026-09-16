# Modernize the existing backtest component gallery

The user asked for delegated work to modernize the existing component library and rejected an independently rebuilt research workbench. This change improves the existing `/lab` surface, preserving its six backtest components, strategy data, chart interactions, factor evaluation and navigation.

The current gallery hides its selected strategy, presents six previews without an index, buries the fixture identity in explanatory text, and has incomplete tab semantics. Improve context, navigation, typography, preview hierarchy and responsive density in the existing implementation.

This is a visual and navigation leaf under CERE-357. It is not OpenAlice feature migration completion. Do not modify the terminal/ofc libraries, global theme, trading logic, original OpenAlice checkout or the rejected research implementation.
