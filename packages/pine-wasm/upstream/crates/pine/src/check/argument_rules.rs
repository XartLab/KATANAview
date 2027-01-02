//! Named arguments a built-in function does not have, which TradingView refuses to compile.

use std::collections::{HashMap, HashSet};

use crate::compiler::signatures;
use crate::syntax::ast::Statement;
use crate::syntax::traversal::for_each_call_site;
use crate::{Diagnostic, DiagnosticCategory};

/// `builtin_methods` is what the type checker found the method-style calls to mean, by call site.
/// A name the script declares itself, or takes from a library, is not the built-in's.
pub fn validate(
    statements: &[Statement],
    builtin_methods: &HashMap<usize, String>,
    import_aliases: &HashSet<String>,
) -> Vec<Diagnostic> {
    let own: HashSet<&str> = statements
        .iter()
        .filter_map(|statement| match statement {
            Statement::Function { name, .. } => Some(name.as_str()),
            _ => None,
        })
        .collect();
    let mut diagnostics = Vec::new();
    for_each_call_site(statements, &mut |call| {
        let resolved = builtin_methods.get(&call.site);
        // A method called on an expression is known only by what the checker made of it.
        if own.contains(call.name) || (call.method && resolved.is_none()) {
            return;
        }
        let name = resolved.map_or(call.name, String::as_str);
        if resolved.is_none()
            && name
                .split_once('.')
                .is_some_and(|(alias, _)| import_aliases.contains(alias))
        {
            return;
        }
        if call
            .arguments
            .iter()
            .all(|argument| argument.name.is_none())
        {
            return;
        }
        // Declaration calls report PINE9001 from compiler/mod.rs; keep that sole code.
        if matches!(name, "indicator" | "strategy" | "library") {
            return;
        }
        let Some(accepted) = signatures::accepted(name) else {
            return;
        };
        for argument in call.arguments {
            let Some(parameter) = argument.name.as_deref() else {
                continue;
            };
            let allowed = accepted.contains(&parameter)
                || (name.starts_with("ta.")
                    && ((parameter == "series" && accepted.contains(&"source"))
                        || (parameter == "source" && accepted.contains(&"series"))))
                || (name == "ta.stoch" && matches!(parameter, "peak" | "valley"))
                || (accepted.contains(&"…")
                    && ((accepted.contains(&"number0")
                        && parameter
                            .strip_prefix("number")
                            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())))
                        || (accepted.contains(&"arg0")
                            && parameter
                                .strip_prefix("arg")
                                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())))));
            if !allowed {
                diagnostics.push(Diagnostic::error(
                    "PINE3077",
                    DiagnosticCategory::Semantic,
                    format!(
                        "The '{name}' function does not have an argument with the name '{parameter}'."
                    ),
                    argument.name_range.unwrap_or(argument.value.range()),
                ));
            }
        }
    });
    diagnostics
}
