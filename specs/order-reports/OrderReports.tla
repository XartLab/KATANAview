---- MODULE OrderReports ----
EXTENDS Naturals

CONSTANTS MaxFill, Guard

VARIABLES xs, xf, inflight, ls, lf, peakF, peakRank

vars == <<xs, xf, inflight, ls, lf, peakF, peakRank>>

States == {"working", "partial", "filled", "canceled"}
Rank(s) == IF s = "working" THEN 0 ELSE IF s = "partial" THEN 1 ELSE 2
Terminal(s) == Rank(s) = 2

Init ==
  /\ xs = "working" /\ xf = 0
  /\ inflight = {}
  /\ ls = "working" /\ lf = 0
  /\ peakF = 0 /\ peakRank = 0

Report(s, f) == [s |-> s, f |-> f]

Exchange ==
  \/ /\ xs = "working" /\ xf < MaxFill
     /\ xs' = "partial" /\ xf' = xf + 1
  \/ /\ xs = "partial" /\ xf < MaxFill
     /\ xs' = "partial" /\ xf' = xf + 1
  \/ /\ xs = "partial" /\ xf = MaxFill
     /\ xs' = "filled" /\ xf' = xf
  \/ /\ xs \in {"working", "partial"}
     /\ xs' = "canceled" /\ xf' = xf
  /\ inflight' = inflight \cup {Report(xs', xf')}
  /\ UNCHANGED <<ls, lf, peakF, peakRank>>

Snapshot ==
  /\ inflight' = inflight \cup {Report(xs, xf)}
  /\ UNCHANGED <<xs, xf, ls, lf, peakF, peakRank>>

Deliver(r) ==
  /\ r \in inflight
  /\ inflight' = inflight \ {r}
  /\ UNCHANGED <<xs, xf>>
  /\ IF Terminal(ls) \/ (Guard /\ (Rank(r.s) < Rank(ls) \/ r.f < lf))
       THEN UNCHANGED <<ls, lf, peakF, peakRank>>
       ELSE /\ ls' = r.s /\ lf' = r.f
            /\ peakF' = IF r.f > peakF THEN r.f ELSE peakF
            /\ peakRank' = IF Rank(r.s) > peakRank THEN Rank(r.s) ELSE peakRank

Next == Exchange \/ Snapshot \/ \E r \in inflight : Deliver(r)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ xs \in States /\ ls \in States
  /\ xf \in 0..MaxFill /\ lf \in 0..MaxFill

FilledNeverRegresses == lf >= peakF
StateNeverRegresses == Rank(ls) >= peakRank
====
