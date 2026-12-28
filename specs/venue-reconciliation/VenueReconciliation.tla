---- MODULE VenueReconciliation ----
\* Venue account stream reconciliation, snapshot gating, and drawdown halt persistence:
\*   T1: Do not infer an order missing/closed before the post-connect snapshot has loaded.
\*   T2: Distinguish local inferred_closed from exchange terminal so late fills reconcile.
\*   C3: Closing an older websocket key (k1) must not clear confirmation held by a newer key (k2) (#1754).
\*   C1: A latched drawdown halt survives service restart until an explicit operator reset.

CONSTANTS Guard

VARIABLES snapshotLoaded, orderStatus, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass

vars == <<snapshotLoaded, orderStatus, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

OrderStatuses == {"working", "inferred_closed", "exchange_filled", "exchange_canceled"}
SocketKeys == {"none", "k1", "k2"}

Init ==
  /\ snapshotLoaded = FALSE
  /\ orderStatus = "working"
  /\ confirmedKey = "none"
  /\ haltLatched = FALSE
  /\ badPrematureCancel = FALSE
  /\ badMissedLateFill = FALSE
  /\ badKeyClobber = FALSE
  /\ badHaltBypass = FALSE

LoadSnapshot ==
  /\ snapshotLoaded = FALSE
  /\ snapshotLoaded' = TRUE
  /\ UNCHANGED <<orderStatus, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

InferOrderMissing ==
  /\ orderStatus = "working"
  /\ IF Guard
       THEN /\ snapshotLoaded = TRUE
            /\ orderStatus' = "inferred_closed"
            /\ UNCHANGED <<snapshotLoaded, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>
       ELSE /\ orderStatus' = "inferred_closed"
            /\ badPrematureCancel' = (badPrematureCancel \/ ~snapshotLoaded)
            /\ UNCHANGED <<snapshotLoaded, confirmedKey, haltLatched, badMissedLateFill, badKeyClobber, badHaltBypass>>

ArriveLateFill ==
  /\ orderStatus \in {"working", "inferred_closed"}
  /\ IF Guard
       THEN /\ orderStatus' = "exchange_filled"
            /\ UNCHANGED <<snapshotLoaded, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>
       ELSE /\ IF orderStatus = "inferred_closed"
                 THEN /\ badMissedLateFill' = TRUE
                      /\ UNCHANGED <<snapshotLoaded, orderStatus, confirmedKey, haltLatched, badPrematureCancel, badKeyClobber, badHaltBypass>>
                 ELSE /\ orderStatus' = "exchange_filled"
                      /\ UNCHANGED <<snapshotLoaded, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

ExchangeCancel ==
  /\ orderStatus \in {"working", "inferred_closed"}
  /\ orderStatus' = "exchange_canceled"
  /\ UNCHANGED <<snapshotLoaded, confirmedKey, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

ConfirmSocketK1 ==
  /\ confirmedKey /= "k1"
  /\ confirmedKey' = "k1"
  /\ UNCHANGED <<snapshotLoaded, orderStatus, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

ConfirmSocketK2 ==
  /\ confirmedKey /= "k2"
  /\ confirmedKey' = "k2"
  /\ UNCHANGED <<snapshotLoaded, orderStatus, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

CloseOldSocketK1 ==
  /\ confirmedKey \in {"k1", "k2"}
  /\ IF confirmedKey = "k1"
       THEN /\ confirmedKey' = "none"
            /\ UNCHANGED <<snapshotLoaded, orderStatus, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>
       ELSE IF Guard
              THEN UNCHANGED vars
              ELSE /\ confirmedKey' = "none"
                   /\ badKeyClobber' = TRUE
                   /\ UNCHANGED <<snapshotLoaded, orderStatus, haltLatched, badPrematureCancel, badMissedLateFill, badHaltBypass>>

TriggerDrawdownHalt ==
  /\ haltLatched = FALSE
  /\ haltLatched' = TRUE
  /\ UNCHANGED <<snapshotLoaded, orderStatus, confirmedKey, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

ServiceRestart ==
  /\ snapshotLoaded' = FALSE
  /\ confirmedKey' = "none"
  /\ IF Guard
       THEN UNCHANGED <<orderStatus, haltLatched, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>
       ELSE /\ haltLatched' = FALSE
            /\ badHaltBypass' = (badHaltBypass \/ haltLatched)
            /\ UNCHANGED <<orderStatus, badPrematureCancel, badMissedLateFill, badKeyClobber>>

OperatorResetHalt ==
  /\ haltLatched = TRUE
  /\ haltLatched' = FALSE
  /\ UNCHANGED <<snapshotLoaded, orderStatus, confirmedKey, badPrematureCancel, badMissedLateFill, badKeyClobber, badHaltBypass>>

Next ==
  \/ LoadSnapshot
  \/ InferOrderMissing
  \/ ArriveLateFill
  \/ ExchangeCancel
  \/ ConfirmSocketK1
  \/ ConfirmSocketK2
  \/ CloseOldSocketK1
  \/ TriggerDrawdownHalt
  \/ ServiceRestart
  \/ OperatorResetHalt

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ snapshotLoaded \in BOOLEAN
  /\ orderStatus \in OrderStatuses
  /\ confirmedKey \in SocketKeys
  /\ haltLatched \in BOOLEAN
  /\ badPrematureCancel \in BOOLEAN
  /\ badMissedLateFill \in BOOLEAN
  /\ badKeyClobber \in BOOLEAN
  /\ badHaltBypass \in BOOLEAN

NoPrematureCancelBeforeSnapshot == ~badPrematureCancel
LateFillReconcilesFromInferredClose == ~badMissedLateFill
OldSocketClosePreservesNewSocketKey == ~badKeyClobber
DrawdownHaltSurvivesRestart == ~badHaltBypass
====
