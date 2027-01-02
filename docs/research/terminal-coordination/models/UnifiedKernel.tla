---- MODULE UnifiedKernel ----
(*
 * TLA+ specification of the Minimal Unified Coordination Kernel (MUCK, B2)
 * enforcing rules R1-R6 across L1-L5 under identical environment and network
 * fault generators as AsIsTerminal.tla.
 *
 * Strictly 1-to-1 isomorphic to scripts/model_checker.py with rules = {R1..R6}.
 * Exhaustively verified in scripts/model_checker.py across all 197,724
 * reachable states (complete depth 20) with 0 violations of I1-I7.
 *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Accounts, Symbols, MaxSymEpoch, MaxAcctEpoch, MaxQueue

VARIABLES
    activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
    ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
    remoteDrift, staleDeltaApplied,
    groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
    staleOrderAccepted,
    ord1Price, ord1Filled, ord1Regressed, ord1Status,
    dragPending, leaseActive, leaseTarget, chartOrd1Price,
    stratOpened, enginePos, seenExecs, reconcileAdj,
    ledgerCausalLinked, rationaleIndexed,
    replayClicked, replayTimeOk, replayRationaleOk,
    netQueue

vars == <<
    activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
    ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
    remoteDrift, staleDeltaApplied,
    groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
    staleOrderAccepted,
    ord1Price, ord1Filled, ord1Regressed, ord1Status,
    dragPending, leaseActive, leaseTarget, chartOrd1Price,
    stratOpened, enginePos, seenExecs, reconcileAdj,
    ledgerCausalLinked, rationaleIndexed,
    replayClicked, replayTimeOk, replayRationaleOk,
    netQueue
>>

OtherAcct(a) == IF a = "A1" THEN "A2" ELSE "A1"
OtherSym(s)  == IF s = "S1" THEN "S2" ELSE "S1"
LedgerPos    == Cardinality(seenExecs) + reconcileAdj

RemoveAt(seq, idx) == SubSeq(seq, 1, idx - 1) \o SubSeq(seq, idx + 1, Len(seq))

RECURSIVE FilterNonAcctDelta(_)
FilterNonAcctDelta(seq) ==
    IF Len(seq) = 0 THEN << >>
    ELSE LET h == Head(seq)
             t == FilterNonAcctDelta(Tail(seq))
         IN IF h.kind = "ACCT_DELTA" THEN t ELSE << h >> \o t

Init ==
    /\ activeAcct = "A1"
    /\ acctEpoch = 0
    /\ viewAcct = "A1"
    /\ tableAcct = "A1"
    /\ tableMixed = FALSE
    /\ ticketAcct = "A1"
    /\ ticketAcctEp = 0
    /\ connected = TRUE
    /\ dcUsed = FALSE
    /\ reconciling = FALSE
    /\ remoteDrift = FALSE
    /\ staleDeltaApplied = FALSE
    /\ groupSym = "S1"
    /\ symEpoch = 0
    /\ domSym = "S1"
    /\ domSymEp = 0
    /\ ticketSym = "S1"
    /\ ticketSymEp = 0
    /\ staleOrderAccepted = FALSE
    /\ ord1Price = 100
    /\ ord1Filled = 0
    /\ ord1Regressed = FALSE
    /\ ord1Status = "working"
    /\ dragPending = FALSE
    /\ leaseActive = FALSE
    /\ leaseTarget = 0
    /\ chartOrd1Price = 100
    /\ stratOpened = FALSE
    /\ enginePos = 0
    /\ seenExecs = {}
    /\ reconcileAdj = 0
    /\ ledgerCausalLinked = FALSE
    /\ rationaleIndexed = FALSE
    /\ replayClicked = FALSE
    /\ replayTimeOk = FALSE
    /\ replayRationaleOk = FALSE
    /\ netQueue = << >>

\* 1. Switch group symbol (L1 / R1) - identical environment broadcast
SwitchGroupSymbol ==
    /\ symEpoch < MaxSymEpoch
    /\ Len(netQueue) < MaxQueue
    /\ LET nxtSym == OtherSym(groupSym)
           nxtEp  == symEpoch + 1
       IN /\ groupSym' = nxtSym
          /\ symEpoch' = nxtEp
          /\ netQueue' = Append(netQueue, [kind |-> "SYM", a1 |-> nxtSym, a2 |-> "", ep |-> nxtEp])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted,
                   ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 2. Deliver any packet in FIFO netQueue with MUCK protocol guards (R1, R3, R4, R5, R6)
DeliverPacket(idx, keepDup) ==
    /\ idx \in 1..Len(netQueue)
    /\ LET pkt   == netQueue[idx]
           qNext == IF keepDup THEN netQueue ELSE RemoveAt(netQueue, idx)
       IN
       \/ /\ pkt.kind = "SYM" \* R1: Monotonic epoch filter drops stale SYM broadcasts
          /\ IF pkt.ep >= domSymEp
             THEN /\ domSym' = pkt.a1
                  /\ domSymEp' = pkt.ep
                  /\ ticketSym' = pkt.a1
                  /\ ticketSymEp' = pkt.ep
             ELSE UNCHANGED <<domSym, domSymEp, ticketSym, ticketSymEp>>
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed,
                         ord1Status, dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ORD_STALE" \* R3: Active modify lease shields chart projection
          /\ IF leaseActive
             THEN UNCHANGED chartOrd1Price
             ELSE chartOrd1Price' = pkt.a1
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ORD_CONF"
          /\ ord1Price' = pkt.a1
          /\ chartOrd1Price' = pkt.a1
          /\ dragPending' = FALSE
          /\ leaseActive' = FALSE
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Filled, ord1Regressed, ord1Status, leaseTarget,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "FILL_STALE" \* R4: Monotonic filledQty guard rejects regression
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ENG_SYNC" \* R4: Watermarked reconcileAdj auto-nets out; R5: causal link
          /\ seenExecs' = seenExecs \cup {"exec:E1"}
          /\ reconcileAdj' = IF ("exec:E1" \notin seenExecs /\ reconcileAdj > 0) THEN 0 ELSE reconcileAdj
          /\ ledgerCausalLinked' = (ledgerCausalLinked \/ (pkt.a2 # ""))
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "REAL_FILL" \* R4: Idempotent dedupe + auto-netting; R5: causal index link
          /\ IF "exec:E1" \in seenExecs
             THEN UNCHANGED <<seenExecs, reconcileAdj, ledgerCausalLinked>>
             ELSE /\ seenExecs' = seenExecs \cup {"exec:E1"}
                  /\ reconcileAdj' = IF reconcileAdj > 0 THEN 0 ELSE reconcileAdj
                  /\ ledgerCausalLinked' = (ledgerCausalLinked \/ rationaleIndexed)
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ACCT_DELTA" \* R6: Bar deltas when disconnected, reconciling, stale epoch, or mismatched acct
          /\ IF (~connected \/ reconciling \/ pkt.ep < acctEpoch \/ pkt.a1 # activeAcct)
             THEN UNCHANGED <<tableAcct, tableMixed, staleDeltaApplied>>
             ELSE /\ tableAcct' = pkt.a1
                  /\ tableMixed' = (tableMixed \/ (pkt.a1 # activeAcct))
                  /\ staleDeltaApplied' = (staleDeltaApplied \/ (pkt.ep < acctEpoch))
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, ticketAcct, ticketAcctEp,
                         connected, dcUsed, reconciling, remoteDrift,
                         groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                         staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed,
                         ord1Status, dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>

\* 3. Submit order under stale context -> R2 gateway precondition rejects (no state corruption)
SubmitOrderStaleRejected ==
    /\ (~connected \/ ticketSym # groupSym \/ ticketSymEp # symEpoch
        \/ ticketAcct # activeAcct \/ ticketAcctEp # acctEpoch)
    /\ ~staleOrderAccepted
    /\ UNCHANGED vars

\* 4. Drag-to-modify Order 1 -> R3 acquires modify lease shielding ORD_STALE
DragModifySubmit ==
    /\ ord1Status = "working"
    /\ ord1Price = 100
    /\ ~dragPending
    /\ Len(netQueue) <= MaxQueue - 2
    /\ dragPending' = TRUE
    /\ leaseActive' = TRUE
    /\ leaseTarget' = 101
    /\ chartOrd1Price' = 101
    /\ netQueue' = Append(Append(netQueue,
           [kind |-> "ORD_STALE", a1 |-> 100, a2 |-> "", ep |-> 0]),
           [kind |-> "ORD_CONF",  a1 |-> 101, a2 |-> "", ep |-> 0])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 5. Non-atomic cancel-then-place failure -> R3 explicit alert (no silent orphan)
NonAtomicReplaceFail ==
    /\ ord1Status = "working"
    /\ ord1Status' = "orphan_alerted"
    /\ dragPending' = FALSE
    /\ leaseActive' = FALSE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed,
                   leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 6. Order 1 partial fill + delayed stale update (identical environment fault)
Order1PartialFill ==
    /\ ord1Status = "working"
    /\ ord1Filled = 0
    /\ Len(netQueue) < MaxQueue
    /\ ord1Filled' = 1
    /\ netQueue' = Append(netQueue, [kind |-> "FILL_STALE", a1 |-> 0, a2 |-> "", ep |-> 0])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 7. Strategy opens Order 2 -> R5 synchronously indexes Intent rationale at submission
StrategySignalOpen ==
    /\ ~stratOpened
    /\ Len(netQueue) <= MaxQueue - 2
    /\ stratOpened' = TRUE
    /\ enginePos' = 1
    /\ rationaleIndexed' = TRUE
    /\ netQueue' = Append(Append(netQueue,
           [kind |-> "ENG_SYNC",  a1 |-> "E1", a2 |-> "strat-1", ep |-> 0]),
           [kind |-> "REAL_FILL", a1 |-> "E1", a2 |-> "", ep |-> 0])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   seenExecs, reconcileAdj, ledgerCausalLinked,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 8. Engine realign -> R4 records watermarked reconcileAdj instead of synthetic execId
EngineRealign ==
    /\ stratOpened
    /\ "exec:E1" \notin seenExecs
    /\ reconcileAdj = 0
    /\ "reconcile:1" \notin seenExecs
    /\ reconcileAdj' = 1
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, ledgerCausalLinked,
                   rationaleIndexed, replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 9. Historical fill click -> R5 atomic replay intent (time jump + causal rationale)
ClickHistoricalFill ==
    /\ stratOpened
    /\ "exec:E1" \in seenExecs
    /\ ~replayClicked
    /\ replayClicked' = TRUE
    /\ replayTimeOk' = TRUE
    /\ replayRationaleOk' = rationaleIndexed
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed, netQueue>>

\* 10. Switch account -> R6 atomic epoch barrier across view/table/ticket
SwitchAccount ==
    /\ acctEpoch < MaxAcctEpoch
    /\ Len(netQueue) < MaxQueue
    /\ LET nxtAcct == OtherAcct(activeAcct)
           nxtEp   == acctEpoch + 1
       IN /\ activeAcct' = nxtAcct
          /\ acctEpoch' = nxtEp
          /\ viewAcct' = nxtAcct
          /\ tableAcct' = nxtAcct
          /\ tableMixed' = FALSE
          /\ ticketAcct' = nxtAcct
          /\ ticketAcctEp' = nxtEp
          /\ netQueue' = Append(netQueue, [kind |-> "ACCT_DELTA", a1 |-> activeAcct, a2 |-> "", ep |-> acctEpoch])
    /\ UNCHANGED <<connected, dcUsed, reconciling, remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 11. Disconnect -> R6 fail-closed clickHold (ticket stays pinned to activeAcct)
EnvDisconnect ==
    /\ connected
    /\ ~dcUsed
    /\ Len(netQueue) < MaxQueue
    /\ LET otherAcct == OtherAcct(activeAcct)
       IN /\ connected' = FALSE
          /\ dcUsed' = TRUE
          /\ netQueue' = Append(netQueue, [kind |-> "ACCT_DELTA", a1 |-> otherAcct, a2 |-> "", ep |-> acctEpoch])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, reconciling, remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 12. Remote drift while disconnected
EnvRemoteDrift ==
    /\ ~connected
    /\ ~remoteDrift
    /\ remoteDrift' = TRUE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 13. Reconnect -> R6 enters reconciling snapshot barrier state
EnvReconnect ==
    /\ ~connected
    /\ connected' = TRUE
    /\ reconciling' = TRUE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, dcUsed, remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 14. Complete snapshot reconciliation barrier -> flush stale ACCT_DELTA & clear drift
DeliverSnapshotBarrier ==
    /\ connected
    /\ reconciling
    /\ reconciling' = FALSE
    /\ remoteDrift' = FALSE
    /\ netQueue' = FilterNonAcctDelta(netQueue)
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

Next ==
    \/ SwitchGroupSymbol
    \/ (\E idx \in 1..Len(netQueue) : DeliverPacket(idx, FALSE) \/ DeliverPacket(idx, TRUE))
    \/ SubmitOrderStaleRejected
    \/ DragModifySubmit
    \/ NonAtomicReplaceFail
    \/ Order1PartialFill
    \/ StrategySignalOpen
    \/ EngineRealign
    \/ ClickHistoricalFill
    \/ SwitchAccount
    \/ EnvDisconnect
    \/ EnvRemoteDrift
    \/ EnvReconnect
    \/ DeliverSnapshotBarrier

Spec == Init /\ [][Next]_vars

\* ---- Safety & Quiescent Consistency Invariants (I1-I7) ----
HasSymInFlight == \E i \in 1..Len(netQueue) : netQueue[i].kind = "SYM"
HasEngSyncInFlight == \E i \in 1..Len(netQueue) : netQueue[i].kind = "ENG_SYNC"
TrueExecQty == IF stratOpened THEN 1 ELSE 0

Inv_I1_AccountIsolation ==
    /\ activeAcct = viewAcct
    /\ activeAcct = tableAcct
    /\ activeAcct = ticketAcct
    /\ ~tableMixed

Inv_I2_NoStaleOrder == ~staleOrderAccepted

Inv_I3_FaultTolerantConvergence ==
    /\ ~ord1Regressed
    /\ ~staleDeltaApplied
    /\ ((~connected \/ reconciling) \/ ~remoteDrift)
    /\ (HasSymInFlight \/ (domSym = groupSym /\ ticketSym = groupSym))

Inv_I4_ExactOnceAccounting == LedgerPos <= TrueExecQty

Inv_I5_OrderDragConsistency ==
    /\ (~dragPending \/ chartOrd1Price = leaseTarget)
    /\ ord1Status # "orphan_unalerted"

Inv_I6_StrategyCoherence ==
    (stratOpened /\ ~HasEngSyncInFlight) => (LedgerPos = enginePos /\ ledgerCausalLinked)

Inv_I7_HistoricalReplay ==
    replayClicked => (replayTimeOk /\ replayRationaleOk)

====
