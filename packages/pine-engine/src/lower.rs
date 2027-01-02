// SPDX-License-Identifier: AGPL-3.0-only
//! 将上游 `CompiledProgram` 一次性降级为定长扁平指令表 `FlatProgram`，
//! 同时剥离无副作用画面语句、提取参数槽、统计被历史索引的变量，并对不支持的语法给出显式 `FallbackReason`。

use std::collections::{HashMap, HashSet};

use crate::ir::{
    BinOp, BuiltinField, CastOp, FallbackReason, FlatProgram, HistSlot, HistorySource, Instr,
    MathOp, ParamSlot, ParamValue, Reg, SourceField, TaOp, TaSlot, UnOp, Value, VarSlot,
};
use katana_pine_wasm::pine::compiler::program::{CompiledProgram, InputValue, ScriptType};
use katana_pine_wasm::pine::syntax::ast::{
    Argument, AssignmentOperator, BinaryOperator, DeclarationMode, Expression, Literal, Statement,
    UnaryOperator,
};

const DEAD_VISUAL_CALLS: &[&str] = &[
    "plot",
    "hline",
    "fill",
    "bgcolor",
    "barcolor",
    "plotshape",
    "plotchar",
    "plotarrow",
    "plotcandle",
    "plotbar",
    "alert",
    "alertcondition",
];

const STRATEGY_CONSTANTS: &[&str] = &[
    "strategy.long",
    "strategy.short",
    "strategy.oca.cancel",
    "strategy.oca.reduce",
    "strategy.oca.none",
    "strategy.direction.all",
    "strategy.direction.long",
    "strategy.direction.short",
    "strategy.cash",
    "strategy.percent_of_equity",
    "strategy.fixed",
];

/// 将已编译的 Pine 程序降级为扁平 IR；若包含暂不支持的构造，返回显式 `FallbackReason`。
pub fn lower_program(program: &CompiledProgram) -> Result<FlatProgram, FallbackReason> {
    if !program.is_valid() {
        let msg = program
            .diagnostics
            .iter()
            .map(|d| d.message.as_str())
            .collect::<Vec<_>>()
            .join("; ");
        return Err(FallbackReason::InvalidProgram(msg));
    }
    if program.declaration.script_type != ScriptType::Strategy {
        return Err(FallbackReason::NotStrategy);
    }
    if !program.imports.is_empty() {
        return Err(FallbackReason::HasImports);
    }
    let settings = program
        .declaration
        .strategy
        .clone()
        .unwrap_or_default();
    if settings.pyramiding > 100 {
        return Err(FallbackReason::PyramidingExceedsCompactLimit);
    }

    // 预扫描：检查顶层不支持声明、找出被引用的变量和所有被 `[offset]` 索引的名字。
    let mut referenced_by_non_visual = HashSet::new();
    let mut history_names = HashSet::new();
    let mut declared_top_vars = HashSet::new();

    for stmt in &program.statements {
        match stmt {
            Statement::Function { .. } => return Err(FallbackReason::HasUserFunctions),
            Statement::TypeDeclaration { .. } | Statement::EnumDeclaration { .. } => {
                return Err(FallbackReason::HasUserTypes);
            }
            Statement::Declaration { name, .. } => {
                declared_top_vars.insert(name.clone());
            }
            Statement::TupleDeclaration { names, .. } => {
                for n in names {
                    if n != "_" {
                        declared_top_vars.insert(n.clone());
                    }
                }
            }
            _ => {}
        }
    }

    // 先收集非画面语句引用的变量（用于安全剥离 `p1 = plot(...)` 这类仅给 `fill` 用的句柄变量）。
    for stmt in &program.statements {
        if is_pure_visual_stmt(stmt) || is_dead_visual_handle_decl(stmt) {
            continue;
        }
        collect_refs_stmt(stmt, &mut referenced_by_non_visual, &mut history_names)?;
    }

    let mut ctx = LowerCtx::new(program, &referenced_by_non_visual, &history_names);
    for stmt in &program.statements {
        ctx.lower_stmt(stmt, 0)?;
    }

    Ok(FlatProgram {
        settings,
        params: ctx.params,
        strings: ctx.strings,
        instrs: ctx.instrs,
        num_regs: ctx.next_reg,
        num_vars: ctx.next_var,
        history_sources: ctx.history_sources,
        ta_ops: ctx.ta_ops,
        stripped_visuals: ctx.stripped_visuals,
        zone: None,
    })
}

fn is_dead_visual_call(name: &str) -> bool {
    DEAD_VISUAL_CALLS.contains(&name) || name.starts_with("log.")
}

fn expr_has_side_effect(expr: &Expression) -> bool {
    match expr {
        Expression::Literal(_, _) | Expression::Identifier(_, _) => false,
        Expression::Unary { operand, .. } => expr_has_side_effect(operand),
        Expression::Binary { lhs, rhs, .. } => {
            expr_has_side_effect(lhs) || expr_has_side_effect(rhs)
        }
        Expression::Ternary {
            condition,
            when_true,
            when_false,
            ..
        } => {
            expr_has_side_effect(condition)
                || expr_has_side_effect(when_true)
                || expr_has_side_effect(when_false)
        }
        Expression::History { base, offset, .. } => {
            expr_has_side_effect(base) || expr_has_side_effect(offset)
        }
        Expression::Tuple(items, _) => items.iter().any(expr_has_side_effect),
        Expression::Call {
            name, arguments, ..
        } => {
            name.starts_with("strategy.")
                || name == "runtime.error"
                || arguments.iter().any(|a| expr_has_side_effect(&a.value))
        }
        Expression::Member { base, .. } => expr_has_side_effect(base),
        Expression::MethodCall { .. } | Expression::Statement(_, _) => true,
    }
}

fn is_pure_visual_stmt(stmt: &Statement) -> bool {
    match stmt {
        Statement::Expression(Expression::Call {
            name, arguments, ..
        }) => {
            is_dead_visual_call(name)
                && arguments.iter().all(|a| !expr_has_side_effect(&a.value))
        }
        _ => false,
    }
}

fn is_dead_visual_handle_decl(stmt: &Statement) -> bool {
    match stmt {
        Statement::Declaration {
            mode: DeclarationMode::Ordinary,
            value:
                Expression::Call {
                    name, arguments, ..
                },
            ..
        } => {
            matches!(name.as_str(), "plot" | "hline")
                && arguments.iter().all(|a| !expr_has_side_effect(&a.value))
        }
        _ => false,
    }
}

fn collect_refs_stmt(
    stmt: &Statement,
    refs: &mut HashSet<String>,
    hist: &mut HashSet<String>,
) -> Result<(), FallbackReason> {
    match stmt {
        Statement::Declaration { value, .. } | Statement::TupleDeclaration { value, .. } => {
            collect_refs_expr(value, refs, hist)
        }
        Statement::Assignment { name, value, .. } => {
            refs.insert(name.clone());
            collect_refs_expr(value, refs, hist)
        }
        Statement::Expression(e) => collect_refs_expr(e, refs, hist),
        Statement::Conditional {
            condition,
            when_true,
            when_false,
            ..
        } => {
            collect_refs_expr(condition, refs, hist)?;
            for s in when_true {
                if !is_pure_visual_stmt(s) {
                    collect_refs_stmt(s, refs, hist)?;
                }
            }
            for s in when_false {
                if !is_pure_visual_stmt(s) {
                    collect_refs_stmt(s, refs, hist)?;
                }
            }
            Ok(())
        }
        Statement::Function { .. } => Err(FallbackReason::HasUserFunctions),
        Statement::TypeDeclaration { .. } | Statement::EnumDeclaration { .. } => {
            Err(FallbackReason::HasUserTypes)
        }
        Statement::ForRange { .. } => Err(FallbackReason::UnsupportedStatement("for".to_owned())),
        Statement::ForIn { .. } => Err(FallbackReason::UnsupportedStatement("for-in".to_owned())),
        Statement::WhileLoop { .. } => {
            Err(FallbackReason::UnsupportedStatement("while".to_owned()))
        }
        Statement::Once { .. } => Err(FallbackReason::UnsupportedStatement("once".to_owned())),
        Statement::Switch { .. } => Err(FallbackReason::UnsupportedStatement("switch".to_owned())),
        Statement::FieldAssignment { .. } => {
            Err(FallbackReason::UnsupportedStatement("field_assign".to_owned()))
        }
        Statement::LoopControl(_, _) => {
            Err(FallbackReason::UnsupportedStatement("loop_control".to_owned()))
        }
    }
}

fn collect_refs_expr(
    expr: &Expression,
    refs: &mut HashSet<String>,
    hist: &mut HashSet<String>,
) -> Result<(), FallbackReason> {
    match expr {
        Expression::Literal(_, _) => Ok(()),
        Expression::Identifier(name, _) => {
            refs.insert(name.clone());
            Ok(())
        }
        Expression::Unary { operand, .. } => collect_refs_expr(operand, refs, hist),
        Expression::Binary { lhs, rhs, .. } => {
            collect_refs_expr(lhs, refs, hist)?;
            collect_refs_expr(rhs, refs, hist)
        }
        Expression::Ternary {
            condition,
            when_true,
            when_false,
            ..
        } => {
            collect_refs_expr(condition, refs, hist)?;
            collect_refs_expr(when_true, refs, hist)?;
            collect_refs_expr(when_false, refs, hist)
        }
        Expression::Call { arguments, .. } => {
            for a in arguments {
                collect_refs_expr(&a.value, refs, hist)?;
            }
            Ok(())
        }
        Expression::History { base, offset, .. } => {
            match base.as_ref() {
                Expression::Identifier(name, _) => {
                    refs.insert(name.clone());
                    hist.insert(name.clone());
                }
                _ => return Err(FallbackReason::CompoundExpressionHistory),
            }
            collect_refs_expr(offset, refs, hist)
        }
        Expression::Tuple(items, _) => {
            for it in items {
                collect_refs_expr(it, refs, hist)?;
            }
            Ok(())
        }
        Expression::Member { .. } => {
            Err(FallbackReason::UnsupportedExpression("member".to_owned()))
        }
        Expression::MethodCall { .. } => {
            Err(FallbackReason::UnsupportedExpression("method_call".to_owned()))
        }
        Expression::Statement(_, _) => {
            Err(FallbackReason::UnsupportedExpression("block_expr".to_owned()))
        }
    }
}

struct LowerCtx<'a> {
    program: &'a CompiledProgram,
    referenced_by_non_visual: &'a HashSet<String>,
    history_names: &'a HashSet<String>,
    params: Vec<ParamSlot>,
    strings: Vec<String>,
    string_map: HashMap<String, u16>,
    instrs: Vec<Instr>,
    next_reg: Reg,
    next_var: VarSlot,
    scopes: Vec<HashMap<String, VarSlot>>,
    history_sources: Vec<HistorySource>,
    var_history_map: HashMap<VarSlot, HistSlot>,
    builtin_history_map: HashMap<BuiltinField, HistSlot>,
    ta_ops: Vec<TaOp>,
    stripped_visuals: usize,
}

impl<'a> LowerCtx<'a> {
    fn new(
        program: &'a CompiledProgram,
        referenced_by_non_visual: &'a HashSet<String>,
        history_names: &'a HashSet<String>,
    ) -> Self {
        Self {
            program,
            referenced_by_non_visual,
            history_names,
            params: Vec::new(),
            strings: Vec::new(),
            string_map: HashMap::new(),
            instrs: Vec::new(),
            next_reg: 0,
            next_var: 0,
            scopes: vec![HashMap::new()],
            history_sources: Vec::new(),
            var_history_map: HashMap::new(),
            builtin_history_map: HashMap::new(),
            ta_ops: Vec::new(),
            stripped_visuals: 0,
        }
    }

    fn alloc_reg(&mut self) -> Reg {
        let r = self.next_reg;
        self.next_reg += 1;
        r
    }

    fn alloc_regs(&mut self, n: u16) -> Reg {
        let base = self.next_reg;
        self.next_reg += n;
        base
    }

    fn intern_str(&mut self, s: &str) -> u16 {
        if let Some(&id) = self.string_map.get(s) {
            return id;
        }
        let id = self.strings.len() as u16;
        self.strings.push(s.to_owned());
        self.string_map.insert(s.to_owned(), id);
        id
    }

    fn resolve_var(&self, name: &str) -> Option<VarSlot> {
        for scope in self.scopes.iter().rev() {
            if let Some(&slot) = scope.get(name) {
                return Some(slot);
            }
        }
        None
    }

    fn declare_var(&mut self, name: &str, depth: usize) -> VarSlot {
        let slot = self.next_var;
        self.next_var += 1;
        self.scopes.last_mut().unwrap().insert(name.to_owned(), slot);
        if depth == 0 && self.history_names.contains(name) {
            self.ensure_var_history(slot);
        }
        slot
    }

    fn ensure_var_history(&mut self, slot: VarSlot) -> HistSlot {
        if let Some(&h) = self.var_history_map.get(&slot) {
            return h;
        }
        let h = self.history_sources.len() as HistSlot;
        self.history_sources.push(HistorySource::Var(slot));
        self.var_history_map.insert(slot, h);
        h
    }

    fn ensure_builtin_history(&mut self, field: BuiltinField) -> HistSlot {
        if let Some(&h) = self.builtin_history_map.get(&field) {
            return h;
        }
        let h = self.history_sources.len() as HistSlot;
        self.history_sources.push(HistorySource::Builtin(field));
        self.builtin_history_map.insert(field, h);
        h
    }

    fn alloc_ta_slot(&mut self, op: TaOp) -> TaSlot {
        let slot = self.ta_ops.len() as TaSlot;
        self.ta_ops.push(op);
        slot
    }

    fn lower_stmt(&mut self, stmt: &Statement, depth: usize) -> Result<(), FallbackReason> {
        if is_pure_visual_stmt(stmt) {
            self.stripped_visuals += 1;
            return Ok(());
        }
        if let Statement::Declaration { name, .. } = stmt
            && is_dead_visual_handle_decl(stmt)
            && !self.referenced_by_non_visual.contains(name)
        {
            self.stripped_visuals += 1;
            return Ok(());
        }
        match stmt {
            Statement::Declaration {
                name, mode, value, ..
            } => {
                match mode {
                    DeclarationMode::Intrabar => {
                        return Err(FallbackReason::UnsupportedStatement("varip".to_owned()));
                    }
                    DeclarationMode::Variable => {
                        if depth > 0 {
                            return Err(FallbackReason::ScopedPersistentVar);
                        }
                        let slot = self.declare_var(name, depth);
                        let skip_idx = self.instrs.len();
                        self.instrs.push(Instr::SkipIfVarInitialized {
                            var_slot: slot,
                            skip_target: 0,
                        });
                        let val_reg = self.lower_expr_or_input(name, value)?;
                        self.instrs.push(Instr::StoreVar {
                            var_slot: slot,
                            src: val_reg,
                        });
                        self.instrs
                            .push(Instr::MarkVarInitialized { var_slot: slot });
                        let end = self.instrs.len() as u32;
                        self.instrs[skip_idx] = Instr::SkipIfVarInitialized {
                            var_slot: slot,
                            skip_target: end,
                        };
                    }
                    DeclarationMode::Ordinary => {
                        let val_reg = self.lower_expr_or_input(name, value)?;
                        let slot = self.declare_var(name, depth);
                        self.instrs.push(Instr::StoreVar {
                            var_slot: slot,
                            src: val_reg,
                        });
                    }
                }
                Ok(())
            }
            Statement::TupleDeclaration { names, value, .. } => {
                match value {
                    Expression::Call {
                        name: call_name,
                        arguments,
                        ..
                    } if matches!(call_name.as_str(), "ta.macd" | "ta.supertrend" | "ta.bb") => {
                        let (base_reg, arity) = self.lower_tuple_ta_call(call_name, arguments)?;
                        for (i, var_name) in names.iter().enumerate() {
                            if var_name == "_" {
                                continue;
                            }
                            let src = if i < arity {
                                base_reg + i as u16
                            } else {
                                let na_r = self.alloc_reg();
                                self.instrs.push(Instr::LoadConst {
                                    dst: na_r,
                                    val: Value::Na,
                                });
                                na_r
                            };
                            let slot = self.declare_var(var_name, depth);
                            self.instrs.push(Instr::StoreVar {
                                var_slot: slot,
                                src,
                            });
                        }
                        Ok(())
                    }
                    Expression::Tuple(exprs, _) => {
                        let mut regs = Vec::with_capacity(exprs.len());
                        for e in exprs {
                            regs.push(self.lower_expr(e)?);
                        }
                        for (i, var_name) in names.iter().enumerate() {
                            if var_name == "_" {
                                continue;
                            }
                            let src = if i < regs.len() {
                                regs[i]
                            } else {
                                let na_r = self.alloc_reg();
                                self.instrs.push(Instr::LoadConst {
                                    dst: na_r,
                                    val: Value::Na,
                                });
                                na_r
                            };
                            let slot = self.declare_var(var_name, depth);
                            self.instrs.push(Instr::StoreVar {
                                var_slot: slot,
                                src,
                            });
                        }
                        Ok(())
                    }
                    _ => Err(FallbackReason::UnsupportedStatement(
                        "tuple_declaration".to_owned(),
                    )),
                }
            }
            Statement::Assignment {
                name, op, value, ..
            } => {
                let slot = self
                    .resolve_var(name)
                    .ok_or_else(|| FallbackReason::UnsupportedStatement(format!("assign:{name}")))?;
                let rhs = self.lower_expr(value)?;
                let final_reg = match op {
                    AssignmentOperator::Reassign => rhs,
                    AssignmentOperator::Compound(bin) => {
                        let old = self.alloc_reg();
                        self.instrs.push(Instr::LoadVar {
                            dst: old,
                            var_slot: slot,
                        });
                        let dst = self.alloc_reg();
                        let bin_op = map_bin_op(*bin)?;
                        self.instrs.push(Instr::Binary {
                            dst,
                            op: bin_op,
                            lhs: old,
                            rhs,
                        });
                        dst
                    }
                };
                self.instrs.push(Instr::StoreVar {
                    var_slot: slot,
                    src: final_reg,
                });
                Ok(())
            }
            Statement::Expression(expr) => {
                // `strategy(...)` / `indicator(...)` 声明头在编译期已读取，运行期为空操作。
                if let Expression::Call { name, .. } = expr
                    && matches!(name.as_str(), "strategy" | "indicator" | "library")
                {
                    return Ok(());
                }
                let _ = self.lower_expr(expr)?;
                Ok(())
            }
            Statement::Conditional {
                condition,
                when_true,
                when_false,
                ..
            } => {
                let cond_reg = self.lower_expr(condition)?;
                let jfalse_idx = self.instrs.len();
                self.instrs.push(Instr::JumpIfFalse {
                    cond: cond_reg,
                    target: 0,
                });
                self.scopes.push(HashMap::new());
                for s in when_true {
                    self.lower_stmt(s, depth + 1)?;
                }
                self.scopes.pop();
                if when_false.is_empty() {
                    let after = self.instrs.len() as u32;
                    self.instrs[jfalse_idx] = Instr::JumpIfFalse {
                        cond: cond_reg,
                        target: after,
                    };
                } else {
                    let jend_idx = self.instrs.len();
                    self.instrs.push(Instr::Jump { target: 0 });
                    let else_start = self.instrs.len() as u32;
                    self.instrs[jfalse_idx] = Instr::JumpIfFalse {
                        cond: cond_reg,
                        target: else_start,
                    };
                    self.scopes.push(HashMap::new());
                    for s in when_false {
                        self.lower_stmt(s, depth + 1)?;
                    }
                    self.scopes.pop();
                    let after = self.instrs.len() as u32;
                    self.instrs[jend_idx] = Instr::Jump { target: after };
                }
                Ok(())
            }
            Statement::Function { .. } => Err(FallbackReason::HasUserFunctions),
            Statement::TypeDeclaration { .. } | Statement::EnumDeclaration { .. } => {
                Err(FallbackReason::HasUserTypes)
            }
            other => Err(FallbackReason::UnsupportedStatement(format!("{other:?}"))),
        }
    }

    fn lower_expr_or_input(
        &mut self,
        var_name: &str,
        expr: &Expression,
    ) -> Result<Reg, FallbackReason> {
        if let Expression::Call { name, .. } = expr
            && is_input_call(name)
        {
            let def = self
                .program
                .input_schema
                .inputs
                .iter()
                .find(|i| i.id == var_name)
                .ok_or_else(|| FallbackReason::UnsupportedCall(format!("input:{var_name}")))?;
            let param_val = convert_input_default(&def.default_value)?;
            let param_idx = self.params.len() as u16;
            self.params.push(ParamSlot {
                id: var_name.to_owned(),
                default: param_val,
            });
            let dst = self.alloc_reg();
            self.instrs.push(Instr::LoadParam { dst, param_idx });
            return Ok(dst);
        }
        self.lower_expr(expr)
    }

    fn lower_expr(&mut self, expr: &Expression) -> Result<Reg, FallbackReason> {
        match expr {
            Expression::Literal(lit, _) => {
                let val = match lit {
                    Literal::Int(n) => Value::Int(*n),
                    Literal::Float(f) => Value::Float(*f),
                    Literal::Bool(b) => Value::Bool(*b),
                    Literal::String(s) => Value::Str(self.intern_str(s)),
                    Literal::Na => Value::Na,
                    Literal::Color(_) => {
                        return Err(FallbackReason::UnsupportedExpression("color".to_owned()));
                    }
                };
                let dst = self.alloc_reg();
                self.instrs.push(Instr::LoadConst { dst, val });
                Ok(dst)
            }
            Expression::Identifier(name, _) => {
                if let Some(slot) = self.resolve_var(name) {
                    let dst = self.alloc_reg();
                    self.instrs.push(Instr::LoadVar {
                        dst,
                        var_slot: slot,
                    });
                    return Ok(dst);
                }
                if STRATEGY_CONSTANTS.contains(&name.as_str()) {
                    let id = self.intern_str(name);
                    let dst = self.alloc_reg();
                    self.instrs.push(Instr::LoadConst {
                        dst,
                        val: Value::Str(id),
                    });
                    return Ok(dst);
                }
                if let Some(field) = map_builtin_field(name) {
                    let dst = self.alloc_reg();
                    self.instrs.push(Instr::LoadBuiltin { dst, field });
                    return Ok(dst);
                }
                Err(FallbackReason::UnsupportedBuiltin(name.clone()))
            }
            Expression::Unary { op, operand, .. } => {
                let src = self.lower_expr(operand)?;
                let dst = self.alloc_reg();
                let uop = match op {
                    UnaryOperator::Negate => UnOp::Neg,
                    UnaryOperator::Plus => UnOp::Plus,
                    UnaryOperator::Not => UnOp::Not,
                };
                self.instrs.push(Instr::Unary { dst, op: uop, src });
                Ok(dst)
            }
            Expression::Binary { lhs, op, rhs, .. } => match op {
                BinaryOperator::And => {
                    let dst = self.alloc_reg();
                    let l = self.lower_expr(lhs)?;
                    self.instrs.push(Instr::LoadConst {
                        dst,
                        val: Value::Bool(false),
                    });
                    let jfalse = self.instrs.len();
                    self.instrs.push(Instr::JumpIfFalse { cond: l, target: 0 });
                    let r = self.lower_expr(rhs)?;
                    // 归一为 Bool：Unary(Plus) 会原样传，改用 Cast::ToBool 不行因为数值不能强转，
                    // 用 JumpIfFalse 把 r 的真值写到 dst。
                    let jfalse_r = self.instrs.len();
                    self.instrs.push(Instr::JumpIfFalse { cond: r, target: 0 });
                    self.instrs.push(Instr::LoadConst {
                        dst,
                        val: Value::Bool(true),
                    });
                    let end = self.instrs.len() as u32;
                    self.instrs[jfalse] = Instr::JumpIfFalse {
                        cond: l,
                        target: end,
                    };
                    self.instrs[jfalse_r] = Instr::JumpIfFalse {
                        cond: r,
                        target: end,
                    };
                    Ok(dst)
                }
                BinaryOperator::Or => {
                    let dst = self.alloc_reg();
                    let l = self.lower_expr(lhs)?;
                    self.instrs.push(Instr::LoadConst {
                        dst,
                        val: Value::Bool(true),
                    });
                    let jtrue = self.instrs.len();
                    self.instrs.push(Instr::JumpIfTrue { cond: l, target: 0 });
                    let r = self.lower_expr(rhs)?;
                    let jtrue_r = self.instrs.len();
                    self.instrs.push(Instr::JumpIfTrue { cond: r, target: 0 });
                    self.instrs.push(Instr::LoadConst {
                        dst,
                        val: Value::Bool(false),
                    });
                    let end = self.instrs.len() as u32;
                    self.instrs[jtrue] = Instr::JumpIfTrue {
                        cond: l,
                        target: end,
                    };
                    self.instrs[jtrue_r] = Instr::JumpIfTrue {
                        cond: r,
                        target: end,
                    };
                    Ok(dst)
                }
                _ => {
                    let l = self.lower_expr(lhs)?;
                    let r = self.lower_expr(rhs)?;
                    let bin_op = map_bin_op(*op)?;
                    let dst = self.alloc_reg();
                    self.instrs.push(Instr::Binary {
                        dst,
                        op: bin_op,
                        lhs: l,
                        rhs: r,
                    });
                    Ok(dst)
                }
            },
            Expression::Ternary {
                condition,
                when_true,
                when_false,
                ..
            } => {
                let dst = self.alloc_reg();
                let cond = self.lower_expr(condition)?;
                let jfalse = self.instrs.len();
                self.instrs.push(Instr::JumpIfFalse { cond, target: 0 });
                let t_reg = self.lower_expr(when_true)?;
                // 复制 t_reg -> dst（Unary::Plus 保持原值类型）
                self.instrs.push(Instr::Unary {
                    dst,
                    op: UnOp::Plus,
                    src: t_reg,
                });
                let jend = self.instrs.len();
                self.instrs.push(Instr::Jump { target: 0 });
                let else_pc = self.instrs.len() as u32;
                self.instrs[jfalse] = Instr::JumpIfFalse {
                    cond,
                    target: else_pc,
                };
                let f_reg = self.lower_expr(when_false)?;
                self.instrs.push(Instr::Unary {
                    dst,
                    op: UnOp::Plus,
                    src: f_reg,
                });
                let end_pc = self.instrs.len() as u32;
                self.instrs[jend] = Instr::Jump { target: end_pc };
                Ok(dst)
            }
            Expression::History { base, offset, .. } => {
                let off_reg = self.lower_expr(offset)?;
                let dst = self.alloc_reg();
                match base.as_ref() {
                    Expression::Identifier(name, _) => {
                        if let Some(slot) = self.resolve_var(name) {
                            let hist_slot = self.ensure_var_history(slot);
                            self.instrs.push(Instr::LoadVarHistory {
                                dst,
                                var_slot: slot,
                                hist_slot,
                                offset: off_reg,
                            });
                            return Ok(dst);
                        }
                        if let Some(sf) = SourceField::from_name(name) {
                            self.instrs.push(Instr::LoadBarHistory {
                                dst,
                                field: sf,
                                offset: off_reg,
                            });
                            return Ok(dst);
                        }
                        if let Some(bf) = map_builtin_field(name) {
                            let hist_slot = self.ensure_builtin_history(bf);
                            self.instrs.push(Instr::LoadBuiltinHistory {
                                dst,
                                field: bf,
                                hist_slot,
                                offset: off_reg,
                            });
                            return Ok(dst);
                        }
                        Err(FallbackReason::UnsupportedBuiltin(name.clone()))
                    }
                    _ => Err(FallbackReason::CompoundExpressionHistory),
                }
            }
            Expression::Call {
                name, arguments, ..
            } => self.lower_call(name, arguments),
            Expression::Tuple(_, _) => {
                Err(FallbackReason::UnsupportedExpression("tuple_expr".to_owned()))
            }
            Expression::Member { .. } => {
                Err(FallbackReason::UnsupportedExpression("member".to_owned()))
            }
            Expression::MethodCall { .. } => {
                Err(FallbackReason::UnsupportedExpression("method_call".to_owned()))
            }
            Expression::Statement(_, _) => {
                Err(FallbackReason::UnsupportedExpression("block_expr".to_owned()))
            }
        }
    }

    fn lower_tuple_ta_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
    ) -> Result<(Reg, usize), FallbackReason> {
        match name {
            "ta.macd" => {
                let bound = self.bind_ta_args(arguments, &["source", "fastlen", "slowlen", "siglen"])?;
                let slot = self.alloc_ta_slot(TaOp::Macd);
                let base = self.alloc_regs(3);
                self.instrs.push(Instr::TaEval {
                    dst: base,
                    ta_slot: slot,
                    op: TaOp::Macd,
                    args: bound,
                });
                Ok((base, 3))
            }
            "ta.supertrend" => {
                let bound = self.bind_ta_args(arguments, &["factor", "atrPeriod"])?;
                let slot = self.alloc_ta_slot(TaOp::Supertrend);
                let base = self.alloc_regs(2);
                self.instrs.push(Instr::TaEval {
                    dst: base,
                    ta_slot: slot,
                    op: TaOp::Supertrend,
                    args: bound,
                });
                Ok((base, 2))
            }
            "ta.bb" => {
                let bound = self.bind_ta_args(arguments, &["series", "length", "mult"])?;
                let slot = self.alloc_ta_slot(TaOp::Bb);
                let base = self.alloc_regs(3);
                self.instrs.push(Instr::TaEval {
                    dst: base,
                    ta_slot: slot,
                    op: TaOp::Bb,
                    args: bound,
                });
                Ok((base, 3))
            }
            _ => Err(FallbackReason::UnsupportedCall(name.to_owned())),
        }
    }

    fn lower_call(&mut self, name: &str, arguments: &[Argument]) -> Result<Reg, FallbackReason> {
        // 1. 标量转换与判空
        match name {
            "na" => {
                let src = self.bind_one(arguments, 0, None)?;
                let dst = self.alloc_reg();
                self.instrs.push(Instr::Cast {
                    dst,
                    op: CastOp::IsNa,
                    src,
                    alt: None,
                });
                return Ok(dst);
            }
            "nz" => {
                let src = self.bind_one(arguments, 0, Some("source"))?;
                let dst = self.alloc_reg();
                if let Some(rep_expr) = find_arg_expr(arguments, 1, Some("replacement")) {
                    // 保留上游 runtime/session/scalar.rs 的延迟求值语义：仅当 source 为 na 时才求值 replacement。
                    self.instrs.push(Instr::Unary {
                        dst,
                        op: UnOp::Plus,
                        src,
                    });
                    let is_na = self.alloc_reg();
                    self.instrs.push(Instr::Cast {
                        dst: is_na,
                        op: CastOp::IsNa,
                        src,
                        alt: None,
                    });
                    let j_not_na = self.instrs.len();
                    self.instrs.push(Instr::JumpIfFalse {
                        cond: is_na,
                        target: 0,
                    });
                    let rep_reg = self.lower_expr(rep_expr)?;
                    self.instrs.push(Instr::Cast {
                        dst,
                        op: CastOp::Nz,
                        src: rep_reg,
                        alt: None,
                    });
                    let end_pc = self.instrs.len() as u32;
                    self.instrs[j_not_na] = Instr::JumpIfFalse {
                        cond: is_na,
                        target: end_pc,
                    };
                } else {
                    self.instrs.push(Instr::Cast {
                        dst,
                        op: CastOp::Nz,
                        src,
                        alt: None,
                    });
                }
                return Ok(dst);
            }
            "int" | "float" | "bool" => {
                let src = self.bind_one(arguments, 0, None)?;
                let dst = self.alloc_reg();
                let op = match name {
                    "int" => CastOp::ToInt,
                    "float" => CastOp::ToFloat,
                    _ => CastOp::ToBool,
                };
                self.instrs.push(Instr::Cast {
                    dst,
                    op,
                    src,
                    alt: None,
                });
                return Ok(dst);
            }
            _ => {}
        }

        // 2. math.*（除 math.sum 归入 ta 窗口）
        if name.starts_with("math.") && name != "math.sum" {
            return self.lower_math_call(name, arguments);
        }

        // 3. strategy.*
        if name.starts_with("strategy.") {
            return self.lower_strategy_call(name, arguments);
        }

        // 4. ta.* 与 fixnan
        if name.starts_with("ta.") || name == "fixnan" {
            return self.lower_ta_call(name, arguments);
        }

        Err(FallbackReason::UnsupportedCall(name.to_owned()))
    }

    fn lower_math_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
    ) -> Result<Reg, FallbackReason> {
        let op = match name {
            "math.abs" => MathOp::Abs,
            "math.sqrt" => MathOp::Sqrt,
            "math.log" => MathOp::Ln,
            "math.log10" => MathOp::Log10,
            "math.exp" => MathOp::Exp,
            "math.sin" => MathOp::Sin,
            "math.cos" => MathOp::Cos,
            "math.tan" => MathOp::Tan,
            "math.asin" => MathOp::Asin,
            "math.acos" => MathOp::Acos,
            "math.atan" => MathOp::Atan,
            "math.todegrees" => MathOp::ToDegrees,
            "math.toradians" => MathOp::ToRadians,
            "math.floor" => MathOp::Floor,
            "math.ceil" => MathOp::Ceil,
            "math.round" => MathOp::Round,
            "math.round_to_mintick" => MathOp::RoundToMintick,
            "math.sign" => MathOp::Sign,
            "math.pow" => MathOp::Pow,
            "math.max" => MathOp::Max,
            "math.min" => MathOp::Min,
            "math.avg" => MathOp::Avg,
            _ => return Err(FallbackReason::UnsupportedCall(name.to_owned())),
        };
        if arguments.len() > 4 {
            return Err(FallbackReason::UnsupportedCall(format!("{name}(>4 args)")));
        }
        let mut args = [None; 4];
        for (i, a) in arguments.iter().enumerate() {
            args[i] = Some(self.lower_expr(&a.value)?);
        }
        let dst = self.alloc_reg();
        self.instrs.push(Instr::Math {
            dst,
            op,
            args,
            argc: arguments.len() as u8,
        });
        Ok(dst)
    }

    fn lower_ta_call(&mut self, name: &str, arguments: &[Argument]) -> Result<Reg, FallbackReason> {
        let (op, args) = match name {
            "ta.tr" => (TaOp::TrCall, self.bind_ta_args(arguments, &["handle_na"])?),
            "ta.sma" => (TaOp::Sma, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.ema" => (TaOp::Ema, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.rma" => (TaOp::Rma, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.wma" => (TaOp::Wma, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.stdev" => (
                TaOp::Stdev,
                self.bind_ta_args(arguments, &["source", "length", "biased"])?,
            ),
            "ta.variance" => (
                TaOp::Variance,
                self.bind_ta_args(arguments, &["source", "length", "biased"])?,
            ),
            "ta.highest" | "ta.lowest" => {
                let op = if name == "ta.highest" {
                    TaOp::Highest
                } else {
                    TaOp::Lowest
                };
                if arguments.len() == 1 && arguments[0].name.as_deref() != Some("source") {
                    let sf = if op == TaOp::Highest {
                        SourceField::High
                    } else {
                        SourceField::Low
                    };
                    let src = self.alloc_reg();
                    self.instrs.push(Instr::LoadBuiltin {
                        dst: src,
                        field: BuiltinField::Source(sf),
                    });
                    let [len, _, _, _] = self.bind_ta_args(arguments, &["length"])?;
                    (op, [Some(src), len, None, None])
                } else {
                    (op, self.bind_ta_args(arguments, &["source", "length"])?)
                }
            }
            "ta.change" => (
                TaOp::Change,
                self.bind_ta_args(arguments, &["source", "length"])?,
            ),
            "ta.mom" => (TaOp::Mom, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.roc" => (TaOp::Roc, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.rsi" => (TaOp::Rsi, self.bind_ta_args(arguments, &["source", "length"])?),
            "ta.cross" => (
                TaOp::Cross,
                self.bind_ta_args(arguments, &["source1", "source2"])?,
            ),
            "ta.crossover" => (
                TaOp::Crossover,
                self.bind_ta_args(arguments, &["source1", "source2"])?,
            ),
            "ta.crossunder" => (
                TaOp::Crossunder,
                self.bind_ta_args(arguments, &["source1", "source2"])?,
            ),
            "ta.sar" => (
                TaOp::Sar,
                self.bind_ta_args(arguments, &["start", "inc", "max"])?,
            ),
            "ta.atr" => (TaOp::Atr, self.bind_ta_args(arguments, &["length"])?),
            "ta.pivothigh" | "ta.pivotlow" => {
                let op = if name == "ta.pivothigh" {
                    TaOp::PivotHigh
                } else {
                    TaOp::PivotLow
                };
                if arguments.len() == 3 {
                    (
                        op,
                        self.bind_ta_args(arguments, &["source", "leftbars", "rightbars"])?,
                    )
                } else {
                    let sf = if op == TaOp::PivotHigh {
                        SourceField::High
                    } else {
                        SourceField::Low
                    };
                    let src = self.alloc_reg();
                    self.instrs.push(Instr::LoadBuiltin {
                        dst: src,
                        field: BuiltinField::Source(sf),
                    });
                    let [left, right, _, _] =
                        self.bind_ta_args(arguments, &["leftbars", "rightbars"])?;
                    (op, [Some(src), left, right, None])
                }
            }
            "ta.stoch" => (
                TaOp::Stoch,
                self.bind_ta_args(arguments, &["source", "peak", "valley", "length"])?,
            ),
            "ta.rising" => (
                TaOp::Rising,
                self.bind_ta_args(arguments, &["source", "length"])?,
            ),
            "ta.falling" => (
                TaOp::Falling,
                self.bind_ta_args(arguments, &["source", "length"])?,
            ),
            "ta.cum" => (TaOp::Cum, self.bind_ta_args(arguments, &["source"])?),
            "fixnan" => (TaOp::Fixnan, self.bind_ta_args(arguments, &["source"])?),
            "ta.barssince" => (
                TaOp::BarsSince,
                self.bind_ta_args(arguments, &["condition"])?,
            ),
            "ta.linreg" => (
                TaOp::Linreg,
                self.bind_ta_args(arguments, &["source", "length", "offset"])?,
            ),
            "math.sum" => (
                TaOp::MathSum,
                self.bind_ta_args(arguments, &["source", "length"])?,
            ),
            "ta.max" => (TaOp::Max, self.bind_ta_args(arguments, &["source"])?),
            "ta.min" => (TaOp::Min, self.bind_ta_args(arguments, &["source"])?),
            "ta.range" => (
                TaOp::Range,
                self.bind_ta_args(arguments, &["source", "length"])?,
            ),
            _ => return Err(FallbackReason::UnsupportedCall(name.to_owned())),
        };
        let slot = self.alloc_ta_slot(op);
        let dst = self.alloc_reg();
        self.instrs.push(Instr::TaEval {
            dst,
            ta_slot: slot,
            op,
            args,
        });
        Ok(dst)
    }

    fn lower_strategy_call(
        &mut self,
        name: &str,
        arguments: &[Argument],
    ) -> Result<Reg, FallbackReason> {
        let void_dst = self.alloc_reg();
        match name {
            "strategy.entry" | "strategy.order" => {
                let b = self.bind_named_map(
                    arguments,
                    &[
                        "id",
                        "direction",
                        "qty",
                        "limit",
                        "stop",
                        "oca_name",
                        "oca_type",
                        "comment",
                        "alert_message",
                    ],
                )?;
                let id = self.reg_or_na(b.get("id").copied());
                let direction = self.reg_or_na(b.get("direction").copied());
                self.instrs.push(Instr::StrategyEntry {
                    is_order: name == "strategy.order",
                    id,
                    direction,
                    qty: b.get("qty").copied(),
                    limit: b.get("limit").copied(),
                    stop: b.get("stop").copied(),
                    oca_name: b.get("oca_name").copied(),
                    oca_type: b.get("oca_type").copied(),
                    comment: b.get("comment").copied(),
                });
                Ok(void_dst)
            }
            "strategy.exit" => {
                let b = self.bind_named_map(
                    arguments,
                    &[
                        "id",
                        "from_entry",
                        "qty",
                        "qty_percent",
                        "profit",
                        "limit",
                        "loss",
                        "stop",
                        "trail_price",
                        "trail_points",
                        "trail_offset",
                        "oca_name",
                        "comment",
                        "comment_profit",
                        "comment_loss",
                        "comment_trailing",
                    ],
                )?;
                if b.contains_key("trail_price") || b.contains_key("trail_points") {
                    return Err(FallbackReason::TrailingStop);
                }
                let id = self.reg_or_na(b.get("id").copied());
                self.instrs.push(Instr::StrategyExit {
                    id,
                    from_entry: b.get("from_entry").copied(),
                    qty: b.get("qty").copied(),
                    qty_percent: b.get("qty_percent").copied(),
                    profit: b.get("profit").copied(),
                    limit: b.get("limit").copied(),
                    loss: b.get("loss").copied(),
                    stop: b.get("stop").copied(),
                    comment: b.get("comment").copied(),
                    comment_profit: b.get("comment_profit").copied(),
                    comment_loss: b.get("comment_loss").copied(),
                });
                Ok(void_dst)
            }
            "strategy.close" => {
                let b = self.bind_named_map(arguments, &["id", "comment", "qty", "qty_percent"])?;
                let id = self.reg_or_na(b.get("id").copied());
                self.instrs.push(Instr::StrategyClose {
                    id,
                    qty: b.get("qty").copied(),
                    qty_percent: b.get("qty_percent").copied(),
                    comment: b.get("comment").copied(),
                });
                Ok(void_dst)
            }
            "strategy.close_all" => {
                let b = self.bind_named_map(arguments, &["comment"])?;
                self.instrs.push(Instr::StrategyCloseAll {
                    comment: b.get("comment").copied(),
                });
                Ok(void_dst)
            }
            "strategy.cancel" => {
                let b = self.bind_named_map(arguments, &["id"])?;
                let id = self.reg_or_na(b.get("id").copied());
                self.instrs.push(Instr::StrategyCancel { id });
                Ok(void_dst)
            }
            "strategy.cancel_all" => {
                self.instrs.push(Instr::StrategyCancelAll);
                Ok(void_dst)
            }
            "strategy.default_entry_qty" => {
                let b = self.bind_named_map(arguments, &["fill_price"])?;
                let price = self.reg_or_na(b.get("fill_price").copied());
                self.instrs.push(Instr::StrategyDefaultEntryQty {
                    dst: void_dst,
                    price,
                });
                Ok(void_dst)
            }
            "strategy.risk.allow_entry_in" => {
                let b = self.bind_named_map(arguments, &["value"])?;
                let direction = self.reg_or_na(b.get("value").copied());
                self.instrs
                    .push(Instr::StrategyRiskAllowEntryIn { direction });
                Ok(void_dst)
            }
            "strategy.risk.max_position_size" => {
                let b = self.bind_named_map(arguments, &["contracts"])?;
                let contracts = self.reg_or_na(b.get("contracts").copied());
                self.instrs
                    .push(Instr::StrategyRiskMaxPositionSize { contracts });
                Ok(void_dst)
            }
            "strategy.risk.max_drawdown" => {
                let b = self.bind_named_map(arguments, &["value", "type"])?;
                let value = self.reg_or_na(b.get("value").copied());
                let kind = self.reg_or_na(b.get("type").copied());
                self.instrs
                    .push(Instr::StrategyRiskMaxDrawdown { value, kind });
                Ok(void_dst)
            }
            "strategy.risk.max_intraday_loss" => {
                let b = self.bind_named_map(arguments, &["value", "type"])?;
                let value = self.reg_or_na(b.get("value").copied());
                let kind = self.reg_or_na(b.get("type").copied());
                self.instrs
                    .push(Instr::StrategyRiskMaxIntradayLoss { value, kind });
                Ok(void_dst)
            }
            "strategy.risk.max_intraday_filled_orders" => {
                let b = self.bind_named_map(arguments, &["count"])?;
                let count = self.reg_or_na(b.get("count").copied());
                self.instrs
                    .push(Instr::StrategyRiskMaxIntradayFilledOrders { count });
                Ok(void_dst)
            }
            "strategy.risk.max_cons_loss_days" => {
                let b = self.bind_named_map(arguments, &["count"])?;
                let count = self.reg_or_na(b.get("count").copied());
                self.instrs
                    .push(Instr::StrategyRiskMaxConsLossDays { count });
                Ok(void_dst)
            }
            _ => Err(FallbackReason::UnsupportedCall(name.to_owned())),
        }
    }

    fn reg_or_na(&mut self, reg: Option<Reg>) -> Reg {
        if let Some(r) = reg {
            return r;
        }
        let r = self.alloc_reg();
        self.instrs.push(Instr::LoadConst {
            dst: r,
            val: Value::Na,
        });
        r
    }

    fn bind_one(
        &mut self,
        arguments: &[Argument],
        index: usize,
        key: Option<&str>,
    ) -> Result<Reg, FallbackReason> {
        if let Some(r) = self.bind_opt(arguments, index, key)? {
            return Ok(r);
        }
        let dst = self.alloc_reg();
        self.instrs.push(Instr::LoadConst {
            dst,
            val: Value::Na,
        });
        Ok(dst)
    }

    fn bind_opt(
        &mut self,
        arguments: &[Argument],
        index: usize,
        key: Option<&str>,
    ) -> Result<Option<Reg>, FallbackReason> {
        if let Some(expr) = find_arg_expr(arguments, index, key) {
            return Ok(Some(self.lower_expr(expr)?));
        }
        Ok(None)
    }

    /// 对齐上游 `builtins::ta::call::operands` 的参数匹配与源码求值顺序。
    fn bind_ta_args(
        &mut self,
        arguments: &[Argument],
        parameters: &[&str],
    ) -> Result<[Option<Reg>; 4], FallbackReason> {
        let mut slots = [None; 4];
        for (i, arg) in arguments.iter().enumerate() {
            let slot = match arg.name.as_deref() {
                None if i < parameters.len() => i,
                None => continue,
                Some(raw_name) => {
                    let mapped = match (parameters, raw_name) {
                        (["source", ..], "series") => "source",
                        (["series", ..], "source") => "series",
                        (["source", "peak", "valley", "length"], "high") => "peak",
                        (["source", "peak", "valley", "length"], "low") => "valley",
                        _ => raw_name,
                    };
                    let Some(pos) = parameters.iter().position(|&p| p == mapped) else {
                        continue;
                    };
                    pos
                }
            };
            if slot < 4 {
                slots[slot] = Some(self.lower_expr(&arg.value)?);
            }
        }
        Ok(slots)
    }

    /// 对齐上游 `drawings::bind`（按源码顺序求值全部实参，再按位置/具名绑定）。
    fn bind_named_map(
        &mut self,
        arguments: &[Argument],
        parameters: &[&'static str],
    ) -> Result<HashMap<&'static str, Reg>, FallbackReason> {
        let mut evaluated = Vec::with_capacity(arguments.len());
        for arg in arguments {
            evaluated.push((arg.name.as_deref(), self.lower_expr(&arg.value)?));
        }
        let mut bound = HashMap::new();
        let mut pos_idx = 0usize;
        for (name, reg) in evaluated {
            if let Some(label) = name {
                if let Some(&param) = parameters.iter().find(|&&p| p == label) {
                    bound.insert(param, reg);
                }
            } else {
                while pos_idx < parameters.len() && bound.contains_key(parameters[pos_idx]) {
                    pos_idx += 1;
                }
                if pos_idx < parameters.len() {
                    bound.insert(parameters[pos_idx], reg);
                    pos_idx += 1;
                }
            }
        }
        Ok(bound)
    }
}

fn is_input_call(name: &str) -> bool {
    matches!(
        name,
        "input"
            | "input.int"
            | "input.float"
            | "input.bool"
            | "input.string"
            | "input.source"
            | "input.price"
    )
}

fn convert_input_default(v: &InputValue) -> Result<ParamValue, FallbackReason> {
    match v {
        InputValue::Int(n) => Ok(ParamValue::Int(*n)),
        InputValue::Float(f) => Ok(ParamValue::Float(*f)),
        InputValue::Bool(b) => Ok(ParamValue::Bool(*b)),
        InputValue::String(s) => Ok(ParamValue::String(s.clone())),
        InputValue::Source(s) => {
            let sf = SourceField::from_name(s)
                .ok_or_else(|| FallbackReason::UnsupportedBuiltin(s.clone()))?;
            Ok(ParamValue::Source(sf))
        }
        InputValue::Color(_) => Err(FallbackReason::UnsupportedExpression(
            "input.color".to_owned(),
        )),
    }
}

fn map_bin_op(op: BinaryOperator) -> Result<BinOp, FallbackReason> {
    match op {
        BinaryOperator::Add => Ok(BinOp::Add),
        BinaryOperator::Subtract => Ok(BinOp::Sub),
        BinaryOperator::Multiply => Ok(BinOp::Mul),
        BinaryOperator::Divide => Ok(BinOp::Div),
        BinaryOperator::Modulo => Ok(BinOp::Mod),
        BinaryOperator::Power => Ok(BinOp::Pow),
        BinaryOperator::Equal => Ok(BinOp::Eq),
        BinaryOperator::NotEqual => Ok(BinOp::Ne),
        BinaryOperator::Less => Ok(BinOp::Lt),
        BinaryOperator::LessEqual => Ok(BinOp::Le),
        BinaryOperator::Greater => Ok(BinOp::Gt),
        BinaryOperator::GreaterEqual => Ok(BinOp::Ge),
        BinaryOperator::And | BinaryOperator::Or => {
            Err(FallbackReason::UnsupportedExpression("logical_op".to_owned()))
        }
    }
}

fn map_builtin_field(name: &str) -> Option<BuiltinField> {
    if let Some(sf) = SourceField::from_name(name) {
        return Some(BuiltinField::Source(sf));
    }
    Some(match name {
        "bar_index" => BuiltinField::BarIndex,
        "time" => BuiltinField::Time,
        "last_bar_index" => BuiltinField::LastBarIndex,
        "ta.tr" => BuiltinField::TaTr,
        "syminfo.mintick" => BuiltinField::Mintick,
        "syminfo.pointvalue" => BuiltinField::PointValue,
        "barstate.isfirst" => BuiltinField::BarIsFirst,
        "barstate.islast" => BuiltinField::BarIsLast,
        "barstate.ishistory" => BuiltinField::BarIsHistory,
        "barstate.isconfirmed" => BuiltinField::BarIsConfirmed,
        "strategy.position_size" => BuiltinField::StrategyPositionSize,
        "strategy.position_avg_price" => BuiltinField::StrategyPositionAvgPrice,
        "strategy.equity" => BuiltinField::StrategyEquity,
        "strategy.netprofit" => BuiltinField::StrategyNetProfit,
        "strategy.openprofit" => BuiltinField::StrategyOpenProfit,
        "strategy.initial_capital" => BuiltinField::StrategyInitialCapital,
        "strategy.closedtrades" => BuiltinField::StrategyClosedTrades,
        "strategy.opentrades" => BuiltinField::StrategyOpenTrades,
        "strategy.wintrades" => BuiltinField::StrategyWinTrades,
        "strategy.losstrades" => BuiltinField::StrategyLossTrades,
        "strategy.grossprofit" => BuiltinField::StrategyGrossProfit,
        "strategy.grossloss" => BuiltinField::StrategyGrossLoss,
        "strategy.max_drawdown" => BuiltinField::StrategyMaxDrawdown,
        "strategy.max_drawdown_percent" => BuiltinField::StrategyMaxDrawdownPct,
        "strategy.max_runup" => BuiltinField::StrategyMaxRunup,
        "strategy.max_runup_percent" => BuiltinField::StrategyMaxRunupPct,
        _ => return None,
    })
}

fn find_arg_expr<'a>(
    arguments: &'a [Argument],
    index: usize,
    key: Option<&str>,
) -> Option<&'a Expression> {
    if let Some(k) = key
        && let Some(found) = arguments.iter().find(|a| a.name.as_deref() == Some(k))
    {
        return Some(&found.value);
    }
    if index < arguments.len() && arguments[index].name.is_none() {
        return Some(&arguments[index].value);
    }
    None
}
