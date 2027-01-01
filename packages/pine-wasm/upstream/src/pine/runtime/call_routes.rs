//! The families of builtins that evaluate a call, as methods the interpreter reaches two ways: the
//! long chain in `Session::call` asks each family in turn, and a call that `call_binding` gave a
//! `Route` goes straight to its family. Both run the same code, so a routed call can only be faster,
//! never different.

use super::session::Session;
use super::types::RuntimeContext;
use super::value::RuntimeValue;
use crate::pine::syntax::ast::{Argument, Expression, Route};
use crate::pine::syntax::token::{Diagnostic, DiagnosticCategory, SourceRange};
use crate::pine::{
    builtins::alert, builtins::math, builtins::strings, builtins::ta, outputs::drawings,
    outputs::visuals, strategy::builtins,
};

impl Session {
    /// Evaluates a call that was routed to `route`. `None` means the family does not take it after
    /// all (only the families that can say so, which are the ones that answer `Option` themselves),
    /// and the caller falls back to the chain.
    pub(crate) fn call_routed(
        &mut self,
        route: Route,
        name: &str,
        arguments: &[Argument],
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<Option<RuntimeValue>, Diagnostic> {
        debug_assert_eq!(
            super::call_binding::route_of(name),
            Some(route),
            "{name} is routed to a family that does not own it"
        );
        match route {
            Route::Scalar => self.scalar_call(name, arguments, range, context),
            Route::Collection => self.collection_call(name, arguments, range, context),
            Route::Math => self.math_call(name, arguments, context).map(Some),
            Route::Strings => self.strings_call(name, arguments, range, context).map(Some),
            Route::TaTable => self.ta_table_call(name, arguments, site, range, context).map(Some),
            Route::TaExtra => self.extra_ta_call(name, arguments, site, range, context),
            Route::TaInline => self
                .inline_call(name, arguments, site, range, context)
                .map(Some),
            Route::StrategyTrade => self
                .strategy_trade_call(name, arguments, range, context)
                .map(Some),
            Route::Input => self.input_call(name, site, range, context).map(Some),
            Route::Drawings => self
                .drawings_call(name, arguments, range, context)
                .map(Some),
            Route::Visuals => self
                .visuals_call(name, arguments, site, range, context)
                .map(Some),
            Route::Strategy => self
                .strategy_call(name, arguments, range, context)
                .map(Some),
            Route::Alert => self
                .alert_call(name, arguments, site, range, context)
                .map(Some),
        }
    }

    pub(crate) fn math_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let values = self.eval_all(arguments, context)?;
        Ok(math::call(name, &values, self.mintick))
    }

    pub(crate) fn strings_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let values = self.eval_all(arguments, context)?;
        strings::call(name, &values, range, self.mintick)
    }

    /// Bind to stack slots in declaration order, evaluating each expression once in source order.
    fn ta_args<const N: usize>(
        &mut self,
        arguments: &[Argument],
        parameters: [&str; N],
        context: &mut RuntimeContext,
    ) -> Result<[RuntimeValue; N], Diagnostic> {
        let mut values = [const { RuntimeValue::Na }; N];
        for (slot, expression) in ta::call::operands(arguments, &parameters) {
            values[slot] = self.eval(expression, context)?;
        }
        Ok(values)
    }

    /// The `ta.*` functions `ta::evaluate` computes from one source and a length.
    pub(crate) fn ta_table_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let default_source = match name {
            "ta.highest" | "ta.highestbars" => Some("high"),
            "ta.lowest" | "ta.lowestbars" => Some("low"),
            _ => None,
        };
        let key = self.site_key(site, context);
        if name == "ta.macd" {
            let [source, fast, slow, signal] = self.ta_args(arguments, ta::call::MACD_PARAMS, context)?;
            let lengths = [fast, slow, signal].map(|v| v.int_value().unwrap_or(0));
            let state = self.working.ta_states.entry(key).or_default();
            let initial = state.macd_lengths.get_or_insert(lengths);
            if let Some(index) = initial.iter().zip(lengths).position(|(&a, b)| a != b) {
                let param = ta::call::MACD_PARAMS[index + 1];
                return Err(Diagnostic::error(
                    "PINE4030",
                    DiagnosticCategory::Runtime,
                    format!("Cannot change '{param}' in 'ta.macd' between bars. Expected 'simple int'."),
                    range,
                ));
            }
            let [fast, slow, signal] = lengths;
            return Ok(ta::evaluate_macd(&source, fast, slow, signal, state));
        }
        if matches!(name, "ta.stdev" | "ta.variance") {
            let [source, length_val, biased] =
                self.ta_args(arguments, ["source", "length", "biased"], context)?;
            let length = length_val.int_value().unwrap_or(0);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate(name, &source, &biased, length, state));
        }
        let [source, second] = if let Some(field) = default_source
            && arguments.len() == 1
            && arguments[0].name.as_deref() != Some("source")
        {
            let [length] = self.ta_args(arguments, ["length"], context)?;
            [
                self.market(field, context).unwrap_or(RuntimeValue::Na),
                length,
            ]
        } else {
            let params = match name {
                "ta.cross" | "ta.crossover" | "ta.crossunder" => ["source1", "source2"],
                _ => ["source", "length"],
            };
            self.ta_args(arguments, params, context)?
        };
        let length = second.int_value().unwrap_or(0);
        let state = self.working.ta_states.entry(key).or_default();
        Ok(ta::evaluate(name, &source, &second, length, state))
    }

    pub(crate) fn drawings_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let args = self.eval_args(arguments, context)?;
        drawings::call(
            name,
            &args,
            &mut self.working,
            &context.bar,
            self.bar_seconds,
            &self.drawing_limits,
            range,
        )
    }

    pub(crate) fn visuals_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let mut args = self.eval_args(arguments, context)?;
        // Older scripts plotted the single Supertrend line directly. Keep tuple destructuring intact.
        if name == "plot" {
            for (i, arg) in arguments.iter().enumerate() {
                if (arg.name.as_deref() == Some("series") || (i == 0 && arg.name.is_none()))
                    && matches!(&arg.value, Expression::Call { name, .. } if name == "ta.supertrend")
                    && let RuntimeValue::Tuple(parts) = &mut args[i].value
                {
                    args[i].value = parts.swap_remove(0);
                }
            }
        }
        let key = self.site_key(site, context);
        visuals::call(name, &args, key, &mut self.working, range)
    }

    pub(crate) fn strategy_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let args = self.eval_args(arguments, context)?;
        let is_strategy = self.program.declaration.script_type
            == crate::pine::compiler::program::ScriptType::Strategy;
        builtins::call(name, &args, &mut self.working, is_strategy, range)
    }

    pub(crate) fn alert_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        // A request evaluates another series, and the chart's own run is what fires alerts: an event
        // from a slice or a function the expression calls would repeat the chart's and use up its
        // once-per-bar ledger.
        if self.security_depth > 0 {
            return Ok(RuntimeValue::Void);
        }
        let args = self.eval_args(arguments, context)?;
        let key = self.site_key(site, context);
        if let Some(event) = alert::call(
            name,
            &args,
            key,
            &mut self.working,
            &context.flags,
            &mut self.once_per_bar_ledger,
            &self.symbol,
            self.mintick,
            self.bar_seconds,
            &context.bar,
            range,
        )? {
            self.emit(event);
        }
        Ok(RuntimeValue::Void)
    }

    /// The declaration and input builtins are no-ops here (their values are read at compile time).
    pub(crate) fn input_call(
        &mut self,
        name: &str,
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        match name {
            "indicator" | "strategy" | "library" => Ok(RuntimeValue::Na),
            _ => self.input_value(site, range, context),
        }
    }

    pub(crate) fn strategy_trade_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        let number = self.arg_value(arguments, 0, Some("trade_num"), context)?;
        builtins::trade_property(
            name,
            number.int_value(),
            &self.working.broker,
            context.bar.close,
        )
        .ok_or_else(|| {
            Diagnostic::error(
                "PINE4007",
                DiagnosticCategory::Runtime,
                format!("Unknown or unsupported function '{name}'."),
                range,
            )
        })
    }

    /// The functions `call_binding::INLINE` lists: computed here rather than in a table of their own.
    pub(crate) fn inline_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
        site: usize,
        range: SourceRange,
        context: &mut RuntimeContext,
    ) -> Result<RuntimeValue, Diagnostic> {
        if matches!(name, "ta.sar" | "ta.supertrend") {
            let values = if name == "ta.sar" {
                self.ta_args(arguments, ["start", "inc", "max"], context)?
            } else {
                let [factor, period] = self.ta_args(arguments, ["factor", "atrPeriod"], context)?;
                [factor, period, RuntimeValue::Na]
            };
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_price(name, &values, &context.bar, state));
        }
        if name == "fixnan" {
            let source = self.arg_value(arguments, 0, Some("source"), context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_fixnan(&source, state));
        }
        if name == "ta.tr" {
            let [handle_na] = self.ta_args(arguments, ["handle_na"], context)?;
            let previous_close = self
                .working
                .histories
                .get("close")
                .and_then(|closes| closes.last())
                .and_then(RuntimeValue::number);
            return Ok(match (previous_close, handle_na.bool()) {
                (Some(prev), _) => RuntimeValue::Float(ta::true_range(&context.bar, Some(prev))),
                (None, Some(true)) => RuntimeValue::Float(ta::true_range(&context.bar, None)),
                (None, _) => RuntimeValue::Na,
            });
        }
        if name == "runtime.error" {
            let message = self.arg_value(arguments, 0, Some("message"), context)?;
            let text = match message {
                RuntimeValue::String(text) => text,
                _ => "runtime.error()".to_owned(),
            };
            return Err(Diagnostic::error(
                "PINE4030",
                DiagnosticCategory::Runtime,
                text,
                range,
            ));
        }
        if name == "ta.barssince" {
            let [condition] = self.ta_args(arguments, ["condition"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_barssince(&condition, state));
        }
        if name == "ta.vwap" {
            let [price, anchor, multiplier] =
                self.ta_args(arguments, ["source", "anchor", "stdev_mult"], context)?;
            let price = price.number().unwrap_or(context.bar.close);
            let anchor = anchor.bool();
            let multiplier = multiplier.number();
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_vwap(
                price,
                &context.bar,
                anchor,
                multiplier,
                state,
            ));
        }
        if name == "ta.dmi" {
            let [di, smoothing] = self.ta_args(arguments, ["diLength", "adxSmoothing"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_dmi(
                state,
                &context.bar,
                di.int_value().unwrap_or(0),
                smoothing.int_value().unwrap_or(0),
            ));
        }
        if name == "ta.cum" {
            let [source] = self.ta_args(arguments, ["source"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_cum(&source, state));
        }
        if name == "ta.correlation" {
            let [first, second, length] =
                self.ta_args(arguments, ["source1", "source2", "length"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_correlation(
                &first,
                &second,
                length.int_value().unwrap_or(0),
                state,
            ));
        }
        if name == "ta.atr" {
            let [length] = self.ta_args(arguments, ["length"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_atr(
                state,
                &context.bar,
                length.int_value().unwrap_or(14),
            ));
        }
        if name == "ta.bb" {
            let [source, length, multiplier] =
                self.ta_args(arguments, ["series", "length", "mult"], context)?;
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_bb(
                &source,
                length.int_value().unwrap_or(0),
                multiplier.number().unwrap_or(2.0),
                state,
            ));
        }
        if matches!(name, "ta.pivothigh" | "ta.pivotlow") {
            let high = name == "ta.pivothigh";
            // `(source, leftbars, rightbars)`, or `(leftbars, rightbars)` reading the bar's own
            // high or low.
            let [source, left, right] = if arguments.len() == 3 {
                self.ta_args(arguments, ["source", "leftbars", "rightbars"], context)?
            } else {
                let own = if high {
                    context.bar.high
                } else {
                    context.bar.low
                };
                let [left, right] = self.ta_args(arguments, ["leftbars", "rightbars"], context)?;
                [RuntimeValue::Float(own), left, right]
            };
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate_pivot(
                &source,
                left.int_value().unwrap_or(0),
                right.int_value().unwrap_or(0),
                high,
                state,
            ));
        }
        if name == "ta.linreg" {
            let [source, length, offset] =
                self.ta_args(arguments, ["source", "length", "offset"], context)?;
            let length = length.int_value().unwrap_or(0);
            let key = self.site_key(site, context);
            let state = self.working.ta_states.entry(key).or_default();
            return Ok(ta::evaluate(name, &source, &offset, length, state));
        }
        Err(Diagnostic::error(
            "PINE4007",
            DiagnosticCategory::Runtime,
            format!("Unknown or unsupported function '{name}'."),
            range,
        ))
    }
}
