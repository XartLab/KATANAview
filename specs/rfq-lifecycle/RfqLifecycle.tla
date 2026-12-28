---- MODULE RfqLifecycle ----
EXTENDS Naturals

CONSTANTS MaxTime, Guard

VARIABLES now, permVer, locked, qStatus, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm

vars == <<now, permVer, locked, qStatus, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm>>

QuoteStates == {"received", "expired", "withdrawn"}

Init ==
  /\ now = 0
  /\ permVer = 0
  /\ locked = FALSE
  /\ qStatus = "received"
  /\ qExp = 1
  /\ pendVer = 0
  /\ hasPend = FALSE
  /\ fills = 0
  /\ badExp = FALSE
  /\ badLock = FALSE
  /\ badPerm = FALSE

Tick ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ qStatus' = IF qStatus = "received" /\ now + 1 > qExp THEN "expired" ELSE qStatus
  /\ UNCHANGED <<permVer, locked, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm>>

WithdrawQuote ==
  /\ qStatus = "received"
  /\ qStatus' = "withdrawn"
  /\ UNCHANGED <<now, permVer, locked, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm>>

BumpPerm ==
  /\ permVer < 1
  /\ permVer' = permVer + 1
  /\ UNCHANGED <<now, locked, qStatus, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm>>

ToggleLock ==
  /\ locked' = ~locked
  /\ UNCHANGED <<now, permVer, qStatus, qExp, pendVer, hasPend, fills, badExp, badLock, badPerm>>

PrepareAuth ==
  /\ ~hasPend
  /\ qStatus = "received"
  /\ now <= qExp
  /\ hasPend' = TRUE
  /\ pendVer' = permVer
  /\ UNCHANGED <<now, permVer, locked, qStatus, qExp, fills, badExp, badLock, badPerm>>

ConfirmAccept ==
  /\ hasPend
  /\ IF Guard
       THEN /\ ~locked
            /\ qStatus = "received"
            /\ now <= qExp
            /\ pendVer = permVer
            /\ fills = 0
            /\ fills' = fills + 1
            /\ hasPend' = FALSE
            /\ UNCHANGED <<now, permVer, locked, qStatus, qExp, pendVer, badExp, badLock, badPerm>>
       ELSE /\ fills < 2
            /\ fills' = fills + 1
            /\ badExp' = (badExp \/ qStatus /= "received" \/ now > qExp)
            /\ badLock' = (badLock \/ locked)
            /\ badPerm' = (badPerm \/ pendVer /= permVer)
            /\ UNCHANGED <<now, permVer, locked, qStatus, qExp, pendVer, hasPend>>

Next == Tick \/ WithdrawQuote \/ BumpPerm \/ ToggleLock \/ PrepareAuth \/ ConfirmAccept

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ now \in 0..MaxTime
  /\ permVer \in 0..1
  /\ locked \in BOOLEAN
  /\ qStatus \in QuoteStates
  /\ qExp = 1
  /\ pendVer \in 0..1
  /\ hasPend \in BOOLEAN
  /\ fills \in 0..2
  /\ badExp \in BOOLEAN
  /\ badLock \in BOOLEAN
  /\ badPerm \in BOOLEAN

SingleFillPerRfq == fills <= 1
NoFillAfterExpiry == ~badExp
NoFillWhileLocked == ~badLock
NoFillOnPermDrift == ~badPerm
====
