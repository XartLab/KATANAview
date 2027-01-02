//! Named arguments a built-in function does not have, which TradingView refuses to compile.
//! Ported from upstream degenview `check/argument_rules.rs` + `tradingview_parameters.txt`.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use crate::pine::syntax::ast::Statement;
use crate::pine::syntax::traversal::for_each_call_with_args;
use crate::pine::{Diagnostic, DiagnosticCategory};

/// Each Pine v6 builtin's parameter lists as TradingView's reference gives them (`a|b` for overloads).
const TRADINGVIEW_PARAMETERS: &str = include_str!("tradingview_parameters.txt");

struct AcceptedParams {
    names: HashSet<&'static str>,
    variadic_number: bool,
    variadic_arg: bool,
}

impl AcceptedParams {
    fn allows(&self, parameter: &str) -> bool {
        if self.names.contains(parameter) {
            return true;
        }
        if self.variadic_number {
            if let Some(rest) = parameter.strip_prefix("number") {
                if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
                    return true;
                }
            }
        }
        if self.variadic_arg {
            if let Some(rest) = parameter.strip_prefix("arg") {
                if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
                    return true;
                }
            }
        }
        false
    }
}

fn parameter_table() -> &'static HashMap<&'static str, AcceptedParams> {
    static TABLE: OnceLock<HashMap<&'static str, AcceptedParams>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut map: HashMap<&'static str, AcceptedParams> = HashMap::new();
        for line in TRADINGVIEW_PARAMETERS.lines() {
            let line = line.trim();
            let Some((raw_name, forms)) = line.split_once(':') else {
                continue;
            };
            let name = raw_name.split('<').next().unwrap_or(raw_name);
            let entry = map.entry(name).or_insert_with(|| AcceptedParams {
                names: HashSet::new(),
                variadic_number: false,
                variadic_arg: false,
            });
            for form in forms.split('|') {
                for raw_param in form.split(',') {
                    let param = raw_param.trim();
                    if param.is_empty() || matches!(param, "..." | "…") {
                        continue;
                    }
                    if param == "number0" {
                        entry.variadic_number = true;
                    }
                    if param == "arg0" {
                        entry.variadic_arg = true;
                    }
                    entry.names.insert(param);
                }
            }
            // Local compatibility aliases documented in packages/pine-wasm/README.md:
            // ta.* first input series accepts both `series` and `source`, and ta.stoch accepts `peak`/`valley`.
            if name.starts_with("ta.") {
                if entry.names.contains("source") {
                    entry.names.insert("series");
                }
                if entry.names.contains("series") {
                    entry.names.insert("source");
                }
            }
            if name == "ta.stoch" {
                entry.names.insert("peak");
                entry.names.insert("valley");
            }
        }
        map
    })
}

/// Rejects unknown named arguments on Pine v6 built-in function calls.
/// Script declarations (`indicator`, `strategy`, `library`) are already validated with PINE9001
/// in `compiler::mod.rs` and skipped here to avoid duplicate diagnostics.
pub fn validate(statements: &[Statement], import_aliases: &HashSet<String>) -> Vec<Diagnostic> {
    let own_functions: HashSet<&str> = statements
        .iter()
        .filter_map(|statement| match statement {
            Statement::Function { name, .. } => Some(name.as_str()),
            _ => None,
        })
        .collect();
    let user_types: HashSet<&str> = statements
        .iter()
        .filter_map(|statement| match statement {
            Statement::TypeDeclaration { name, .. } => Some(name.as_str()),
            _ => None,
        })
        .collect();
    let table = parameter_table();
    let mut diagnostics = Vec::new();
    for_each_call_with_args(statements, &mut |call_name, arguments, _range| {
        if arguments.iter().all(|argument| argument.name.is_none()) {
            return;
        }
        let base_name = call_name.split('<').next().unwrap_or(call_name);
        if matches!(base_name, "indicator" | "strategy" | "library") {
            return;
        }
        if own_functions.contains(base_name) {
            return;
        }
        if let Some((prefix, _)) = base_name.split_once('.') {
            if import_aliases.contains(prefix) || user_types.contains(prefix) {
                return;
            }
        }
        let Some(accepted) = table.get(base_name) else {
            return;
        };
        for argument in arguments {
            let Some(parameter) = argument.name.as_deref() else {
                continue;
            };
            if !accepted.allows(parameter) {
                diagnostics.push(Diagnostic::error(
                    "PINE3077",
                    DiagnosticCategory::Semantic,
                    format!(
                        "The '{base_name}' function does not have an argument with the name '{parameter}'."
                    ),
                    argument.name_range.unwrap_or(argument.value.range()),
                ));
            }
        }
    });
    diagnostics
}

#[cfg(test)]
mod tests {
    use crate::pine::compiler::{NoLibraries, compile};
    use crate::pine::Limits;

    fn errors(source: &str) -> Vec<(String, usize, String)> {
        compile(source, Limits::default(), &NoLibraries)
            .diagnostics
            .into_iter()
            .filter(|d| d.code == "PINE3077")
            .map(|d| (d.code, d.range.start.line, d.message))
            .collect()
    }

    #[test]
    fn rejects_strategy_entry_when_and_nonsense_pointing_to_exact_line() {
        let src = r#"//@version=6
strategy("test")
if close > open
    strategy.entry("L", strategy.long, when=false)
"#;
        let errs = errors(src);
        assert_eq!(errs.len(), 1, "expected 1 PINE3077, got {errs:?}");
        assert_eq!(errs[0].1, 4);
        assert!(errs[0].2.contains("strategy.entry"));
        assert!(errs[0].2.contains("'when'"));

        let src2 = r#"//@version=6
strategy("test")
strategy.entry(
    "L",
    strategy.long,
    nonsense=1
)
"#;
        let errs2 = errors(src2);
        assert_eq!(errs2.len(), 1, "expected 1 PINE3077, got {errs2:?}");
        assert_eq!(errs2[0].1, 6);
        assert!(errs2[0].2.contains("'nonsense'"));
    }

    #[test]
    fn rejects_unknown_named_args_on_ta_plot_input_and_math() {
        let src = r#"//@version=6
indicator("test")
a = ta.ema(close, bogus=10)
b = input.int(10, bad_opt=5)
c = math.round(num=1.5)
plot(a + b + c, fake=true)
"#;
        let errs = errors(src);
        assert_eq!(errs.len(), 4, "got {errs:?}");
        assert_eq!(errs[0].1, 3);
        assert_eq!(errs[1].1, 4);
        assert_eq!(errs[2].1, 5);
        assert_eq!(errs[3].1, 6);
    }

    #[test]
    fn accepts_valid_named_args_local_ta_aliases_and_user_functions() {
        let src = r#"//@version=6
strategy("ok")
myFn(when) => when ? 1 : 0
x = myFn(when=true)
a = ta.ema(source=close, length=10)
b = ta.cmo(series=close, length=5)
k = ta.stoch(source=close, peak=high, valley=low, length=14)
m = math.max(number1=5, number0=20)
if a > b and x > 0
    strategy.entry("L", strategy.long, qty=1, comment="go")
    strategy.exit("X", from_entry="L", stop=close * 0.95, limit=close * 1.05)
plot(k + m, title="k", color=color.blue, linewidth=2)
"#;
        let errs = errors(src);
        assert!(errs.is_empty(), "unexpected PINE3077: {errs:?}");
    }
}
