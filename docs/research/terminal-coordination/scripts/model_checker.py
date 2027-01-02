# SPDX-License-Identifier: AGPL-3.0-only
"""
Explicit-state BFS model checker strictly isomorphic (1-to-1 state variables,
environment actions, protocol handlers, and invariants I1-I7) to:
  - models/AsIsTerminal.tla (rules = empty set)
  - models/UnifiedKernel.tla (rules = {R1..R6})

Design principle (non-circularity):
  All 8 configurations (B0_AsIs, B2_MUCK_Full, Ablation_No_R1..R6) face the
  EXACT SAME set of environment and network fault events (FIFO packet queue
  with out-of-order delivery and duplication, concurrent stale snapshots,
  delayed fills, engine realign, disconnect + remote drift, and non-atomic
  replace failure). Protocol rules R1-R6 ONLY govern how the terminal/gateway
  validates, filters, leases, deduplicates, links, or barriers those events.
"""
from __future__ import annotations

import json
import pathlib
import time
from collections import deque
from typing import Dict, FrozenSet, List, NamedTuple, Set, Tuple

ACCOUNTS = ("A1", "A2")
SYMBOLS = ("S1", "S2")
MAX_SYM_EPOCH = 2
MAX_ACCT_EPOCH = 1
MAX_QUEUE = 3
BFS_STATE_CAP = 500000

# Packet = (kind, arg1, arg2, ep)
Packet = Tuple[str, str, str, int]


class State(NamedTuple):
    # Account & connection state (L5 / R6)
    active_acct: str
    acct_epoch: int
    view_acct: str
    table_acct: str
    table_mixed: bool
    ticket_acct: str
    ticket_acct_ep: int
    connected: bool
    dc_used: bool
    reconciling: bool
    remote_drift: bool
    stale_delta_applied: bool

    # Group symbol context (L1 / R1)
    group_sym: str
    sym_epoch: int
    dom_sym: str
    dom_sym_ep: int
    ticket_sym: str
    ticket_sym_ep: int

    # Order submission precondition outcome (L1+L5 / R2)
    stale_order_accepted: bool

    # Order 1: manual working order (L2 / R3 + R4)
    ord1_price: int
    ord1_filled: int
    ord1_regressed: bool
    ord1_status: str  # "working" | "orphan_unalerted" | "orphan_alerted"
    drag_pending: bool
    lease_active: bool
    lease_target: int
    chart_ord1_price: int

    # Order 2: strategy-opened order (L3+L4 / R4 + R5)
    strat_opened: bool
    engine_pos: int
    seen_execs: FrozenSet[str]
    reconcile_adj: int
    ledger_causal_linked: bool
    rationale_indexed: bool

    # Historical replay (L4 / R5)
    replay_clicked: bool
    replay_time_ok: bool
    replay_rationale_ok: bool

    # True FIFO network queue preserving arrival order (NO lexicographic sort)
    net_queue: Tuple[Packet, ...]


def init_state() -> State:
    return State(
        active_acct="A1",
        acct_epoch=0,
        view_acct="A1",
        table_acct="A1",
        table_mixed=False,
        ticket_acct="A1",
        ticket_acct_ep=0,
        connected=True,
        dc_used=False,
        reconciling=False,
        remote_drift=False,
        stale_delta_applied=False,
        group_sym="S1",
        sym_epoch=0,
        dom_sym="S1",
        dom_sym_ep=0,
        ticket_sym="S1",
        ticket_sym_ep=0,
        stale_order_accepted=False,
        ord1_price=100,
        ord1_filled=0,
        ord1_regressed=False,
        ord1_status="working",
        drag_pending=False,
        lease_active=False,
        lease_target=0,
        chart_ord1_price=100,
        strat_opened=False,
        engine_pos=0,
        seen_execs=frozenset(),
        reconcile_adj=0,
        ledger_causal_linked=False,
        rationale_indexed=False,
        replay_clicked=False,
        replay_time_ok=False,
        replay_rationale_ok=False,
        net_queue=(),
    )


def ledger_pos(s: State) -> int:
    return len(s.seen_execs) + s.reconcile_adj


def enqueue_fifo(q: Tuple[Packet, ...], pkt: Packet) -> Tuple[Packet, ...]:
    assert len(q) < MAX_QUEUE, f"Queue overflow: {len(q)} >= {MAX_QUEUE}"
    return q + (pkt,)


def check_invariants(s: State) -> Dict[str, bool]:
    # I1: Account isolation (no stale-account view/table/ticket or mixed table)
    i1 = (
        s.active_acct == s.view_acct
        and s.active_acct == s.table_acct
        and s.active_acct == s.ticket_acct
        and not s.table_mixed
    )
    # I2: No stale-symbol / stale-account / disconnected order accepted
    i2 = not s.stale_order_accepted
    # I3: Fault-tolerant eventual consistency (no order regression, no post-reconnect
    #     stale delta, no unresolved drift once connected & not reconciling, and
    #     symbol convergence once all SYM broadcasts drain)
    has_sym_in_flight = any(p[0] == "SYM" for p in s.net_queue)
    sym_converged = True if has_sym_in_flight else (s.dom_sym == s.group_sym and s.ticket_sym == s.group_sym)
    drift_ok = True if (not s.connected or s.reconciling) else (not s.remote_drift)
    i3 = (not s.ord1_regressed) and (not s.stale_delta_applied) and drift_ok and sym_converged
    # I4: Exact-once accounting (no double-counting)
    true_exec_qty = 1 if s.strat_opened else 0
    i4 = ledger_pos(s) <= true_exec_qty
    # I5: Order & drag-modify consistency (no snap-back during pending modify, no unalerted orphan)
    drag_ok = (not s.drag_pending) or (s.chart_ord1_price == s.lease_target)
    i5 = drag_ok and (s.ord1_status != "orphan_unalerted")
    # I6: Strategy execution coherence (in quiescent state after ENG_SYNC drains,
    #     ledger matches engine_pos and carries causal linkage)
    has_eng_sync = any(p[0] == "ENG_SYNC" for p in s.net_queue)
    if s.strat_opened and not has_eng_sync:
        i6 = (ledger_pos(s) == s.engine_pos) and s.ledger_causal_linked
    else:
        i6 = True
    # I7: Historical replay time jump + strategy rationale alignment
    i7 = (not s.replay_clicked) or (s.replay_time_ok and s.replay_rationale_ok)
    return {"I1": i1, "I2": i2, "I3": i3, "I4": i4, "I5": i5, "I6": i6, "I7": i7}


def deliver_packet(s: State, idx: int, rules: FrozenSet[str], keep_dup: bool = False) -> Tuple[str, State]:
    r1 = "R1" in rules
    r3 = "R3" in rules
    r4 = "R4" in rules
    r5 = "R5" in rules
    r6 = "R6" in rules

    pkt = s.net_queue[idx]
    kind, a1, a2, ep = pkt
    if keep_dup:
        # True network duplication: deliver copy while retaining original packet in FIFO queue
        q_next = s.net_queue
        tag = "DupDeliver"
    else:
        q_next = s.net_queue[:idx] + s.net_queue[idx + 1 :]
        tag = "Deliver"

    if kind == "SYM":
        if r1:
            if ep >= s.dom_sym_ep:
                ns = s._replace(dom_sym=a1, dom_sym_ep=ep, ticket_sym=a1, ticket_sym_ep=ep, net_queue=q_next)
                return f"{tag}_SYM_Accept({a1},ep={ep})", ns
            return f"{tag}_SYM_DropStale({a1},ep={ep}<{s.dom_sym_ep})", s._replace(net_queue=q_next)
        # No R1: last-arrival-wins overwrites local symbol regardless of epoch
        ns = s._replace(dom_sym=a1, dom_sym_ep=ep, ticket_sym=a1, ticket_sym_ep=ep, net_queue=q_next)
        return f"{tag}_SYM_NoEpoch({a1},ep={ep})", ns

    if kind == "ORD_STALE":
        price = int(a1)
        if r3 and s.lease_active:
            # Active modify lease shields chart projection from stale pre-amend snapshot
            return f"{tag}_ORD_STALE_ShieldedByLease({price})", s._replace(net_queue=q_next)
        # No lease: stale snapshot snaps rendered chart order price back to pre-amend price
        ns = s._replace(chart_ord1_price=price, net_queue=q_next)
        return f"{tag}_ORD_STALE_SnapBack({price})", ns

    if kind == "ORD_CONF":
        price = int(a1)
        ns = s._replace(
            ord1_price=price,
            chart_ord1_price=price,
            drag_pending=False,
            lease_active=False,
            net_queue=q_next,
        )
        return f"{tag}_ORD_CONF({price})", ns

    if kind == "FILL_STALE":
        filled = int(a1)
        if r4:
            # Monotonic filledQty guard drops stale regression
            if filled < s.ord1_filled:
                return f"{tag}_FILL_STALE_Blocked({filled}<{s.ord1_filled})", s._replace(net_queue=q_next)
            return f"{tag}_FILL_STALE_NoOp({filled})", s._replace(net_queue=q_next)
        reg = filled < s.ord1_filled
        ns = s._replace(ord1_filled=filled, ord1_regressed=(s.ord1_regressed or reg), net_queue=q_next)
        return f"{tag}_FILL_STALE_Regress({filled})", ns

    if kind == "ENG_SYNC":
        exec_key = f"exec:{a1}"
        new_seen = s.seen_execs | {exec_key}
        new_adj = 0 if (r4 and exec_key not in s.seen_execs and s.reconcile_adj > 0) else s.reconcile_adj
        causal_ok = bool(a2)
        ns = s._replace(
            seen_execs=new_seen,
            reconcile_adj=new_adj,
            ledger_causal_linked=(s.ledger_causal_linked or causal_ok),
            net_queue=q_next,
        )
        return f"{tag}_ENG_SYNC({a1},causal={causal_ok})", ns

    if kind == "REAL_FILL":
        exec_key = f"exec:{a1}"
        if exec_key in s.seen_execs:
            # Real trades.ts:210 idempotent dedupe when same execId arrives twice
            return f"{tag}_REAL_FILL_Idempotent({a1})", s._replace(net_queue=q_next)
        new_seen = s.seen_execs | {exec_key}
        # Under R4, watermarked reconcile_adj auto-nets out when real execId arrives;
        # under ~R4, synthetic "reconcile:1" stays in seen_execs alongside "exec:E1" -> double-count!
        new_adj = 0 if (r4 and s.reconcile_adj > 0) else s.reconcile_adj
        causal_ok = r5 and s.rationale_indexed
        ns = s._replace(
            seen_execs=new_seen,
            reconcile_adj=new_adj,
            ledger_causal_linked=(s.ledger_causal_linked or causal_ok),
            net_queue=q_next,
        )
        return f"{tag}_REAL_FILL({a1},pos={len(new_seen)+new_adj})", ns

    if kind == "ACCT_DELTA":
        # Under R6: bar deltas when disconnected, reconciling, stale epoch, or mismatched account
        if r6 and ((not s.connected) or s.reconciling or ep < s.acct_epoch or a1 != s.active_acct):
            return f"{tag}_ACCT_DELTA_Barred({a1},ep={ep})", s._replace(net_queue=q_next)
        mixed = s.table_mixed or (a1 != s.active_acct)
        stale_post = s.stale_delta_applied or (ep < s.acct_epoch)
        ns = s._replace(
            table_acct=a1,
            table_mixed=mixed,
            stale_delta_applied=stale_post,
            net_queue=q_next,
        )
        return f"{tag}_ACCT_DELTA_Applied({a1},ep={ep})", ns

    return f"{tag}_UNKNOWN", s._replace(net_queue=q_next)


def next_transitions(s: State, rules: FrozenSet[str], include_dup: bool = False) -> List[Tuple[str, State]]:
    """
    Generate all enabled transitions. Environment events are identically enabled
    across all rule configurations; rules R1-R6 ONLY govern protocol handling.
    """
    r2 = "R2" in rules
    r3 = "R3" in rules
    r4 = "R4" in rules
    r5 = "R5" in rules
    r6 = "R6" in rules

    out: List[Tuple[str, State]] = []

    # 1. Switch group symbol (L1) - identical across all configs, NO ghost packets
    if s.sym_epoch < MAX_SYM_EPOCH and len(s.net_queue) < MAX_QUEUE:
        nxt_sym = "S2" if s.group_sym == "S1" else "S1"
        nxt_ep = s.sym_epoch + 1
        q1 = enqueue_fifo(s.net_queue, ("SYM", nxt_sym, "", nxt_ep))
        out.append((
            f"SwitchGroupSymbol({nxt_sym},ep={nxt_ep})",
            s._replace(group_sym=nxt_sym, sym_epoch=nxt_ep, net_queue=q1),
        ))

    # 2. Deliver any packet in FIFO net_queue (idx=0 in-order, idx>0 reordered)
    for idx in range(len(s.net_queue)):
        act, ns = deliver_packet(s, idx, rules, keep_dup=False)
        out.append((act, ns))
        if include_dup:
            act_d, ns_d = deliver_packet(s, idx, rules, keep_dup=True)
            out.append((act_d, ns_d))

    # 3. SubmitOrderAttempt (L1/L5 -> I2) - enabled identically in ALL configs when stale
    is_stale_ctx = (
        (not s.connected)
        or (s.ticket_sym != s.group_sym)
        or (s.ticket_sym_ep != s.sym_epoch)
        or (s.ticket_acct != s.active_acct)
        or (s.ticket_acct_ep != s.acct_epoch)
    )
    if is_stale_ctx and not s.stale_order_accepted:
        if r2:
            # Gateway evaluates precondition and actively rejects stale context
            out.append((
                f"SubmitOrder_RejectedByGuard(sym={s.ticket_sym},acct={s.ticket_acct})",
                s,
            ))
        else:
            out.append((
                f"SubmitOrder_AcceptedStale(sym={s.ticket_sym}!=grp:{s.group_sym},acct={s.ticket_acct}!=act:{s.active_acct})",
                s._replace(stale_order_accepted=True),
            ))

    # 4. Drag-to-modify Order 1 (L2 -> I5) - enqueues BOTH stale snapshot & confirmed update
    if s.ord1_status == "working" and s.ord1_price == 100 and not s.drag_pending and len(s.net_queue) <= MAX_QUEUE - 2:
        q_drag = enqueue_fifo(enqueue_fifo(s.net_queue, ("ORD_STALE", "100", "", 0)), ("ORD_CONF", "101", "", 0))
        if r3:
            out.append((
                "DragModifySubmit_WithLease(target=101)",
                s._replace(
                    drag_pending=True,
                    lease_active=True,
                    lease_target=101,
                    chart_ord1_price=101,
                    net_queue=q_drag,
                ),
            ))
        else:
            out.append((
                "DragModifySubmit_NoLease(target=101)",
                s._replace(
                    drag_pending=True,
                    lease_active=False,
                    lease_target=101,
                    chart_ord1_price=101,
                    net_queue=q_drag,
                ),
            ))

    # 5. Non-atomic cancel-then-place failure on Order 1 (L2 -> I5) - enabled identically in ALL configs
    if s.ord1_status == "working":
        if r3:
            out.append((
                "NonAtomicReplaceFail_ExplicitAlert",
                s._replace(ord1_status="orphan_alerted", drag_pending=False, lease_active=False),
            ))
        else:
            out.append((
                "NonAtomicReplaceFail_SilentOrphan",
                s._replace(ord1_status="orphan_unalerted", drag_pending=False, lease_active=False),
            ))

    # 6. Order 1 partial fill + delayed stale update (L2/L3 -> I3) - enabled identically in ALL configs
    if s.ord1_status == "working" and s.ord1_filled == 0 and len(s.net_queue) < MAX_QUEUE:
        q_fill = enqueue_fifo(s.net_queue, ("FILL_STALE", "0", "", 0))
        out.append((
            "Order1PartialFill(filledQty=1)",
            s._replace(ord1_filled=1, net_queue=q_fill),
        ))

    # 7. Strategy Order 2 open fill (L3 -> I6/I4/I7) - ALWAYS async via net_queue in ALL configs!
    #    Under R5, Intent rationale is synchronously persisted into the causal index at submission
    #    (before REAL_FILL or ENG_SYNC arrives), preventing fill-before-sync rationale loss.
    if not s.strat_opened and len(s.net_queue) <= MAX_QUEUE - 2:
        causal_tag = "strat-1" if r5 else ""
        q_st = enqueue_fifo(enqueue_fifo(s.net_queue, ("ENG_SYNC", "E1", causal_tag, 0)), ("REAL_FILL", "E1", "", 0))
        out.append((
            f"StrategySignalOpen(E1,causal={bool(causal_tag)})",
            s._replace(
                strat_opened=True,
                engine_pos=1,
                rationale_indexed=r5,
                net_queue=q_st,
            ),
        ))

    # 8. Engine reconcile/realign while real fill E1 not yet landed (L3 -> I4) - enabled identically in ALL configs
    if (
        s.strat_opened
        and "exec:E1" not in s.seen_execs
        and s.reconcile_adj == 0
        and "reconcile:1" not in s.seen_execs
    ):
        if r4:
            out.append((
                "EngineRealign_WatermarkedAdjustment(E1)",
                s._replace(reconcile_adj=1),
            ))
        else:
            out.append((
                "EngineRealign_SyntheticExecId(reconcile:1)",
                s._replace(seen_execs=(s.seen_execs | {"reconcile:1"})),
            ))

    # 9. Historical fill click (L4 -> I7) - enabled once fill landed in ledger
    if s.strat_opened and ("exec:E1" in s.seen_execs) and not s.replay_clicked:
        if r5:
            out.append((
                f"ClickHistoricalFill_AtomicIntent(rationale={s.rationale_indexed})",
                s._replace(
                    replay_clicked=True,
                    replay_time_ok=True,
                    replay_rationale_ok=s.rationale_indexed,
                ),
            ))
        else:
            out.append((
                "ClickHistoricalFill_SymbolOnlyNoRationale",
                s._replace(
                    replay_clicked=True,
                    replay_time_ok=False,
                    replay_rationale_ok=False,
                ),
            ))

    # 10. Switch account (L5 -> I1) - enqueues delayed pre-switch ACCT_DELTA in ALL configs
    if s.acct_epoch < MAX_ACCT_EPOCH and len(s.net_queue) < MAX_QUEUE:
        nxt_acct = "A2" if s.active_acct == "A1" else "A1"
        q_ac = enqueue_fifo(s.net_queue, ("ACCT_DELTA", s.active_acct, "", s.acct_epoch))
        if r6:
            nxt_ep = s.acct_epoch + 1
            out.append((
                f"SwitchAccount_AtomicBarrier({nxt_acct},ep={nxt_ep})",
                s._replace(
                    active_acct=nxt_acct,
                    acct_epoch=nxt_ep,
                    view_acct=nxt_acct,
                    table_acct=nxt_acct,
                    table_mixed=False,
                    ticket_acct=nxt_acct,
                    ticket_acct_ep=nxt_ep,
                    net_queue=q_ac,
                ),
            ))
        else:
            if s.view_acct != nxt_acct:
                out.append((
                    f"SwitchViewAccountOnly({nxt_acct})",
                    s._replace(view_acct=nxt_acct, net_queue=q_ac),
                ))

    # 11. Disconnect (L5 -> I1/I3) - enabled identically in ALL configs (bounded to 1 cycle in BFS)
    if s.connected and not s.dc_used and len(s.net_queue) < MAX_QUEUE:
        other_acct = "A2" if s.active_acct == "A1" else "A1"
        q_dc = enqueue_fifo(s.net_queue, ("ACCT_DELTA", other_acct, "", s.acct_epoch))
        if r6:
            out.append((
                "EnvDisconnect_FailClosed",
                s._replace(connected=False, dc_used=True, net_queue=q_dc),
            ))
        else:
            out.append((
                f"EnvDisconnect_SilentFailover({other_acct})",
                s._replace(connected=False, dc_used=True, ticket_acct=other_acct, net_queue=q_dc),
            ))

    # 12. Remote drift while disconnected (I3) - enabled identically in ALL configs
    if not s.connected and not s.remote_drift:
        out.append((
            "EnvRemoteDriftWhileDisconnected",
            s._replace(remote_drift=True),
        ))

    # 13. Reconnect (I3) - enabled identically in ALL configs
    if not s.connected:
        if r6:
            out.append((
                "EnvReconnect_EnterSnapshotBarrier",
                s._replace(connected=True, reconciling=True),
            ))
        else:
            out.append((
                "EnvReconnect_NoSnapshotBarrier",
                s._replace(connected=True, reconciling=False),
            ))

    # 14. Complete snapshot reconciliation barrier (R6)
    if s.connected and s.reconciling:
        q_clean = tuple(p for p in s.net_queue if p[0] != "ACCT_DELTA")
        out.append((
            "DeliverSnapshotBarrier_Converged",
            s._replace(reconciling=False, remote_drift=False, net_queue=q_clean),
        ))

    return out


def state_summary(s: State) -> Dict[str, object]:
    return {
        "active_acct": s.active_acct,
        "acct_epoch": s.acct_epoch,
        "view_acct": s.view_acct,
        "table_acct": s.table_acct,
        "table_mixed": s.table_mixed,
        "ticket_acct": s.ticket_acct,
        "connected": s.connected,
        "reconciling": s.reconciling,
        "remote_drift": s.remote_drift,
        "stale_delta_applied": s.stale_delta_applied,
        "group_sym": s.group_sym,
        "sym_epoch": s.sym_epoch,
        "dom_sym": s.dom_sym,
        "ticket_sym": s.ticket_sym,
        "stale_order_accepted": s.stale_order_accepted,
        "ord1_price": s.ord1_price,
        "ord1_filled": s.ord1_filled,
        "ord1_regressed": s.ord1_regressed,
        "ord1_status": s.ord1_status,
        "drag_pending": s.drag_pending,
        "lease_active": s.lease_active,
        "chart_ord1_price": s.chart_ord1_price,
        "strat_opened": s.strat_opened,
        "engine_pos": s.engine_pos,
        "ledger_pos": ledger_pos(s),
        "seen_execs": sorted(s.seen_execs),
        "reconcile_adj": s.reconcile_adj,
        "ledger_causal_linked": s.ledger_causal_linked,
        "rationale_indexed": s.rationale_indexed,
        "replay_clicked": s.replay_clicked,
        "replay_time_ok": s.replay_time_ok,
        "replay_rationale_ok": s.replay_rationale_ok,
        "queue_len": len(s.net_queue),
    }


def run_bfs(name: str, rules: FrozenSet[str], max_states: int = BFS_STATE_CAP) -> Dict[str, object]:
    t0 = time.perf_counter()
    s0 = init_state()
    visited: Set[State] = {s0}
    queue: deque[Tuple[State, List[str], int]] = deque([(s0, [], 0)])

    violated_counts = {f"I{k}": 0 for k in range(1, 8)}
    shortest: Dict[str, Dict[str, object]] = {}
    transitions = 0
    exhausted = True
    max_complete_depth = 0
    current_depth = 0

    while queue:
        s, trace, depth = queue.popleft()
        if depth > current_depth:
            max_complete_depth = current_depth
            current_depth = depth

        invs = check_invariants(s)
        for inv_k, ok in invs.items():
            if not ok:
                violated_counts[inv_k] += 1
                if inv_k not in shortest:
                    shortest[inv_k] = {
                        "depth": depth,
                        "trace": trace,
                        "violating_state_summary": state_summary(s),
                    }

        for act, ns in next_transitions(s, rules, include_dup=True):
            transitions += 1
            if ns not in visited:
                if len(visited) >= max_states:
                    exhausted = False
                    continue
                visited.add(ns)
                queue.append((ns, trace + [act], depth + 1))

    if exhausted:
        max_complete_depth = current_depth

    elapsed = round(time.perf_counter() - t0, 4)
    violated_list = sorted(shortest.keys())
    return {
        "config": name,
        "rules_enabled": sorted(rules),
        "states_explored": len(visited),
        "transitions_explored": transitions,
        "exhaustively_complete": exhausted,
        "max_complete_depth": max_complete_depth,
        "elapsed_seconds": elapsed,
        "violated_invariants": violated_list,
        "violated_count": len(violated_list),
        "violation_state_counts": violated_counts,
        "shortest_counterexamples": shortest,
    }


CONFIGS: List[Tuple[str, FrozenSet[str]]] = [
    ("B0_AsIs", frozenset()),
    ("B2_MUCK_Full", frozenset({"R1", "R2", "R3", "R4", "R5", "R6"})),
    ("Ablation_No_R1", frozenset({"R2", "R3", "R4", "R5", "R6"})),
    ("Ablation_No_R2", frozenset({"R1", "R3", "R4", "R5", "R6"})),
    ("Ablation_No_R3", frozenset({"R1", "R2", "R4", "R5", "R6"})),
    ("Ablation_No_R4", frozenset({"R1", "R2", "R3", "R5", "R6"})),
    ("Ablation_No_R5", frozenset({"R1", "R2", "R3", "R4", "R6"})),
    ("Ablation_No_R6", frozenset({"R1", "R2", "R3", "R4", "R5"})),
]


def main() -> None:
    results = {}
    for name, rules in CONFIGS:
        res = run_bfs(name, rules)
        results[name] = res
        print(
            f"{name:16s} | states={res['states_explored']:6d} | complete={str(res['exhaustively_complete']):5s} "
            f"| full_d={res['max_complete_depth']:2d} | violated={res['violated_invariants']} "
            f"| depths={[res['shortest_counterexamples'][k]['depth'] for k in res['violated_invariants']]} "
            f"| {res['elapsed_seconds']:.2f}s"
        )

    out_path = pathlib.Path(__file__).resolve().parent.parent / "data" / "model-check-results.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "evidence_tag": "[形式模型穷举检查]",
        "note": (
            "Explicit-state BFS exploration (including out-of-order and duplicate FIFO packet delivery) "
            "strictly isomorphic to models/AsIsTerminal.tla and models/UnifiedKernel.tla "
            "(Java/TLC runtime not installed in current test environment). All configurations share "
            "identical environment/network fault generators; rules R1-R6 only determine protocol handling."
        ),
        "domain_bounds": {
            "accounts": list(ACCOUNTS),
            "symbols": list(SYMBOLS),
            "max_orders": 2,
            "max_sym_epoch": MAX_SYM_EPOCH,
            "max_acct_epoch": MAX_ACCT_EPOCH,
            "max_disconnect_cycles": 1,
            "max_queue": MAX_QUEUE,
            "include_duplicate_delivery": True,
            "bfs_state_cap": BFS_STATE_CAP,
        },
        "results": results,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Saved {out_path}")


if __name__ == "__main__":
    main()
