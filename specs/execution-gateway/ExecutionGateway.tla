---- MODULE ExecutionGateway ----
EXTENDS Naturals

CONSTANTS Guard

VARIABLES lockState, marginMode, pos, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent

vars == <<lockState, marginMode, pos, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>

LockStates == {"unlocked", "locked", "unreadable"}
MarginModes == {"isolated", "cross"}
PropStates == {"none", "pending", "approved", "executed"}

Init ==
  /\ lockState = "unlocked"
  /\ marginMode = "isolated"
  /\ pos = 0
  /\ openOrders = 0
  /\ propState = "none"
  /\ propDigest = 0
  /\ liveDigest = 0
  /\ badLock = FALSE
  /\ badMargin = FALSE
  /\ badAgent = FALSE

SetLock(s) ==
  /\ s \in LockStates
  /\ lockState' = s
  /\ UNCHANGED <<marginMode, pos, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>

SubmitIncrease ==
  /\ pos < 2
  /\ IF Guard
       THEN /\ lockState = "unlocked"
            /\ pos' = pos + 1
            /\ UNCHANGED <<lockState, marginMode, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>
       ELSE /\ pos' = pos + 1
            /\ badLock' = (badLock \/ lockState /= "unlocked")
            /\ UNCHANGED <<lockState, marginMode, openOrders, propState, propDigest, liveDigest, badMargin, badAgent>>

SubmitReduce ==
  /\ pos > 0
  /\ pos' = pos - 1
  /\ UNCHANGED <<lockState, marginMode, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>

ToggleOpenOrder ==
  /\ openOrders' = IF openOrders = 0 THEN 1 ELSE 0
  /\ UNCHANGED <<lockState, marginMode, pos, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>

SwitchMarginMode ==
  /\ IF Guard
       THEN /\ pos = 0 /\ openOrders = 0
            /\ marginMode' = IF marginMode = "isolated" THEN "cross" ELSE "isolated"
            /\ UNCHANGED <<lockState, pos, openOrders, propState, propDigest, liveDigest, badLock, badMargin, badAgent>>
       ELSE /\ marginMode' = IF marginMode = "isolated" THEN "cross" ELSE "isolated"
            /\ badMargin' = (badMargin \/ pos > 0 \/ openOrders > 0)
            /\ UNCHANGED <<lockState, pos, openOrders, propState, propDigest, liveDigest, badLock, badAgent>>

AgentPropose ==
  /\ propState = "none"
  /\ propState' = "pending"
  /\ propDigest' = liveDigest
  /\ UNCHANGED <<lockState, marginMode, pos, openOrders, liveDigest, badLock, badMargin, badAgent>>

AgentMutateDraft ==
  /\ propState \in {"pending", "approved"}
  /\ liveDigest < 1
  /\ liveDigest' = liveDigest + 1
  /\ UNCHANGED <<lockState, marginMode, pos, openOrders, propState, propDigest, badLock, badMargin, badAgent>>

HumanApprove ==
  /\ propState = "pending"
  /\ propState' = "approved"
  /\ propDigest' = liveDigest
  /\ UNCHANGED <<lockState, marginMode, pos, openOrders, liveDigest, badLock, badMargin, badAgent>>

ExecuteAgentOrder ==
  /\ propState \in {"pending", "approved"}
  /\ IF Guard
       THEN /\ propState = "approved"
            /\ propDigest = liveDigest
            /\ lockState = "unlocked"
            /\ propState' = "executed"
            /\ UNCHANGED <<lockState, marginMode, pos, openOrders, propDigest, liveDigest, badLock, badMargin, badAgent>>
       ELSE /\ propState' = "executed"
            /\ badAgent' = (badAgent \/ propState /= "approved" \/ propDigest /= liveDigest)
            /\ badLock' = (badLock \/ lockState /= "unlocked")
            /\ UNCHANGED <<lockState, marginMode, pos, openOrders, propDigest, liveDigest, badMargin>>

Next ==
  \/ \E s \in LockStates : SetLock(s)
  \/ SubmitIncrease
  \/ SubmitReduce
  \/ ToggleOpenOrder
  \/ SwitchMarginMode
  \/ AgentPropose
  \/ AgentMutateDraft
  \/ HumanApprove
  \/ ExecuteAgentOrder

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ lockState \in LockStates
  /\ marginMode \in MarginModes
  /\ pos \in 0..2
  /\ openOrders \in 0..1
  /\ propState \in PropStates
  /\ propDigest \in 0..1
  /\ liveDigest \in 0..1
  /\ badLock \in BOOLEAN
  /\ badMargin \in BOOLEAN
  /\ badAgent \in BOOLEAN

LockedOrUnreadableNeverIncreasesExposure == ~badLock
NoMarginModeSwitchWhileOpen == ~badMargin
AgentRequiresUnmutatedApproval == ~badAgent
====
