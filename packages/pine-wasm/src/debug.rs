// SPDX-License-Identifier: GPL-3.0-only
//! 单线程的调试查看：在第 bar 根、第 line 行执行前停下，按要求再走几步，抄下变量与监视表达式就结束这次运行。
//! 上游的 DebugSession 要另开线程等人点“继续”，wasm32-unknown-unknown 没有线程；它底下的 DebugRuntime 是同步回调，这里直接用。
//! 换一根、换一行、多走一步都重跑一遍。
use std::sync::{Arc, Mutex};

use crate::pine::compiler::program::CompiledProgram;
use crate::pine::debug::{
    BreakpointSpec, BreakpointState, DebugControl, DebugExpression, DebugOptions, DebugRuntime, Debugger, Group,
    Resume, SourceMap, Stop, StopReason, StopView, Watched, compile_breakpoints, parse_expression,
};

#[derive(serde::Deserialize)]
pub struct Inspect {
    line: usize,
    bar: usize,
    /// 停下以后依次再走的步子：into（进函数）、over（跨过）、out（跳出）。
    #[serde(default)]
    steps: Vec<String>,
    #[serde(default)]
    watches: Vec<String>,
}

pub type Captured = Arc<Mutex<Option<serde_json::Value>>>;

type Watch = (String, Result<DebugExpression, String>);

struct Capture {
    slot: Captured,
    steps: std::vec::IntoIter<Resume>,
    watches: Vec<Watch>,
    started: bool,
}

impl Debugger for Capture {
    fn stopped(&mut self, stop: &Stop, view: &mut StopView<'_>) -> Resume {
        // 脚本出错时错误照常往外报，这里不记；第一次停必须是那个断点。
        match stop.reason {
            StopReason::Exception(_) => return Resume::Stop,
            StopReason::Breakpoint(_) => self.started = true,
            _ if !self.started => return Resume::Stop,
            _ => {}
        }
        if let Some(step) = self.steps.next() {
            return step;
        }
        let frame = stop.depth - 1;
        let groups: Vec<_> = view
            .variables(frame)
            .into_iter()
            .filter(|group| group.group != Group::BuiltIn)
            .map(|group| {
                let variables: Vec<_> = group
                    .variables
                    .iter()
                    .map(|v| {
                        serde_json::json!({ "name": v.name, "value": v.assigned.then_some(&v.value), "type": v.type_name })
                    })
                    .collect();
                serde_json::json!({ "group": group.group.title().to_ascii_lowercase(), "variables": variables })
            })
            .collect();
        let watches: Vec<_> = self
            .watches
            .iter()
            .map(|(text, parsed)| {
                let outcome = match parsed {
                    Ok(expression) => match view.watch(frame, expression) {
                        Watched::Value(value) => Ok(value.value),
                        Watched::Error(error) => Err(error),
                    },
                    Err(error) => Err(error.clone()),
                };
                match outcome {
                    Ok(value) => serde_json::json!({ "expression": text, "value": value }),
                    Err(error) => serde_json::json!({ "expression": text, "error": error }),
                }
            })
            .collect();
        let bar = view.bar();
        // 栈顶在前；脚本顶层不算函数。
        let function = (stop.depth > 1).then(|| view.stack().first().map(|frame| frame.label.clone())).flatten();
        let value = serde_json::json!({
            "line": stop.location.map(|location| location.line),
            "bar_index": stop.bar_index,
            "time": bar.time_ms,
            "function": function,
            "groups": groups,
            "watches": watches,
        });
        if let Ok(mut slot) = self.slot.lock() {
            *slot = Some(value);
        }
        Resume::Stop
    }
}

/// 建一个停在 (line, bar) 的调试器；这一行没有可停的语句、步子写错时交回原因。
pub fn debugger(program: &CompiledProgram, inspect: &Inspect) -> Result<(DebugRuntime, Captured), String> {
    let map = Arc::new(SourceMap::build(&program.statements));
    let breakpoints = vec![BreakpointSpec {
        condition: Some(format!("bar_index == {}", inspect.bar)),
        ..BreakpointSpec::line(1, inspect.line)
    }];
    let (_, statuses) = compile_breakpoints(&breakpoints, &map);
    if let Some(reason) = statuses.into_iter().find_map(|status| match status.state {
        BreakpointState::Unresolved(reason) | BreakpointState::Invalid(reason) => Some(reason),
        BreakpointState::Verified { .. } => None,
    }) {
        return Err(reason);
    }
    let steps = inspect
        .steps
        .iter()
        .map(|step| match step.as_str() {
            "into" => Ok(Resume::Into),
            "over" => Ok(Resume::Over),
            "out" => Ok(Resume::Out),
            other => Err(format!("unknown step: {other}")),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let watches = inspect
        .watches
        .iter()
        .map(|text| (text.clone(), parse_expression(text).map_err(|error| error.message)))
        .collect();
    let captured = Captured::default();
    let runtime = DebugRuntime::new(
        map,
        Box::new(Capture { slot: captured.clone(), steps: steps.into_iter(), watches, started: false }),
        DebugControl::default(),
        DebugOptions { stop_on_entry: false, breakpoints },
    );
    Ok((runtime, captured))
}
