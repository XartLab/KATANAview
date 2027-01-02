---- MODULE AsIsTerminal ----
(*
 * TLA+ specification of KATANAview's baseline (As-Is, B0) cross-panel
 * coordination across L1-L5 (frozen snapshot: origin/main 5767b37d2).
 *
 * Strictly 1-to-1 isomorphic to scripts/model_checker.py with rules = {}.
 * Uses TLC-compatible FiniteSets + Sequences (true FIFO netQueue).
 * All environment and network fault events are identical to UnifiedKernel.tla;
 * only protocol handling differs (no R1-R6 guards).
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

\* 1. Switch group symbol (L1) - appends SYM packet to FIFO netQueue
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

\* 2. Deliver any packet in FIFO netQueue (out-of-order idx >= 1, optional duplication)
DeliverPacket(idx, keepDup) ==
    /\ idx \in 1..Len(netQueue)
    /\ LET pkt   == netQueue[idx]
           qNext == IF keepDup THEN netQueue ELSE RemoveAt(netQueue, idx)
       IN
       \/ /\ pkt.kind = "SYM"
          /\ domSym' = pkt.a1
          /\ domSymEp' = pkt.ep
          /\ ticketSym' = pkt.a1
          /\ ticketSymEp' = pkt.ep
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed,
                         ord1Status, dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ORD_STALE"
          /\ chartOrd1Price' = pkt.a1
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
       \/ /\ pkt.kind = "FILL_STALE"
          /\ ord1Filled' = pkt.a1
          /\ ord1Regressed' = (ord1Regressed \/ (pkt.a1 < ord1Filled))
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Status, dragPending, leaseActive, leaseTarget,
                         chartOrd1Price, stratOpened, enginePos, seenExecs, reconcileAdj,
                         ledgerCausalLinked, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ENG_SYNC"
          /\ seenExecs' = seenExecs \cup {"exec:E1"}
          /\ ledgerCausalLinked' = (ledgerCausalLinked \/ (pkt.a2 # ""))
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, reconcileAdj, rationaleIndexed,
                         replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "REAL_FILL"
          /\ seenExecs' = seenExecs \cup {"exec:E1"}
          /\ netQueue' = qNext
          /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                         ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                         remoteDrift, staleDeltaApplied, groupSym, symEpoch,
                         domSym, domSymEp, ticketSym, ticketSymEp, staleOrderAccepted,
                         ord1Price, ord1Filled, ord1Regressed, ord1Status,
                         dragPending, leaseActive, leaseTarget, chartOrd1Price,
                         stratOpened, enginePos, reconcileAdj, ledgerCausalLinked,
                         rationaleIndexed, replayClicked, replayTimeOk, replayRationaleOk>>
       \/ /\ pkt.kind = "ACCT_DELTA"
          /\ tableAcct' = pkt.a1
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

\* 3. Submit order under stale context (no R2 guard -> accepted)
SubmitOrderStale ==
    /\ (~connected \/ ticketSym # groupSym \/ ticketSymEp # symEpoch
        \/ ticketAcct # activeAcct \/ ticketAcctEp # acctEpoch)
    /\ ~staleOrderAccepted
    /\ staleOrderAccepted' = TRUE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 4. Drag-to-modify Order 1 without lease (pill-state.ts drops hold on pending ack)
DragModifySubmit ==
    /\ ord1Status = "working"
    /\ ord1Price = 100
    /\ ~dragPending
    /\ Len(netQueue) <= MaxQueue - 2
    /\ dragPending' = TRUE
    /\ leaseActive' = FALSE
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

\* 5. Non-atomic cancel-then-place failure -> silent orphan (client.ts:754-761)
NonAtomicReplaceFail ==
    /\ ord1Status = "working"
    /\ ord1Status' = "orphan_unalerted"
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

\* 6. Order 1 partial fill + delayed stale update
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

\* 7. Strategy opens Order 2 (no R5 -> no Intent/rationale, async ENG_SYNC + REAL_FILL)
StrategySignalOpen ==
    /\ ~stratOpened
    /\ Len(netQueue) <= MaxQueue - 2
    /\ stratOpened' = TRUE
    /\ enginePos' = 1
    /\ rationaleIndexed' = FALSE
    /\ netQueue' = Append(Append(netQueue,
           [kind |-> "ENG_SYNC",  a1 |-> "E1", a2 |-> "", ep |-> 0]),
           [kind |-> "REAL_FILL", a1 |-> "E1", a2 |-> "", ep |-> 0])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   seenExecs, reconcileAdj, ledgerCausalLinked,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 8. Engine-scoped realign writes synthetic "reconcile:1" (venue-reports.ts:1051)
EngineRealign ==
    /\ stratOpened
    /\ "exec:E1" \notin seenExecs
    /\ reconcileAdj = 0
    /\ "reconcile:1" \notin seenExecs
    /\ seenExecs' = seenExecs \cup {"reconcile:1"}
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, reconcileAdj, ledgerCausalLinked,
                   rationaleIndexed, replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

\* 9. Historical fill click (TradesBody.tsx:94-96 symbol-only, no time jump/rationale)
ClickHistoricalFill ==
    /\ stratOpened
    /\ "exec:E1" \in seenExecs
    /\ ~replayClicked
    /\ replayClicked' = TRUE
    /\ replayTimeOk' = FALSE
    /\ replayRationaleOk' = FALSE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed, netQueue>>

\* 10. Switch viewAccount only (store.ts:1708-1714) + enqueue pre-switch ACCT_DELTA
SwitchAccount ==
    /\ acctEpoch < MaxAcctEpoch
    /\ Len(netQueue) < MaxQueue
    /\ LET nxtAcct == OtherAcct(activeAcct)
       IN /\ viewAcct # nxtAcct
          /\ viewAcct' = nxtAcct
          /\ netQueue' = Append(netQueue, [kind |-> "ACCT_DELTA", a1 |-> activeAcct, a2 |-> "", ep |-> acctEpoch])
    /\ UNCHANGED <<activeAcct, acctEpoch, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, connected, dcUsed, reconciling,
                   remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 11. Disconnect -> pickTradeAccount silent failover to OtherAcct (trade-accounts.ts:31-36)
EnvDisconnect ==
    /\ connected
    /\ ~dcUsed
    /\ Len(netQueue) < MaxQueue
    /\ LET otherAcct == OtherAcct(activeAcct)
       IN /\ connected' = FALSE
          /\ dcUsed' = TRUE
          /\ ticketAcct' = otherAcct
          /\ netQueue' = Append(netQueue, [kind |-> "ACCT_DELTA", a1 |-> otherAcct, a2 |-> "", ep |-> acctEpoch])
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcctEp, reconciling, remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk>>

\* 12. Remote state drift while disconnected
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

\* 13. Reconnect without snapshot barrier -> remoteDrift persists
EnvReconnect ==
    /\ ~connected
    /\ connected' = TRUE
    /\ reconciling' = FALSE
    /\ UNCHANGED <<activeAcct, acctEpoch, viewAcct, tableAcct, tableMixed,
                   ticketAcct, ticketAcctEp, dcUsed, remoteDrift, staleDeltaApplied,
                   groupSym, symEpoch, domSym, domSymEp, ticketSym, ticketSymEp,
                   staleOrderAccepted, ord1Price, ord1Filled, ord1Regressed, ord1Status,
                   dragPending, leaseActive, leaseTarget, chartOrd1Price,
                   stratOpened, enginePos, seenExecs, reconcileAdj,
                   ledgerCausalLinked, rationaleIndexed,
                   replayClicked, replayTimeOk, replayRationaleOk, netQueue>>

Next ==
    \/ SwitchGroupSymbol
    \/ (\E idx \in 1..Len(netQueue) : DeliverPacket(idx, FALSE) \/ DeliverPacket(idx, TRUE))
    \/ SubmitOrderStale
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
