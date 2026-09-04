"""Versioned, data-driven factor and strategy registry.

The expression evaluator is deliberately small: only registered vector operations,
series arithmetic and comparisons are accepted. User supplied text never reaches eval().
"""
from __future__ import annotations

import ast
import copy
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REGISTRY_PATH = Path(__file__).with_name("registry.json")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _series(value: Any, index: pd.Index) -> pd.Series:
    if isinstance(value, pd.Series):
        return value.reindex(index)
    return pd.Series(value, index=index)


def _sma(close: pd.Series, window: Any) -> pd.Series:
    return close.rolling(_positive_int(window, "window"), min_periods=1).mean()


def _ema(close: pd.Series, window: Any) -> pd.Series:
    return close.ewm(span=_positive_int(window, "window"), adjust=False, min_periods=1).mean()


def _rsi(close: pd.Series, window: Any) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(_positive_int(window, "window"), min_periods=1).mean()
    loss = (-delta.clip(upper=0)).rolling(_positive_int(window, "window"), min_periods=1).mean()
    return (100 - 100 / (1 + gain / loss.replace(0, np.nan))).fillna(50)


def _roc(close: pd.Series, window: Any) -> pd.Series:
    return close.pct_change(_positive_int(window, "window"))


def _atr(high: pd.Series, low: pd.Series, close: pd.Series, window: Any) -> pd.Series:
    previous = close.shift(1)
    true_range = pd.concat([high - low, (high - previous).abs(), (low - previous).abs()], axis=1).max(axis=1)
    return true_range.rolling(_positive_int(window, "window"), min_periods=1).mean()


def _zscore(value: pd.Series, window: Any = 60) -> pd.Series:
    w = _positive_int(window, "window")
    mean = value.rolling(w, min_periods=2).mean()
    std = value.rolling(w, min_periods=2).std().replace(0, np.nan)
    return ((value - mean) / std).fillna(0)


def _bb_upper(close: pd.Series, window: Any, alpha: Any) -> pd.Series:
    mean = _sma(close, window)
    std = close.rolling(_positive_int(window, "window"), min_periods=1).std().fillna(0)
    return mean + float(alpha) * std


def _cross_above(left: Any, right: Any, index: pd.Index) -> pd.Series:
    a, b = _series(left, index), _series(right, index)
    return ((a > b) & (a.shift(1) <= b.shift(1))).fillna(False)


def _cross_below(left: Any, right: Any, index: pd.Index) -> pd.Series:
    a, b = _series(left, index), _series(right, index)
    return ((a < b) & (a.shift(1) >= b.shift(1))).fillna(False)


def _positive_int(value: Any, name: str) -> int:
    result = int(value)
    if result < 1:
        raise ValueError(f"{name} must be >= 1")
    return result


_FUNCTIONS = {
    "sma": lambda args, index: _sma(_series(args[0], index), args[1]),
    "ema": lambda args, index: _ema(_series(args[0], index), args[1]),
    "rsi": lambda args, index: _rsi(_series(args[0], index), args[1]),
    "roc": lambda args, index: _roc(_series(args[0], index), args[1]),
    "atr": lambda args, index: _atr(_series(args[0], index), _series(args[1], index), _series(args[2], index), args[3]),
    "zscore": lambda args, index: _zscore(_series(args[0], index), args[1] if len(args) > 1 else 60),
    "bb_upper": lambda args, index: _bb_upper(_series(args[0], index), args[1], args[2]),
    "cross_above": lambda args, index: _cross_above(args[0], args[1], index),
    "cross_below": lambda args, index: _cross_below(args[0], args[1], index),
}
_ALLOWED_NODES = (ast.Expression, ast.Name, ast.Load, ast.Constant, ast.Call, ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.Mod, ast.UnaryOp, ast.USub, ast.UAdd, ast.Compare, ast.Gt, ast.GtE, ast.Lt, ast.LtE, ast.Eq, ast.NotEq, ast.BitAnd, ast.BitOr, ast.And, ast.Or, ast.BoolOp)


def evaluate_expression(expression: str, frame: pd.DataFrame, params: dict[str, Any], extra: dict[str, Any] | None = None) -> Any:
    if not isinstance(expression, str) or not expression.strip():
        raise ValueError("expression is required")
    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as exc:
        raise ValueError(f"invalid expression: {exc.msg}") from exc
    if any(not isinstance(node, _ALLOWED_NODES) for node in ast.walk(tree)):
        raise ValueError("expression contains an unsupported operation")

    context: dict[str, Any] = {name.lower(): frame[name] for name in frame.columns}
    context.update(params)
    context.update(extra or {})
    index = frame.index

    def visit(node: ast.AST) -> Any:
        if isinstance(node, ast.Expression):
            return visit(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float, bool)):
            return node.value
        if isinstance(node, ast.Name):
            if node.id not in context:
                raise ValueError(f"unknown expression name: {node.id}")
            return context[node.id]
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in _FUNCTIONS or node.keywords:
                raise ValueError("only registered positional functions are allowed")
            return _FUNCTIONS[node.func.id]([visit(arg) for arg in node.args], index)
        if isinstance(node, ast.BinOp):
            left, right = visit(node.left), visit(node.right)
            return {ast.Add: lambda: left + right, ast.Sub: lambda: left - right, ast.Mult: lambda: left * right, ast.Div: lambda: left / right.replace(0, np.nan) if isinstance(right, pd.Series) else left / right, ast.Pow: lambda: left ** right, ast.Mod: lambda: left % right}[type(node.op)]()
        if isinstance(node, ast.UnaryOp):
            value = visit(node.operand)
            return -value if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.Compare):
            result = visit(node.left)
            for op, comparator in zip(node.ops, node.comparators):
                other = visit(comparator)
                result = {ast.Gt: result > other, ast.GtE: result >= other, ast.Lt: result < other, ast.LtE: result <= other, ast.Eq: result == other, ast.NotEq: result != other}[type(op)]
            return result
        if isinstance(node, ast.BoolOp):
            values = [visit(value) for value in node.values]
            result = values[0]
            for value in values[1:]:
                result = (result & value) if isinstance(node.op, ast.And) else (result | value)
            return result
        raise ValueError("unsupported expression")

    return visit(tree)

def evaluate_factor_metrics(
    factor: dict[str, Any],
    frame: pd.DataFrame,
    params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Evaluate one factor and return bounded, explainable research metrics."""
    values = _series(
        evaluate_expression(factor["expression"], frame, params or {}),
        frame.index,
    ).replace([np.inf, -np.inf], np.nan)
    valid = values.dropna()
    forward_returns = frame["Close"].pct_change().shift(-1)
    paired = pd.concat([valid.rename("factor"), forward_returns.rename("forward_return")], axis=1).dropna()
    ic = paired["factor"].corr(paired["forward_return"]) if len(paired) >= 2 else np.nan
    return {
        "factor_id": factor["id"],
        "factor_version": int(factor.get("version", 1)),
        "sample_count": int(len(frame)),
        "valid_count": int(valid.size),
        "coverage": round(float(valid.size / len(frame)), 6) if len(frame) else 0.0,
        "mean": round(float(valid.mean()), 8) if not valid.empty else None,
        "std": round(float(valid.std(ddof=0)), 8) if not valid.empty else None,
        "min": round(float(valid.min()), 8) if not valid.empty else None,
        "max": round(float(valid.max()), 8) if not valid.empty else None,
        "forward_ic": round(float(ic), 8) if pd.notna(ic) else None,
    }



def _validate_definition(item: dict[str, Any], kind: str) -> dict[str, Any]:
    required = ["id", "name", "status", "provenance"]
    if kind == "factor":
        required.extend(["expression", "inputs", "params"])
    else:
        required.extend(["entry_expression", "exit_expression"])
    missing = [key for key in required if not item.get(key)]
    if missing:
        raise ValueError(f"missing fields: {', '.join(missing)}")
    if not isinstance(item["id"], str) or not item["id"].replace("_", "").replace("-", "").isalnum():
        raise ValueError("id must contain only letters, numbers, _ or -")
    if item["status"] not in {"draft", "active", "archived"}:
        raise ValueError("status must be draft, active or archived")
    if item["provenance"] not in {"builtin", "user", "imported"}:
        raise ValueError("provenance must be builtin, user or imported")
    if kind == "factor":
        if not isinstance(item["inputs"], list) or not all(isinstance(value, str) for value in item["inputs"]):
            raise ValueError("inputs must be a list of column names")
        if not isinstance(item["params"], list):
            raise ValueError("params must be a list")
        item.setdefault(
            "output",
            {"kind": "series", "dtype": "float64", "semantic": "factor_value"},
        )
        output = item["output"]
        if not isinstance(output, dict) or output.get("kind") != "series" or not output.get("dtype"):
            raise ValueError("output must declare a series kind and dtype")
    item.setdefault("version", 1)
    item.setdefault("created_at", _now())
    item["updated_at"] = _now()
    return item


class Registry:
    def __init__(self, path: Path = REGISTRY_PATH):
        self.path = path
        self.data = self._load()

    def _load(self) -> dict[str, list[dict[str, Any]]]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return {"factors": data.get("factors", []), "strategies": data.get("strategies", [])}
        except (OSError, json.JSONDecodeError) as exc:
            raise RuntimeError(f"cannot load registry: {exc}") from exc

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, temp_name = tempfile.mkstemp(prefix="registry-", suffix=".json", dir=self.path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(self.data, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
            os.replace(temp_name, self.path)
        finally:
            if os.path.exists(temp_name):
                os.unlink(temp_name)

    def _key(self, kind: str) -> str:
        return "factors" if kind == "factor" else "strategies"

    def list(self, kind: str, include_archived: bool = False) -> list[dict[str, Any]]:
        items = self.data[self._key(kind)]
        return copy.deepcopy(items if include_archived else [item for item in items if item.get("status") != "archived"])

    def get(self, kind: str, item_id: str) -> dict[str, Any]:
        for item in self.data[self._key(kind)]:
            if item["id"] == item_id:
                return copy.deepcopy(item)
        raise KeyError(item_id)

    def upsert(self, kind: str, payload: dict[str, Any], item_id: str | None = None) -> dict[str, Any]:
        item = copy.deepcopy(payload)
        if item_id is not None:
            item["id"] = item_id
        _validate_definition(item, kind)
        key = self._key(kind)
        for index, existing in enumerate(self.data[key]):
            if existing["id"] == item["id"]:
                if existing.get("provenance") == "builtin" and item.get("provenance") == "user":
                    raise ValueError("builtin definitions cannot be overwritten as user definitions")
                item["version"] = int(existing.get("version", 1)) + 1
                item["created_at"] = existing.get("created_at", item["created_at"])
                self.data[key][index] = item
                self._save()
                return copy.deepcopy(item)
        item["version"] = 1
        self.data[key].append(item)
        self._save()
        return copy.deepcopy(item)

    def archive(self, kind: str, item_id: str) -> dict[str, Any]:
        item = self.get(kind, item_id)
        item["status"] = "archived"
        return self.upsert(kind, item, item_id)

    def snapshot(self, strategy_id: str) -> dict[str, Any]:
        strategy = self.get("strategy", strategy_id)
        factors = [self.get("factor", factor_id) for factor_id in strategy.get("factor_ids", [])]
        return {"strategy": strategy, "factors": factors}

    def evaluate_strategy(self, strategy_id: str, frame: pd.DataFrame, params: dict[str, Any]) -> tuple[pd.Series, pd.Series, dict[str, Any]]:
        strategy = self.get("strategy", strategy_id)
        merged = {item["name"]: item.get("default") for item in strategy.get("params", [])}
        merged.update(params)
        score = pd.Series(0.0, index=frame.index)
        if strategy.get("weights") or "score" in strategy["entry_expression"] or "score" in strategy["exit_expression"]:
            for factor_id in strategy.get("factor_ids", []):
                factor = self.get("factor", factor_id)
                value = evaluate_expression(factor["expression"], frame, merged)
                score = score + _series(value, frame.index).fillna(0) * float(strategy.get("weights", {}).get(factor_id, 1.0))
        extra = {"score": score}
        entries = evaluate_expression(strategy["entry_expression"], frame, merged, extra)
        exits = evaluate_expression(strategy["exit_expression"], frame, merged, extra)
        return _series(entries, frame.index).fillna(False).astype(bool), _series(exits, frame.index).fillna(False).astype(bool), self.snapshot(strategy_id)


registry = Registry()
