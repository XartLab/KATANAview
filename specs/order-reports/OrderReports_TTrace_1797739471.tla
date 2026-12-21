---- MODULE OrderReports_TTrace_1797739471 ----
EXTENDS Sequences, TLCExt, Toolbox, OrderReports, Naturals, TLC

_expression ==
    LET OrderReports_TEExpression == INSTANCE OrderReports_TEExpression
    IN OrderReports_TEExpression!expression
----

_trace ==
    LET OrderReports_TETrace == INSTANCE OrderReports_TETrace
    IN OrderReports_TETrace!trace
----

_inv ==
    ~(
        TLCGet("level") = Len(_TETrace)
        /\
        peakRank = (1)
        /\
        ls = ("partial")
        /\
        lf = (1)
        /\
        xs = ("partial")
        /\
        xf = (2)
        /\
        peakF = (2)
        /\
        inflight = ({})
    )
----

_init ==
    /\ xf = _TETrace[1].xf
    /\ peakRank = _TETrace[1].peakRank
    /\ lf = _TETrace[1].lf
    /\ xs = _TETrace[1].xs
    /\ inflight = _TETrace[1].inflight
    /\ ls = _TETrace[1].ls
    /\ peakF = _TETrace[1].peakF
----

_next ==
    /\ \E i,j \in DOMAIN _TETrace:
        /\ \/ /\ j = i + 1
              /\ i = TLCGet("level")
        /\ xf  = _TETrace[i].xf
        /\ xf' = _TETrace[j].xf
        /\ peakRank  = _TETrace[i].peakRank
        /\ peakRank' = _TETrace[j].peakRank
        /\ lf  = _TETrace[i].lf
        /\ lf' = _TETrace[j].lf
        /\ xs  = _TETrace[i].xs
        /\ xs' = _TETrace[j].xs
        /\ inflight  = _TETrace[i].inflight
        /\ inflight' = _TETrace[j].inflight
        /\ ls  = _TETrace[i].ls
        /\ ls' = _TETrace[j].ls
        /\ peakF  = _TETrace[i].peakF
        /\ peakF' = _TETrace[j].peakF

\* Uncomment the ASSUME below to write the states of the error trace
\* to the given file in Json format. Note that you can pass any tuple
\* to `JsonSerialize`. For example, a sub-sequence of _TETrace.
    \* ASSUME
    \*     LET J == INSTANCE Json
    \*         IN J!JsonSerialize("OrderReports_TTrace_1797739471.json", _TETrace)

=============================================================================

 Note that you can extract this module `OrderReports_TEExpression`
  to a dedicated file to reuse `expression` (the module in the 
  dedicated `OrderReports_TEExpression.tla` file takes precedence 
  over the module `OrderReports_TEExpression` below).

---- MODULE OrderReports_TEExpression ----
EXTENDS Sequences, TLCExt, Toolbox, OrderReports, Naturals, TLC

expression == 
    [
        \* To hide variables of the `OrderReports` spec from the error trace,
        \* remove the variables below.  The trace will be written in the order
        \* of the fields of this record.
        xf |-> xf
        ,peakRank |-> peakRank
        ,lf |-> lf
        ,xs |-> xs
        ,inflight |-> inflight
        ,ls |-> ls
        ,peakF |-> peakF
        
        \* Put additional constant-, state-, and action-level expressions here:
        \* ,_stateNumber |-> _TEPosition
        \* ,_xfUnchanged |-> xf = xf'
        
        \* Format the `xf` variable as Json value.
        \* ,_xfJson |->
        \*     LET J == INSTANCE Json
        \*     IN J!ToJson(xf)
        
        \* Lastly, you may build expressions over arbitrary sets of states by
        \* leveraging the _TETrace operator.  For example, this is how to
        \* count the number of times a spec variable changed up to the current
        \* state in the trace.
        \* ,_xfModCount |->
        \*     LET F[s \in DOMAIN _TETrace] ==
        \*         IF s = 1 THEN 0
        \*         ELSE IF _TETrace[s].xf # _TETrace[s-1].xf
        \*             THEN 1 + F[s-1] ELSE F[s-1]
        \*     IN F[_TEPosition - 1]
    ]

=============================================================================



Parsing and semantic processing can take forever if the trace below is long.
 In this case, it is advised to uncomment the module below to deserialize the
 trace from a generated binary file.

\*
\*---- MODULE OrderReports_TETrace ----
\*EXTENDS IOUtils, OrderReports, TLC
\*
\*trace == IODeserialize("OrderReports_TTrace_1797739471.bin", TRUE)
\*
\*=============================================================================
\*

---- MODULE OrderReports_TETrace ----
EXTENDS OrderReports, TLC

trace == 
    <<
    ([peakRank |-> 0,ls |-> "working",lf |-> 0,xs |-> "working",xf |-> 0,peakF |-> 0,inflight |-> {}]),
    ([peakRank |-> 0,ls |-> "working",lf |-> 0,xs |-> "partial",xf |-> 1,peakF |-> 0,inflight |-> {[s |-> "partial", f |-> 1]}]),
    ([peakRank |-> 0,ls |-> "working",lf |-> 0,xs |-> "partial",xf |-> 2,peakF |-> 0,inflight |-> {[s |-> "partial", f |-> 1], [s |-> "partial", f |-> 2]}]),
    ([peakRank |-> 1,ls |-> "partial",lf |-> 2,xs |-> "partial",xf |-> 2,peakF |-> 2,inflight |-> {[s |-> "partial", f |-> 1]}]),
    ([peakRank |-> 1,ls |-> "partial",lf |-> 1,xs |-> "partial",xf |-> 2,peakF |-> 2,inflight |-> {}])
    >>
----


=============================================================================

---- CONFIG OrderReports_TTrace_1797739471 ----
CONSTANTS
    MaxFill = 2
    Guard = FALSE

INVARIANT
    _inv

CHECK_DEADLOCK
    \* CHECK_DEADLOCK off because of PROPERTY or INVARIANT above.
    FALSE

INIT
    _init

NEXT
    _next

CONSTANT
    _TETrace <- _trace

ALIAS
    _expression
=============================================================================
\* Generated on Sun Dec 20 12:04:31 GMT+8 2026