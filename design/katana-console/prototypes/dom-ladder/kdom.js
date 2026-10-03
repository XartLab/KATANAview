/* ===================================================================
   DOMLadder 实装 · ATAS Smart DOM / DOM Trader 1:1 能力，操作用我们的方式 · KATANA Console
   答案来源：docs/ux/atas-capture/dom-ladder.md（列 / 工具条 / 交互 / 状态 / 验收）+ atas.md §2.4 + tools.md §2
   边界：L2 快照 + 有序增量 + 序列状态在引擎（Worker 代替 Katana）里 reduce；派生列（深度变化 / 当前成交 / 排队估算 /
         成交统计 / 轮廓）也在引擎算；纸面撮合在引擎；前端只按价位行 patch 变化的格。
   =================================================================== */
(function(){
const $=s=>document.querySelector(s);
const cs=getComputedStyle(document.body);const tok=(n,f)=>{let v=(cs.getPropertyValue(n)||'').trim();let g=0;while(/^\{[\w-]+\}$/.test(v)&&g++<4)v=(cs.getPropertyValue('--'+v.slice(1,-1))||'').trim();return v||f};
const C={bid:tok('--bid','#3c86d8'),ask:tok('--ask','#e85a12'),or:tok('--signal-orange','#ff6a1f'),am:tok('--signal-amber','#ffc03a'),gr:tok('--signal-green','#5bd36b'),rd:tok('--signal-red','#ff5a5a'),bl:tok('--signal-blue','#4fa3ff')};
let AC=null;function sfx(k){try{if(!AC)AC=new (window.AudioContext||window.webkitAudioContext)();const t=AC.currentTime,o=AC.createOscillator(),g=AC.createGain();o.connect(g);g.connect(AC.destination);const P={key:[1800,.03,'square',.04],tick:[2600,.012,'square',.02],latch:[160,.14,'sawtooth',.07],ok:[880,.08,'triangle',.06],no:[140,.18,'square',.06],lift:[90,.12,'sine',.07],fill:[1046,.1,'triangle',.07]}[k];o.type=P[2];o.frequency.setValueAtTime(P[0],t);if(k==='ok'||k==='fill')o.frequency.setValueAtTime(k==='ok'?1320:1568,t+.05);if(k==='latch')o.frequency.setValueAtTime(110,t+.07);g.gain.setValueAtTime(P[3],t);g.gain.exponentialRampToValueAtTime(.0001,t+P[1]);o.start(t);o.stop(t+P[1]+.02)}catch(e){}}
const springs=[];function spring(obj,key,to,preset,cb){const P={snappy:{k:520,c:38,m:.8},gentle:{k:170,c:26,m:1},settle:{k:300,c:34,m:1}}[preset];let s=springs.find(x=>x.obj===obj&&x.key===key);if(!s){s={obj,key,v:0};springs.push(s)}Object.assign(s,{to,...P,cb})}
function stepSprings(dt){for(let i=springs.length-1;i>=0;i--){const s=springs[i],x=s.obj[s.key];const a=(-s.k*(x-s.to)-s.c*s.v)/s.m;s.v+=a*dt;s.obj[s.key]=x+s.v*dt;if(Math.abs(s.v)<.01&&Math.abs(s.obj[s.key]-s.to)<.01){s.obj[s.key]=s.to;springs.splice(i,1)}if(s.cb)s.cb()}}
const fmt=n=>n==null?'':Math.abs(n)>=100000?(n/1000).toFixed(0)+'k':Math.abs(n)>=10000?(n/1000).toFixed(1)+'k':String(Math.round(n));
/* =================================================================
   1. 引擎（Worker 代替 Katana）：L2 生成 → 传输（可丢包）→ reducer（序列状态）→ 派生列 → 纸面撮合 → 帧
   ================================================================= */
const WORKER_SRC=String.raw`
const SYMS={'300750':{name:'宁德时代',tick:.01,dec:2,mid:246.5,lot:100,base:2600,venue:'SZSE',cls:'equity',ccy:'CNY'},'IF2512':{name:'沪深300 股指期货',tick:.2,dec:1,mid:3852.0,lot:1,base:9,venue:'CFFEX',cls:'future',ccy:'CNY',mult:300},'BTCUSDT':{name:'BTC 永续',tick:.1,dec:1,mid:62150,lot:1,base:14,venue:'BINANCE',cls:'crypto_perp',ccy:'USDT'}};
let seed=20261003;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
let SYM='300750',S=SYMS[SYM],DEPTH=50,AGG=1;
/* ---- 真实簿（数据源） ---- */
let book=new Map();/* k → {bid,ask,nb,na} */let bestBid=0,bestAsk=0,seq=1000,tseq=0;
function K(p){return Math.round(p/S.tick)}
function sizeAt(d){/* 离最优价越远越厚，带噪声 */return Math.max(1,Math.round(S.base*(0.35+Math.min(d,12)*.12+rnd()*.9)))}
function genBook(){book=new Map();const mid=K(S.mid);bestBid=mid-1;bestAsk=mid+1;for(let i=0;i<DEPTH;i++){book.set(bestBid-i,{bid:sizeAt(i),ask:0,nb:2+Math.floor(rnd()*20),na:0});book.set(bestAsk+i,{bid:0,ask:sizeAt(i),nb:0,na:2+Math.floor(rnd()*20)})}}
function lvl(k){let l=book.get(k);if(!l){l={bid:0,ask:0,nb:0,na:0};book.set(k,l)}return l}
function snapshotMsg(){const bids=[],asks=[];[...book.keys()].sort((a,b)=>b-a).forEach(k=>{const l=book.get(k);if(l.bid>0)bids.push([k,l.bid,l.nb]);if(l.ask>0)asks.push([k,l.ask,l.na])});return {type:'snapshot',seq,bids,asks,depth:DEPTH}}
/* ---- 逐帧生成：挂单变化 + 成交 ---- */
const trades=[];let lastTrade=null,drift=0;
function stepSource(){const ch=[];drift=drift*.9+(rnd()-.5)*.6;
 /* 若干档挂单量变化（新增 / 撤） */for(let i=0;i<6;i++){const side=rnd()<.5?'bid':'ask';const d=Math.floor(Math.pow(rnd(),1.6)*Math.min(14,DEPTH));const k=side==='bid'?bestBid-d:bestAsk+d;const l=lvl(k);const cur=side==='bid'?l.bid:l.ask;let nxt=Math.max(0,Math.round(cur+(rnd()-.47+drift*(side==='bid'?.05:-.05))*S.base*.5));if(d===0&&nxt<S.base*.15&&rnd()<.5)nxt=Math.round(S.base*.2);if(side==='bid'){l.bid=nxt;l.nb=nxt?Math.max(1,l.nb+Math.round((rnd()-.5)*3)):0}else{l.ask=nxt;l.na=nxt?Math.max(1,l.na+Math.round((rnd()-.5)*3)):0}ch.push([k,l.bid,l.ask,l.nb,l.na])}
 /* 成交：主动买吃 ask / 主动卖打 bid */const n=rnd()<.7?1+Math.floor(rnd()*3):0;for(let i=0;i<n;i++){const buy=rnd()<.5+drift*.3;const k=buy?bestAsk:bestBid;const l=lvl(k);let q=Math.max(1,Math.round(S.base*(.05+rnd()*.35)));if(rnd()<.05)q*=4;const avail=buy?l.ask:l.bid;q=Math.min(q,Math.max(1,avail));if(buy){l.ask=Math.max(0,l.ask-q);if(!l.ask)l.na=0}else{l.bid=Math.max(0,l.bid-q);if(!l.bid)l.nb=0}
  const tr={t:Date.now(),k,p:k*S.tick,q,side:buy?'buy':'sell',id:++tseq};trades.push(tr);lastTrade=tr;ch.push([k,l.bid,l.ask,l.nb,l.na]);if(trades.length>4000)trades.shift()}
 /* 最优价重定：某侧最优档被吃空 → 推进；补新档 */while(lvl(bestAsk).ask===0){bestAsk++;if(!book.has(bestAsk)||lvl(bestAsk).ask===0){const l=lvl(bestAsk);l.ask=sizeAt(0);l.na=3;ch.push([bestAsk,l.bid,l.ask,l.nb,l.na])}}
 while(lvl(bestBid).bid===0){bestBid--;if(!book.has(bestBid)||lvl(bestBid).bid===0){const l=lvl(bestBid);l.bid=sizeAt(0);l.nb=3;ch.push([bestBid,l.bid,l.ask,l.nb,l.na])}}
 if(bestAsk<=bestBid){bestAsk=bestBid+1}
 /* 价差内补单：价差 > 1 tick 时大概率有人往里挂 */while(bestAsk-bestBid>1&&rnd()<.75){if(rnd()<.5){bestBid++;const l=lvl(bestBid);l.bid=sizeAt(0);l.nb=2;ch.push([bestBid,l.bid,l.ask,l.nb,l.na])}else{bestAsk--;const l=lvl(bestAsk);l.ask=sizeAt(0);l.na=2;ch.push([bestAsk,l.bid,l.ask,l.nb,l.na])}}
 /* 均值回归：远离初始 mid 时另一侧补厚 */const far=(bestBid+bestAsk)/2-K(S.mid);if(Math.abs(far)>25){const side=far>0?'ask':'bid';const k=side==='ask'?bestAsk:bestBid;const l=lvl(k);if(side==='ask'){l.ask+=S.base*2}else{l.bid+=S.base*2}ch.push([k,l.bid,l.ask,l.nb,l.na])}
 /* 深度维护：两侧保持 DEPTH 档 */for(let i=0;i<DEPTH;i++){const kb=bestBid-i,ka=bestAsk+i;if(lvl(kb).bid===0&&rnd()<.3){const l=lvl(kb);l.bid=sizeAt(i);l.nb=2;ch.push([kb,l.bid,l.ask,l.nb,l.na])}if(lvl(ka).ask===0&&rnd()<.3){const l=lvl(ka);l.ask=sizeAt(i);l.na=2;ch.push([ka,l.bid,l.ask,l.nb,l.na])}}
 /* 远端清理 */for(const k of [...book.keys()]){if(k<bestBid-DEPTH-5||k>bestAsk+DEPTH+5)book.delete(k)}
 seq++;return {type:'delta',prevSeq:seq-1,lastSeq:seq,changes:ch}}
/* ---- 传输层（可注入丢包 / 冻结 / 断开） ---- */
let dropNext=0,frozen=false,offline=false,l2=true;
/* ---- Reducer（本机订单簿 + 序列状态） ---- */
let R=new Map(),rseq=0,status='ok',changed=new Set(),resyncTimer=null;
function applySnapshot(m){R=new Map();m.bids.forEach(([k,q,n])=>{R.set(k,{bid:q,ask:0,nb:n,na:0})});m.asks.forEach(([k,q,n])=>{const l=R.get(k)||{bid:0,ask:0,nb:0,na:0};l.ask=q;l.na=n;R.set(k,l)});rseq=m.seq;status='ok';DC.clear();for(const k of R.keys())changed.add(k)}
function applyDelta(m){if(status==='resyncing')return;if(m.prevSeq!==rseq){if(status!=='gap'){status='gap';gapAt=Date.now();DC.clear()}return}m.changes.forEach(([k,b,a,nb,na])=>{const l=R.get(k)||{bid:0,ask:0,nb:0,na:0};const db=b-l.bid,da=a-l.ask;if(db)dc(k,'bid',db);if(da)dc(k,'ask',da);l.bid=b;l.ask=a;l.nb=nb;l.na=na;if(!b&&!a)R.delete(k);else R.set(k,l);changed.add(k)});rseq=m.lastSeq}
let gapAt=0;function reducerTick(){if(status==='gap'&&Date.now()-gapAt>1200){status='resyncing';setTimeout(()=>{applySnapshot(snapshotMsg())},600)}}
/* ---- 派生：深度变化窗口（2s）、当前成交（2.5s 自清）、每档成交统计、轮廓 ---- */
const DC=new Map();/* k → [{t,side,d}] */function dc(k,side,d){if(status!=='ok')return;let a=DC.get(k);if(!a){a=[];DC.set(k,a)}a.push({t:Date.now(),side,d})}
const WIN=2000,CUR=2500;const TR=new Map();/* k → {buy,sell,vol,buyCur,sellCur,lastT} */
function applyTrade(tr){let s=TR.get(tr.k);if(!s){s={buy:0,sell:0,vol:0,buyCur:0,sellCur:0,lastT:0};TR.set(tr.k,s)}if(tr.side==='buy'){s.buy+=tr.q;s.buyCur+=tr.q}else{s.sell+=tr.q;s.sellCur+=tr.q}s.vol+=tr.q;s.lastT=tr.t;changed.add(tr.k)}
function derive(k){const now=Date.now();let chg=null;if(status==='ok'){const a=DC.get(k);if(a){while(a.length&&now-a[0].t>WIN)a.shift();if(!a.length)DC.delete(k);else chg=a.reduce((x,y)=>x+y.d,0)}}
 const s=TR.get(k);if(s){/* ATAS：bid/ask 恢复后清除旧的当前成交，除非 2.5s 内 */const l=R.get(k);const restored=l&&(l.bid>0||l.ask>0);if(restored&&now-s.lastT>CUR){s.buyCur=0;s.sellCur=0}}
 return {chg,tr:s||null}}
/* ---- 纸面账户（PAPER）：排队估算、touch 撮合、仓位、盈亏 ---- */
const A={pos:0,avg:0,realized:0,orders:[],fills:[],oid:0,fid:0};
function placeOrder(side,k,qty){const l=R.get(k);const ahead=side==='buy'?(l?l.bid:0):(l?l.ask:0);const o={id:'O'+(++A.oid),side,k,p:k*S.tick,qty,filled:0,ahead,state:'accepted',t:Date.now()};A.orders.push(o);return o}
function cancelOrder(id){const i=A.orders.findIndex(o=>o.id===id);if(i<0)return false;A.orders[i].state='cancelled';A.orders.splice(i,1);return true}
function fill(o,q,p){q=Math.min(q,o.qty-o.filled);if(q<=0)return;o.filled+=q;const sgn=o.side==='buy'?1:-1;const f={id:'F'+(++A.fid),oid:o.id,side:o.side,p,q,t:Date.now()};A.fills.push(f);
 /* 仓位与已实现 */if(A.pos===0||Math.sign(A.pos)===sgn){A.avg=(A.avg*Math.abs(A.pos)+p*q)/(Math.abs(A.pos)+q);A.pos+=sgn*q}else{const closeQ=Math.min(Math.abs(A.pos),q);A.realized+=(p-A.avg)*closeQ*(A.pos>0?1:-1)*(S.mult||1);A.pos+=sgn*q;if(A.pos===0)A.avg=0;else if(Math.sign(A.pos)===sgn&&q>closeQ)A.avg=p}
 if(o.filled>=o.qty){o.state='filled';A.orders.splice(A.orders.indexOf(o),1)}else o.state='partial';postMessage({type:'fill',fill:f,order:{id:o.id,state:o.state,filled:o.filled,qty:o.qty}})}
function matchTrade(tr){A.orders.slice().forEach(o=>{if(o.k!==tr.k)return;const hits=(o.side==='buy'&&tr.side==='sell')||(o.side==='sell'&&tr.side==='buy');if(!hits)return;if(o.ahead>0){const used=Math.min(o.ahead,tr.q);o.ahead-=used;const rest=tr.q-used;if(rest>0)fill(o,rest,tr.p)}else fill(o,tr.q,tr.p)})}
function market(side,qty){const k=side==='buy'?bestAsk:bestBid;const o={id:'M'+(++A.oid),side,k,p:k*S.tick,qty,filled:0,ahead:0,state:'accepted',t:Date.now()};A.orders.push(o);fill(o,qty,o.p)}
function pnl(){const mid=(bestBid+bestAsk)/2*S.tick;const unreal=A.pos?(mid-A.avg)*A.pos*(S.mult||1):0;const ticks=A.pos?Math.round((mid-A.avg)/S.tick)*(A.pos>0?1:-1):0;const pct=A.pos&&A.avg?((mid-A.avg)/A.avg*100)*(A.pos>0?1:-1):0;return {unreal,realized:A.realized,ticks,pct}}
/* ---- 回放：录最近 60s 的帧 ---- */
const REC=[];let replay=null,mode='live';
/* ---- 帧 ---- */
function frame(){if(offline)return;let msg;
 if(replay){const f=REC[replay.i];if(!f){replay=null;mode='live';postMessage({type:'replayEnd'});applySnapshot(snapshotMsg());return}replay.i+=replay.speed;postMessage({...f,mode:'replay',replayAt:f.t});return}
 if(!frozen){const d=stepSource();if(dropNext>0){dropNext--}else applyDelta(d);trades.slice(-8).forEach(tr=>{if(tr.id>lastSeen){applyTrade(tr);matchTrade(tr);lastSeen=tr.id}})}
 reducerTick();
 const keys=[...R.keys()].sort((a,b)=>b-a);const out=[];const vmax=Math.max(1,...[...TR.values()].map(s=>s.vol));
 keys.forEach(k=>{const l=R.get(k);const d=derive(k);const tr=d.tr;out.push([k,l.bid,l.ask,l.nb,l.na,d.chg,tr?tr.buy:0,tr?tr.sell:0,tr?tr.vol:0,tr?tr.buyCur:0,tr?tr.sellCur:0])});
 const p=pnl();msg={type:'frame',t:Date.now(),seq:rseq,status,mode,l2,sym:SYM,cfg:{tick:S.tick,dec:S.dec,lot:S.lot,name:S.name,venue:S.venue,cls:S.cls,ccy:S.ccy,depth:DEPTH},bbo:{bid:bestBid,ask:bestAsk},last:lastTrade?{k:lastTrade.k,q:lastTrade.q,side:lastTrade.side,t:lastTrade.t,id:lastTrade.id}:null,levels:l2?out:[],changed:[...changed],vmax,
  account:{pos:A.pos,avg:A.avg,pnl:p,orders:A.orders.map(o=>({id:o.id,side:o.side,k:o.k,qty:o.qty,filled:o.filled,ahead:o.ahead,state:o.state})),fills:A.fills.length},rate:trades.filter(t=>Date.now()-t.t<1000).length};
 changed.clear();if(!frozen){REC.push(msg);if(REC.length>500)REC.shift()}postMessage(msg)}
let lastSeen=0;genBook();applySnapshot(snapshotMsg());let timer=setInterval(frame,120);
onmessage=e=>{const d=e.data;
 if(d.type==='order'){if(mode==='replay')return;const o=placeOrder(d.side,d.k,d.qty);postMessage({type:'orderAck',order:{id:o.id,side:o.side,k:o.k,qty:o.qty,ahead:o.ahead,state:o.state}})}
 else if(d.type==='cancel'){if(d.id==='all')A.orders.slice().forEach(o=>cancelOrder(o.id));else if(d.id==='bids')A.orders.filter(o=>o.side==='buy').forEach(o=>cancelOrder(o.id));else if(d.id==='asks')A.orders.filter(o=>o.side==='sell').forEach(o=>cancelOrder(o.id));else cancelOrder(d.id)}
 else if(d.type==='modify'){const o=A.orders.find(o=>o.id===d.id);if(o){o.k=d.k;o.p=d.k*S.tick;const l=R.get(d.k);o.ahead=o.side==='buy'?(l?l.bid:0):(l?l.ask:0)}}
 else if(d.type==='flatten'){A.orders.slice().forEach(o=>cancelOrder(o.id));if(A.pos)market(A.pos>0?'sell':'buy',Math.abs(A.pos))}
 else if(d.type==='reverse'){const pos=A.pos;A.orders.slice().forEach(o=>cancelOrder(o.id));if(pos)market(pos>0?'sell':'buy',Math.abs(pos)*2)}
 else if(d.type==='market'){market(d.side,d.qty)}
 else if(d.type==='gap'){dropNext=2}
 else if(d.type==='freeze'){frozen=!!d.on}
 else if(d.type==='offline'){offline=!!d.on;if(!offline){applySnapshot(snapshotMsg())}}
 else if(d.type==='l2'){l2=!!d.on;if(l2)applySnapshot(snapshotMsg())}
 else if(d.type==='sym'){if(!SYMS[d.sym])return;SYM=d.sym;S=SYMS[SYM];trades.length=0;lastTrade=null;TR.clear();DC.clear();A.pos=0;A.avg=0;A.realized=0;A.orders.length=0;genBook();applySnapshot(snapshotMsg());REC.length=0}
 else if(d.type==='depth'){DEPTH=Math.max(5,Math.min(100,d.depth|0));genBook();applySnapshot(snapshotMsg())}
 else if(d.type==='replay'){const from=Date.now()-d.seconds*1000;let i=REC.findIndex(f=>f.t>=from);if(i<0)i=0;replay={i,speed:Math.max(1,d.speed|0)};mode='replay'}
 else if(d.type==='stop'){replay=null;mode='live';applySnapshot(snapshotMsg())}
 else if(d.type==='clear'){if(d.what==='trades'){TR.forEach(s=>{s.buyCur=0;s.sellCur=0})}else if(d.what==='profile'){TR.clear()}else if(d.what==='dc'){DC.clear()}}};
`;
const worker=new Worker(URL.createObjectURL(new Blob([WORKER_SRC],{type:'text/javascript'})));
/* =================================================================
   2. 前端状态（只是投影）
   ================================================================= */
const D={levels:new Map(),bbo:null,last:null,cfg:{tick:.01,dec:2,lot:100,name:'',venue:'',cls:'',ccy:'CNY',depth:50},sym:'300750',seq:0,status:'ok',mode:'live',l2:true,account:{pos:0,avg:0,pnl:{},orders:[],fills:0},vmax:1,rate:0,replayAt:null};
const Q={state:'loading',since:0,lastSeqChange:0,lastFrame:0,frameAt:0,lat:[]};
const COLS=[/* ATAS 列清单 B 节，默认顺序 = ATAS 出厂 */
 {id:'notes',label:'备注',w:52,on:false},{id:'mybuy',label:'我的买单',w:54,on:true},{id:'bidcur',label:'当前买成交',w:50,on:false},{id:'bids',label:'买量',w:66,on:true},{id:'price',label:'价格',w:72,on:true,fixed:true},{id:'asks',label:'卖量',w:66,on:true},{id:'askcur',label:'当前卖成交',w:50,on:false},{id:'mysell',label:'我的卖单',w:54,on:true},{id:'chg',label:'深度变化',w:64,on:true},{id:'trades',label:'成交',w:62,on:true},{id:'hist',label:'轮廓',w:70,on:true},{id:'ltq',label:'最新量',w:46,on:false},{id:'queue',label:'排队',w:48,on:false},{id:'pnl',label:'盈亏&单',w:60,on:false}];
const S={ladder:false,bidsMode:'volume',chgMode:'both',tradesMode:'volume',dtMode:'dom',pnlUnit:'ticks',agg:1,qty:1,locked:true,autoCenter:true,flash:true,rowH:22};
try{const saved=JSON.parse(localStorage.getItem('kdom.cols')||'null');if(saved&&Array.isArray(saved)){const map=new Map(COLS.map(c=>[c.id,c]));const re=[];saved.forEach(s=>{const c=map.get(s.id);if(c){c.on=!!s.on;re.push(c);map.delete(s.id)}});map.forEach(c=>re.push(c));COLS.length=0;re.forEach(c=>COLS.push(c))}}catch(e){}
function saveCols(){try{localStorage.setItem('kdom.cols',JSON.stringify(COLS.map(c=>({id:c.id,on:c.on}))))}catch(e){}}
const notes=new Map();/* k → text（样机内存；正式版 Notes 卡 price@symbol） */
let draft=null,sel=null,toastT=0,agentMark=null,hoverK=null,dragO=null;
/* =================================================================
   3. 梯子：价位行 = 固定 DOM 行，只 patch 变化的格
   ================================================================= */
const lad=$('#ladder'),rowsEl=$('#rows'),head=$('#head');
const view={centerK:0,off:0,/* 行偏移（tick）与弹簧用的小数 */};
let rowNodes=[];/* [{el,cells:{},k}] */
function visCols(){const out=[];COLS.forEach(c=>{if(!c.on)return;if(S.ladder&&(c.id==='bids'||c.id==='asks'))return;out.push(c)});if(S.ladder){const i=out.findIndex(c=>c.id==='price');out.splice(i,0,{id:'ladder',label:'买 | 卖',w:112,on:true})}return out}
function buildHead(){const cols=visCols();head.innerHTML='';head.style.gridTemplateColumns=cols.map(c=>c.w+'px').join(' ');cols.forEach(c=>{const h=document.createElement('div');h.className='h c-'+c.id;h.textContent=c.label+(c.id==='bids'||c.id==='asks'?({volume:'',count:' · 笔',avg:' · 均'}[S.bidsMode]):'')+(c.id==='chg'?({both:'',stacking:' · 加',pulling:' · 撤'}[S.chgMode]):'')+(c.id==='trades'?({volume:'',buy:' · 主买',sell:' · 主卖',delta:' · Δ'}[S.tradesMode]):'');h.title=c.id==='queue'?'模拟排队量：交易所不提供真实排队数据，成交顺序不保证（ATAS 原话：exchange does not provide data for the queue of submitted orders）':c.label;h.draggable=!c.fixed;h.dataset.id=c.id;head.appendChild(h)});
 /* 列头拖拽重排 */let dragId=null;head.querySelectorAll('.h').forEach(h=>{h.addEventListener('dragstart',e=>{dragId=h.dataset.id;e.dataTransfer.effectAllowed='move'});h.addEventListener('dragover',e=>{e.preventDefault()});h.addEventListener('drop',e=>{e.preventDefault();const to=h.dataset.id;if(!dragId||dragId===to||to==='price'&&false)return;const a=COLS.findIndex(c=>c.id===dragId),b=COLS.findIndex(c=>c.id===to);if(a<0||b<0)return;const [c]=COLS.splice(a,1);COLS.splice(b,0,c);saveCols();rebuild();sfx('tick')})})}
function rebuild(){buildHead();rowsEl.innerHTML='';rowNodes=[];const cols=visCols();const n=Math.ceil(lad.clientHeight/S.rowH)+4;for(let i=0;i<n;i++){const el=document.createElement('div');el.className='row';el.style.gridTemplateColumns=cols.map(c=>c.w+'px').join(' ');el.style.height=S.rowH+'px';const cells={};cols.forEach(c=>{const d=document.createElement('div');d.className='c c-'+c.id;d.dataset.col=c.id;el.appendChild(d);cells[c.id]=d});rowsEl.appendChild(el);rowNodes.push({el,cells,k:null,sig:''})}paint(true)}
const price=k=>(k*D.cfg.tick).toFixed(D.cfg.dec);
function aggLevel(k){/* 聚合档位：把 AGG 个 tick 合成一档 */if(S.agg===1)return D.levels.get(k)||null;let bid=0,ask=0,nb=0,na=0,chg=null,buy=0,sell=0,vol=0,bc=0,sc=0,any=false;for(let i=0;i<S.agg;i++){const l=D.levels.get(k-i);if(!l)continue;any=true;bid+=l.bid;ask+=l.ask;nb+=l.nb;na+=l.na;if(l.chg!=null)chg=(chg||0)+l.chg;buy+=l.buy;sell+=l.sell;vol+=l.vol;bc+=l.buyCur;sc+=l.sellCur}return any?{bid,ask,nb,na,chg,buy,sell,vol,buyCur:bc,sellCur:sc}:null}
function topK(){const n=rowNodes.length;return view.centerK+Math.floor(n/2)*S.agg}
let lastPaintKeys=new Set();
function paint(all){if(!rowNodes.length)return;const cols=visCols();const t0=topK();const fr=view.off;rowsEl.style.transform=`translateY(${(fr*S.rowH).toFixed(2)}px)`;
 const bb=D.bbo?D.bbo.bid:null,ba=D.bbo?D.bbo.ask:null;const own=new Map();D.account.orders.forEach(o=>{const kk=Math.ceil(o.k/S.agg)*S.agg;let a=own.get(kk);if(!a){a=[];own.set(kk,a)}a.push(o)});const avgK=D.account.pos?Math.round(D.account.avg/D.cfg.tick):null;const lastK=D.last?D.last.k:null;
 rowNodes.forEach((r,i)=>{const k=t0-i*S.agg;const moved=r.k!==k;r.k=k;const l=aggLevel(k);const isBB=bb!=null&&k>=bb&&k<bb+S.agg&&bb>=k,isBA=ba!=null&&k<=ba&&k>ba-S.agg;const inSpread=bb!=null&&ba!=null&&k>bb&&k<ba;
  const cls='row'+(k===lastK||(S.agg>1&&lastK!=null&&lastK<=k&&lastK>k-S.agg)?' last':'')+(isBB?' bb':'')+(isBA?' ba':'')+(inSpread?' spread':'')+(hoverK===k?' hov':'')+(sel===k?' sel':'')+(agentMark&&agentMark.k===k?' agent':'')+(S.agg>1&&k%(S.agg*5)===0?' major':'')+(S.agg===1&&k%5===0?' major':'');if(r.el.className!==cls)r.el.className=cls;
  const key=(l?[l.bid,l.ask,l.nb,l.na,l.chg,l.buy,l.sell,l.vol,l.buyCur,l.sellCur].join(','):'')+'|'+(own.get(k)?own.get(k).map(o=>o.id+o.filled+o.ahead).join(''):'')+'|'+(k===avgK?D.account.pos:'')+'|'+(k===lastK?D.last.id:'')+'|'+(notes.get(k)||'')+'|'+(draft&&draft.k===k?draft.side+draft.qty:'');
  if(!all&&!moved&&r.sig===key)return;const changedNow=!moved&&r.sig!==key&&r.sig!=='';r.sig=key;
  cols.forEach(c=>{const d=r.cells[c.id];const id=c.id;let txt='',style='',cl='c c-'+id;
   if(id==='price'){txt=price(k);if(k===avgK)cl+=' avg';if(agentMark&&agentMark.k===k)cl+=' agent'}
   else if(id==='bids'||id==='asks'){const side=id==='bids'?'bid':'ask',q=l?l[side]:0,n=l?(side==='bid'?l.nb:l.na):0;if(q>0){txt=S.bidsMode==='count'?String(n):S.bidsMode==='avg'?fmt(n?q/n:q):fmt(q);const share=Math.min(1,q/(D.vmaxSize||1));cl+=' '+(share>.66?'s3':share>.33?'s2':'s1');if(S.dtMode==='liq'){style=`background:${side==='bid'?`rgba(60,134,216,${.08+share*.5})`:`rgba(232,90,18,${.08+share*.5})`}`}else{style=`--w:${(share*100).toFixed(0)}%`}}
    if(draft&&draft.k===k&&((draft.side==='buy'&&id==='bids')||(draft.side==='sell'&&id==='asks')))cl+=' draft'}
   else if(id==='ladder'){const b=l?l.bid:0,a=l?l.ask:0;txt=(b?fmt(b):'')+' | '+(a?fmt(a):'');if(b)cl+=' hasb';if(a)cl+=' hasa'}
   else if(id==='mybuy'||id==='mysell'){const side=id==='mybuy'?'buy':'sell';const os=(own.get(k)||[]).filter(o=>o.side===side);if(os.length){const q=os.reduce((x,o)=>x+o.qty-o.filled,0);txt=fmt(q)+' ×';cl+=' own';d.dataset.oid=os[0].id}else d.dataset.oid='';
    if(draft&&draft.k===k&&draft.side===side){txt='草稿 '+fmt(draft.qty)+' ↵';cl+=' draft'}}
   else if(id==='chg'){const v=l?l.chg:null;if(v==null||v===0||(S.chgMode==='stacking'&&v<0)||(S.chgMode==='pulling'&&v>0))txt='';else{txt=(v>0?'+':'')+fmt(v);cl+=v>0?' up':' dn'}}
   else if(id==='trades'){if(l&&l.vol){const v=S.tradesMode==='buy'?l.buy:S.tradesMode==='sell'?l.sell:S.tradesMode==='delta'?l.buy-l.sell:l.vol;txt=(S.tradesMode==='delta'&&v>0?'+':'')+fmt(v);if(S.tradesMode==='delta')cl+=v>=0?' up':' dn';if(S.dtMode==='eclipses'){const r_=Math.min(1,l.vol/(D.vmax||1));style=`--r:${(6+r_*14).toFixed(0)}px;--ec:${l.buy>=l.sell?C.ask:C.bid}`;cl+=' eclipse'}else if(S.dtMode==='blocks'){const r_=Math.min(1,l.vol/(D.vmax||1));style=`--w:${(r_*100).toFixed(0)}%;--ec:${l.buy>=l.sell?C.ask:C.bid}`;cl+=' block'}}}
   else if(id==='hist'){const v=l?l.vol:0;style=`--w:${(Math.min(1,v/(D.vmax||1))*100).toFixed(0)}%`;txt=v?fmt(v):''}
   else if(id==='bidcur'||id==='askcur'){const v=l?(id==='bidcur'?l.buyCur:l.sellCur):0;if(v){txt=fmt(v);cl+=id==='bidcur'?' up':' dn'}}
   else if(id==='ltq'){if(k===lastK&&D.last){txt=fmt(D.last.q);cl+=D.last.side==='buy'?' up':' dn'}}
   else if(id==='queue'){const os=own.get(k)||[];if(os.length){txt='≈'+fmt(os[0].ahead)+' 估算';cl+=' est'}}
   else if(id==='pnl'){if(k===avgK&&D.account.pos){const p=D.account.pnl;txt=S.pnlUnit==='ticks'?(p.ticks>=0?'+':'')+p.ticks+'t':S.pnlUnit==='cash'?(p.unreal>=0?'+':'')+fmt(p.unreal):(p.pct>=0?'+':'')+p.pct.toFixed(2)+'%';cl+=(p.unreal>=0?' up':' dn')}else{const os=own.get(k)||[];if(os.length)txt=os.map(o=>(o.side==='buy'?'B':'S')+(o.qty-o.filled)).join(' ')}}
   else if(id==='notes'){txt=notes.get(k)||'';if(txt)cl+=' note'}
   if(d.textContent!==txt)d.textContent=txt;if(d.className!==cl)d.className=cl;if(d.getAttribute('style')!==(style||null))d.setAttribute('style',style);
   if(S.flash&&changedNow&&(id==='bids'||id==='asks'||id==='ladder'||id==='trades'||id==='ltq')&&!all){const f1=d.classList.contains('flash');d.classList.toggle('flash',!f1);d.classList.toggle('flash2',f1)}})})}
/* 居中 / 滚动 */
function midK(){return D.bbo?Math.round((D.bbo.bid+D.bbo.ask)/2):view.centerK}
function center(animated){const target=Math.round(midK()/S.agg)*S.agg;if(target===view.centerK)return;if(animated){const delta=(target-view.centerK)/S.agg;view.centerK=target;view.off-=delta;spring(view,'off',0,'snappy')}else{view.centerK=target;view.off=0}paint(true);if(animated)sfx('tick')}
lad.addEventListener('wheel',e=>{e.preventDefault();if(e.ctrlKey||e.metaKey){const steps=[1,2,5,10];const i=steps.indexOf(S.agg);const n=steps[Math.max(0,Math.min(3,i+(e.deltaY>0?1:-1)))];if(n!==S.agg){setAgg(n)}return}const rows=Math.sign(e.deltaY)*Math.max(1,Math.round(Math.abs(e.deltaY)/40));view.centerK-=rows*S.agg;view.off+=rows;spring(view,'off',0,'settle');S.autoCenter=false;$('#btnAuto').classList.remove('on');paint(true)},{passive:false});
function setAgg(n){S.agg=n;view.centerK=Math.round(midK()/n)*n;rebuild();sfx('latch');hint(`聚合 ${n} tick`);chips()}
/* =================================================================
   4. 引擎消息 → 投影
   ================================================================= */
let frameMark=0;
worker.onmessage=e=>{const m=e.data;
 if(m.type==='frame'){frameMark=performance.now();const prevSeq=D.seq;Q.lastFrame=Date.now();if(m.seq!==prevSeq||m.mode==='replay')Q.lastSeqChange=Date.now();
  if(D.sym!==m.sym){D.sym=m.sym;D.cfg=m.cfg;D.levels.clear();rebuild();$('#symName').textContent=m.cfg.name;$('#symChip').textContent=m.sym;center(false)}
  D.cfg=m.cfg;D.seq=m.seq;D.status=m.status;D.mode=m.mode;D.l2=m.l2;D.bbo=m.bbo;D.last=m.last;D.account=m.account;D.vmax=m.vmax;D.rate=m.rate;D.replayAt=m.replayAt||null;
  const ch=new Set(m.changed);if(m.levels.length){const next=new Map();let vs=1;m.levels.forEach(([k,bid,ask,nb,na,chg,buy,sell,vol,bc,sc])=>{next.set(k,{bid,ask,nb,na,chg,buy,sell,vol,buyCur:bc,sellCur:sc});vs=Math.max(vs,bid,ask)});D.levels=next;D.vmaxSize=vs}else if(!m.l2)D.levels=new Map();
  if(Q.state==='loading'){setState('live');center(false)}
  if(!D.levels.size&&!m.l2)setState('unsupported');else if(Q.state==='unsupported'&&m.l2)setState('live');
  if(m.status==='gap'&&Q.state!=='gap')setState('gap');else if(m.status==='resyncing'&&Q.state!=='resyncing')setState('resyncing');else if(m.status==='ok'&&(Q.state==='gap'||Q.state==='resyncing'))setState('live');
  if(m.mode==='replay'&&Q.state!=='replay')setState('replay');else if(m.mode==='live'&&Q.state==='replay')setState('live');
  if(S.autoCenter&&D.bbo){const target=Math.round(midK()/S.agg)*S.agg;if(Math.abs(target-view.centerK)>=S.agg)center(true)}
  paint(false);hud();requestAnimationFrame(()=>{const lat=performance.now()-frameMark;Q.lat.push(lat);if(Q.lat.length>120)Q.lat.shift()});return}
 if(m.type==='orderAck'){sfx('ok');hint(`已挂 ${m.order.side==='buy'?'买':'卖'} ${price(m.order.k)} × ${m.order.qty} · PAPER · 排队前 ≈${fmt(m.order.ahead)}（估算）`);ping(m.order.k);return}
 if(m.type==='fill'){sfx('fill');hint(`成交 ${m.fill.side==='buy'?'买':'卖'} ${m.fill.q} @ ${m.fill.p.toFixed(D.cfg.dec)} · PAPER`);ping(Math.round(m.fill.p/D.cfg.tick));return}
 if(m.type==='replayEnd'){setState('live')}};
function ping(k){const r=rowNodes.find(r=>r.k===k);if(!r)return;r.el.classList.remove('ping');void r.el.offsetWidth;r.el.classList.add('ping')}
/* 状态侦测：stale / disconnected 由前端按心跳判断（不是贴标签） */
setInterval(()=>{if(Q.state==='loading'||Q.state==='replay'||Q.state==='unsupported')return;const now=Date.now();if(now-Q.lastFrame>1500){if(Q.state!=='disconnected')setState('disconnected')}else if(Q.state==='disconnected'){setState('live')}else if(now-Q.lastSeqChange>2000&&D.status==='ok'){if(Q.state!=='stale')setState('stale')}else if(Q.state==='stale'&&now-Q.lastSeqChange<=2000)setState('live')},250);
function setState(s){const prev=Q.state;Q.state=s;Q.since=Date.now();const tag=$('#qst');const map={loading:['LOADING','q-on'],stale:['STALE','q-warn'],gap:['GAP','q-warn'],resyncing:['RESYNC','q-warn'],disconnected:['OFFLINE','q-danger'],replay:['REPLAY','q-replay'],unsupported:['L1 ONLY','q-warn'],live:['','']};const [t,c]=map[s]||['',''];tag.textContent=t;tag.className='qst '+c;lad.classList.toggle('frozen',s==='disconnected'||s==='stale');lad.classList.toggle('gap',s==='gap'||s==='resyncing');
 const bar=$('#stateBar');const msg={stale:'STALE · 序列未推进 · 数据冻结于最后一帧',gap:'序列缺口 · 已停算深度变化 / 当前成交 · 等待快照',resyncing:'重建订单簿 · 等待快照 · 原子替换',disconnected:'引擎心跳丢失 · 数据冻结 · 重连中',unsupported:'不适用 · Provider 不提供 L2 · 只显示最优买卖（不画假深度）',replay:'REPLAY · 交易按钮禁用 · 同一条流'}[s];bar.textContent=msg||'';bar.className='statebar '+(s==='disconnected'?'danger':s==='replay'?'info':msg?'warn':'');
 document.querySelectorAll('.tradeBtn').forEach(b=>b.disabled=(s==='replay'));
 if(prev!==s)sfx(s==='live'?'ok':s==='disconnected'?'no':'tick');hud()}
/* =================================================================
   5. 工具条 / HUD / 列设置
   ================================================================= */
function hud(){const a=D.account;const ps=$('#posLcd');ps.textContent=a.pos===0?'FLAT':(a.pos>0?'+':'')+a.pos;ps.className='lcd '+(a.pos>0?'up':a.pos<0?'dn':'');
 const p=a.pnl||{};const pl=$('#pnlLcd');pl.textContent=a.pos?(S.pnlUnit==='ticks'?(p.ticks>=0?'+':'')+p.ticks+'t':S.pnlUnit==='cash'?(p.unreal>=0?'+':'')+fmt(p.unreal):(p.pct>=0?'+':'')+(p.pct||0).toFixed(2)+'%'):'— —';pl.className='lcd '+(a.pos?(p.unreal>=0?'up':'dn'):'');
 const sp=$('#spreadLcd');if(D.bbo){sp.textContent=`${price(D.bbo.bid)} / ${price(D.bbo.ask)} · ${D.bbo.ask-D.bbo.bid}t`}else sp.textContent='— —';
 $('#ftInfo').innerHTML=`seq <b>${D.seq}</b> · 深度 <b>${D.levels.size?Math.min(D.cfg.depth,[...D.levels.values()].filter(l=>l.bid).length):0}/${D.cfg.depth}</b> · 聚合 <b>${S.agg}t</b> · 成交 <b>${D.rate}/s</b> · 挂单 <b>${a.orders.length}</b> · 成交数 <b>${a.fills}</b>${D.replayAt?` · REPLAY @ ${new Date(D.replayAt).toTimeString().slice(0,8)}`:''}`;
 const lat=[...Q.lat].sort((x,y)=>x-y);const p95=lat[Math.floor(lat.length*.95)]||0;$('#ftPerf').innerHTML=`帧→绘制 p95 <b>${p95.toFixed(1)}ms</b> · 行 <b>${rowNodes.length}</b>`;
 $('#btnLock').classList.toggle('on',S.locked);$('#btnLock').textContent=S.locked?'🔒 已锁定':'🔓 可下单';$('#btnLock').title=S.locked?'交易已锁定（默认）：点击买量 / 卖量只提示，不下单':'点击买量 = 买限价草稿，点击卖量 = 卖限价草稿；↵ 提交到 PAPER'}
function chips(){$('#ftStat').innerHTML=`模式 <b>${{dom:'Only DOM',liq:'Liquidity map',eclipses:'Orderflow (eclipses)',blocks:'Orderflow (blocks)'}[S.dtMode]}</b> · 买卖量 <b>${{volume:'Volume',count:'Number of applications',avg:'Average volume'}[S.bidsMode]}</b> · 深度变化 <b>${{both:'Pulling & Stacking',stacking:'Stacking',pulling:'Pulling'}[S.chgMode]}</b> · 成交 <b>${S.tradesMode}</b> · 盈亏 <b>${S.pnlUnit}</b>`}
$('#qtyIn').addEventListener('input',e=>{S.qty=Math.max(1,parseInt(e.target.value)||1)});document.querySelectorAll('[data-qty]').forEach(b=>b.addEventListener('click',()=>{S.qty=+b.dataset.qty;$('#qtyIn').value=S.qty;document.querySelectorAll('[data-qty]').forEach(x=>x.classList.toggle('on',x===b));sfx('key')}));
$('#btnLock').addEventListener('click',()=>{S.locked=!S.locked;sfx('latch');hud();hint(S.locked?'交易已锁定':'交易解锁 · 点击只产生草稿，↵ 提交到 PAPER')});
$('#btnCenter').addEventListener('click',()=>center(true));$('#btnAuto').addEventListener('click',()=>{S.autoCenter=!S.autoCenter;$('#btnAuto').classList.toggle('on',S.autoCenter);sfx('key');if(S.autoCenter)center(true)});
$('#symChip').addEventListener('click',()=>{const list=['300750','IF2512','BTCUSDT'];const n=list[(list.indexOf(D.sym)+1)%3];run('sym '+n)});
$('#btnCols').addEventListener('click',()=>{const pop=$('#colPop');pop.hidden=!pop.hidden;if(!pop.hidden)renderColPop();sfx('key')});
function renderColPop(){const pop=$('#colPop');pop.innerHTML='<b>列（拖列头可排序）</b>';COLS.forEach(c=>{const l=document.createElement('label');l.innerHTML=`<input type="checkbox" ${c.on?'checked':''} ${c.fixed?'disabled':''}> ${c.label}`;l.querySelector('input').addEventListener('change',e=>{c.on=e.target.checked;saveCols();rebuild();sfx('key')});pop.appendChild(l)});const l2=document.createElement('label');l2.innerHTML=`<input type="checkbox" ${S.ladder?'checked':''}> Bid/Ask Ladder（单列）`;l2.querySelector('input').addEventListener('change',e=>{S.ladder=e.target.checked;rebuild();sfx('latch')});pop.appendChild(l2)}
function guardTrade(what){if(Q.state==='replay'){hint('回放态不可交易');sfx('no');return false}if(S.locked){toast(`演示模式：交易已锁定 · ${what}`);sfx('no');return false}return true}
$('#btnFlatten').addEventListener('click',()=>{if(!guardTrade('Flatten'))return;confirmBox(`Flatten：撤销全部挂单并市价平掉 ${D.account.pos||0} · PAPER 账户`,()=>{worker.postMessage({type:'flatten'});sfx('latch')})});
$('#btnReverse').addEventListener('click',()=>{if(!guardTrade('Reverse'))return;confirmBox(`Reverse：平仓并反向开 ${Math.abs(D.account.pos)||0} · PAPER 账户`,()=>{worker.postMessage({type:'reverse'});sfx('latch')})});
$('#btnCancelAll').addEventListener('click',()=>{if(!guardTrade('Cancel All'))return;worker.postMessage({type:'cancel',id:'all'});sfx('no');hint('已撤全部挂单 · PAPER')});
function confirmBox(txt,ok){const n=$('#note');n.innerHTML=`<b>确认 · PAPER</b><p>${txt}</p><div class="acts"><span class="p" data-a="ok">确认</span><span data-a="x">取消</span></div>`;n.style.display='block';n.querySelectorAll('[data-a]').forEach(s=>s.addEventListener('click',()=>{n.style.display='none';if(s.dataset.a==='ok')ok();else sfx('tick')}))}
function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>el.classList.remove('on'),1600)}
function hint(t,ms){$('#cmdHint').textContent=t;clearTimeout(hint.t);hint.t=setTimeout(()=>$('#cmdHint').textContent='Enter 执行 · Esc 关',ms||2600)}
/* =================================================================
   6. 行交互：点击 = 草稿（锁定时只提示）· 右键自己的单 = 撤 · 拖自己的单 = 改价 · 双击价格 = 居中
   ================================================================= */
function rowAt(e){const el=e.target.closest('.row');if(!el)return null;const r=rowNodes.find(x=>x.el===el);return r?{r,col:e.target.dataset.col}:null}
rowsEl.addEventListener('pointermove',e=>{const h=rowAt(e);const k=h?h.r.k:null;if(k!==hoverK){hoverK=k;paint(true)}const tip=$('#tip');if(!h||!D.levels.size){tip.style.display='none';return}const l=aggLevel(k);const own=D.account.orders.filter(o=>o.k===k);const rect=lad.getBoundingClientRect();tip.style.display='block';tip.style.left=Math.min(e.clientX-rect.left+14,rect.width-230)+'px';tip.style.top=(e.clientY-rect.top-40)+'px';tip.innerHTML=`<b>${price(k)}</b> · 买 <b>${l&&l.bid?fmt(l.bid):'—'}</b>${l&&l.nb?`(${l.nb}笔)`:''} · 卖 <b>${l&&l.ask?fmt(l.ask):'—'}</b>${l&&l.na?`(${l.na}笔)`:''}<br>成交 ${l?fmt(l.vol):0}（主买 ${l?fmt(l.buy):0} / 主卖 ${l?fmt(l.sell):0}）· 2s 变化 ${l&&l.chg!=null?(l.chg>0?'+':'')+fmt(l.chg):'—'}${own.length?`<br>我的单：${own.map(o=>(o.side==='buy'?'买':'卖')+o.qty+' 排队≈'+fmt(o.ahead)).join('，')}`:''}${h.col==='queue'?'<br><i>排队为模拟估算，交易所不提供真实排队数据，成交顺序不保证</i>':''}`});
rowsEl.addEventListener('pointerleave',()=>{hoverK=null;$('#tip').style.display='none';paint(true)});
rowsEl.addEventListener('click',e=>{const h=rowAt(e);if(!h)return;const k=h.r.k,col=h.col;
 if(col==='price'){sel=sel===k?null:k;paint(true);sfx('tick');return}
 if(col==='bids'||col==='asks'||col==='ladder'||col==='mybuy'||col==='mysell'){const side=(col==='bids'||col==='mybuy')?'buy':(col==='asks'||col==='mysell')?'sell':(k<=midK()?'buy':'sell');
  if((col==='mybuy'||col==='mysell')&&h.r.cells[col].dataset.oid&&!draft){return}
  if(!guardTrade(`${side==='buy'?'买':'卖'} ${price(k)}`))return;
  /* ATAS Simple Order Entry 位置语义：买在现价上方 = Buy Stop（样机：提示并仍作限价草稿标注 stop） */const bb=D.bbo;const stop=bb&&((side==='buy'&&k>=bb.ask)||(side==='sell'&&k<=bb.bid));draft={side,k,qty:S.qty,stop};sfx('lift');hint(`草稿 ${side==='buy'?'买':'卖'} ${stop?'STOP':'LIMIT'} ${price(k)} × ${S.qty} · ↵ 提交 · Esc 取消 · PAPER`);paint(true)}});
rowsEl.addEventListener('dblclick',e=>{const h=rowAt(e);if(h&&h.col==='price'){S.autoCenter=true;$('#btnAuto').classList.add('on');center(true)}});
rowsEl.addEventListener('contextmenu',e=>{e.preventDefault();const h=rowAt(e);if(!h)return;const oid=h.r.cells[h.col]&&h.r.cells[h.col].dataset.oid;if(oid){if(!guardTrade('撤单'))return;worker.postMessage({type:'cancel',id:oid});sfx('no');hint(`撤单 ${oid} · PAPER`);return}
 /* 右键 = Manual Order Entry 的 Stop 单草稿（ATAS 语义） */if(h.col==='bids'||h.col==='asks'){const side=h.col==='bids'?'buy':'sell';if(!guardTrade('Stop 草稿'))return;draft={side,k:h.r.k,qty:S.qty,stop:true};sfx('lift');hint(`草稿 ${side==='buy'?'买':'卖'} STOP ${price(h.r.k)} × ${S.qty} · ↵ 提交`);paint(true)}});
/* 拖自己的单改价 */rowsEl.addEventListener('pointerdown',e=>{const h=rowAt(e);if(!h)return;const oid=h.r.cells[h.col]&&h.r.cells[h.col].dataset.oid;if(oid&&e.button===0){if(!guardTrade('拖拽改单'))return;dragO={id:oid,fromK:h.r.k};rowsEl.setPointerCapture(e.pointerId);e.preventDefault()}});
rowsEl.addEventListener('pointerup',e=>{if(!dragO)return;const h=rowAt(e);if(h&&h.r.k!==dragO.fromK){worker.postMessage({type:'modify',id:dragO.id,k:h.r.k});sfx('ok');hint(`改单 ${dragO.id} → ${price(h.r.k)} · PAPER`)}dragO=null});
addEventListener('keydown',e=>{if(e.target.tagName==='INPUT')return;const k=e.key.toLowerCase();if(k==='/'){e.preventDefault();openCmd('');return}if(k==='enter'&&draft){submitDraft();return}if(k==='escape'){if(draft){draft=null;paint(true);sfx('no')}else if(agentMark){agentMark=null;$('#note').style.display='none';paint(true)}else if(sel!=null){sel=null;paint(true)}return}if(k==='c'){center(true);return}if(k==='l'){S.locked=!S.locked;sfx('latch');hud();return}if(k==='a'&&!e.ctrlKey){S.autoCenter=!S.autoCenter;$('#btnAuto').classList.toggle('on',S.autoCenter);sfx('key')}},true);
function submitDraft(){if(!draft)return;if(!guardTrade('提交'))return;worker.postMessage({type:'order',side:draft.side,k:draft.k,qty:draft.qty});draft=null;paint(true)}
/* =================================================================
   7. 命令表（人与 Agent 同一入口）
   ================================================================= */
const cmd=$('#cmd'),cmdIn=$('#cmdIn');function openCmd(v){cmd.hidden=false;cmdIn.value=v||'';cmdIn.focus();sfx('key')}
$('#btnCmd').addEventListener('click',()=>openCmd(''));cmdIn.addEventListener('keydown',e=>{if(e.key==='Escape'){cmd.hidden=true;cmdIn.blur()}if(e.key==='Enter'){const v=cmdIn.value.trim();cmd.hidden=true;cmdIn.blur();if(v)run(v)}});
function bad(v){sfx('no');hint(`无法识别：${v}`,1500);return false}
function run(v){const a=v.split(/\s+/),c=a[0].toLowerCase();
 if(c==='col'){const id=a[1];const col=COLS.find(x=>x.id===id||x.label===id);if(id==='ladder'){S.ladder=!S.ladder;rebuild();return true}if(!col||col.fixed)return bad(v);col.on=!col.on;saveCols();rebuild();sfx('key');return true}
 if(c==='cols'){hint('列：'+COLS.map(x=>(x.on?'●':'○')+x.id).join(' ')+' · ladder'+(S.ladder?'●':'○'),5000);return true}
 if(c==='mode'){const m={dom:'dom',liq:'liq',liquidity:'liq',eclipses:'eclipses',blocks:'blocks'}[a[1]];if(!m)return bad(v);S.dtMode=m;chips();paint(true);sfx('latch');return true}
 if(c==='bids'){if(!['volume','count','avg'].includes(a[1]))return bad(v);S.bidsMode=a[1];rebuild();chips();return true}
 if(c==='chg'){if(!['both','stacking','pulling'].includes(a[1]))return bad(v);S.chgMode=a[1];rebuild();chips();return true}
 if(c==='trades'){if(!['volume','buy','sell','delta'].includes(a[1]))return bad(v);S.tradesMode=a[1];rebuild();chips();return true}
 if(c==='pnl'){if(!['ticks','cash','pct'].includes(a[1]))return bad(v);S.pnlUnit=a[1];chips();hud();paint(true);return true}
 if(c==='agg'){const n=+a[1];if(![1,2,5,10].includes(n))return bad(v);setAgg(n);return true}
 if(c==='depth'){const n=+a[1];if(!n)return bad(v);worker.postMessage({type:'depth',depth:n});sfx('latch');return true}
 if(c==='center'){center(true);return true}if(c==='auto'){S.autoCenter=!S.autoCenter;$('#btnAuto').classList.toggle('on',S.autoCenter);sfx('key');return true}
 if(c==='lock'){S.locked=!S.locked;sfx('latch');hud();return true}
 if(c==='qty'){S.qty=Math.max(1,+a[1]||1);$('#qtyIn').value=S.qty;sfx('key');return true}
 if(c==='sym'){if(!['300750','IF2512','BTCUSDT'].includes(a[1]))return bad(v);worker.postMessage({type:'sym',sym:a[1]});draft=null;sel=null;agentMark=null;sfx('latch');return true}
 if(c==='order'){const side=a[1]==='sell'?'sell':'buy';const p=parseFloat(a[2]);if(isNaN(p))return bad(v);if(!guardTrade('order'))return false;draft={side,k:Math.round(p/D.cfg.tick),qty:+(a[3]||S.qty),stop:false};sfx('lift');paint(true);hint(`草稿 ${side==='buy'?'买':'卖'} ${p} × ${draft.qty} · submit 提交`);return true}
 if(c==='submit'){submitDraft();return true}
 if(c==='mkt'){const side=a[1]==='sell'?'sell':'buy';if(!guardTrade('MKT'))return false;worker.postMessage({type:'market',side,qty:+(a[2]||S.qty)});sfx('latch');return true}
 if(c==='cancel'){if(!guardTrade('cancel'))return false;worker.postMessage({type:'cancel',id:a[1]||'all'});sfx('no');return true}
 if(c==='flatten'){$('#btnFlatten').click();return true}if(c==='reverse'){$('#btnReverse').click();return true}
 if(c==='clear'){if(!['trades','profile','dc'].includes(a[1]))return bad(v);worker.postMessage({type:'clear',what:a[1]});sfx('key');return true}
 if(c==='note'){const p=parseFloat(a[1]);if(isNaN(p))return bad(v);const k=Math.round(p/D.cfg.tick);const t=a.slice(2).join(' ');if(t)notes.set(k,t);else notes.delete(k);const col=COLS.find(x=>x.id==='notes');if(!col.on){col.on=true;saveCols();rebuild()}paint(true);sfx('ok');return true}
 if(c==='state'){const s=a[1];if(s==='gap'){worker.postMessage({type:'gap'});return true}if(s==='stale'){worker.postMessage({type:'freeze',on:true});return true}if(s==='disconnected'){worker.postMessage({type:'offline',on:true});return true}if(s==='unsupported'){worker.postMessage({type:'l2',on:false});return true}if(s==='replay')return run('replay 20 2');if(s==='live'){worker.postMessage({type:'freeze',on:false});worker.postMessage({type:'offline',on:false});worker.postMessage({type:'l2',on:true});if(D.mode==='replay')worker.postMessage({type:'stop'});return true}return bad(v)}
 if(c==='replay'){worker.postMessage({type:'replay',seconds:+a[1]||20,speed:+a[2]||2});draft=null;sfx('latch');return true}if(c==='stop'){worker.postMessage({type:'stop'});return true}
 if(c==='agent'){agentExplain();return true}
 if(c==='artifact'){const art=artifact();const n=$('#note');n.innerHTML=`<b>DOMArtifact · tools.md §2</b><pre>${JSON.stringify(art,null,1).slice(0,900)}</pre><div class="acts"><span class="p" data-a="x">关</span></div>`;n.style.display='block';n.querySelector('[data-a]').addEventListener('click',()=>n.style.display='none');console.log(art);sfx('ok');return true}
 return bad(v)}
/* =================================================================
   8. Agent Artifact（与人看到的同源）+ Agent 解读
   ================================================================= */
function artifact(){const lv=[...D.levels.entries()].sort((a,b)=>b[0]-a[0]);let cumB=0,cumA=0;const asks=lv.filter(([k,l])=>l.ask>0).reverse(),bids=lv.filter(([k,l])=>l.bid>0);const cumAsk=new Map(),cumBid=new Map();asks.forEach(([k,l])=>{cumA+=l.ask;cumAsk.set(k,cumA)});bids.forEach(([k,l])=>{cumB+=l.bid;cumBid.set(k,cumB)});
 const top10B=bids.slice(0,10).reduce((x,[k,l])=>x+l.bid,0),top10A=asks.slice(0,10).reduce((x,[k,l])=>x+l.ask,0);
 return {tool:'dom',instrument:{instrumentId:`${D.cfg.venue}:${D.sym}`,symbol:D.sym,venue:D.cfg.venue,assetClass:D.cfg.cls,quoteCurrency:D.cfg.ccy,priceTick:D.cfg.tick,qtyStep:D.cfg.lot,timezone:'Asia/Shanghai',capabilities:D.l2?['l1','l2','trades']:['l1','trades']},asOf:new Date(Q.lastFrame||Date.now()).toISOString(),seq:D.seq,bestBid:D.bbo?+price(D.bbo.bid):undefined,bestAsk:D.bbo?+price(D.bbo.ask):undefined,spread:D.bbo?+((D.bbo.ask-D.bbo.bid)*D.cfg.tick).toFixed(D.cfg.dec):undefined,
  levels:lv.map(([k,l])=>({price:+price(k),bidQty:l.bid,askQty:l.ask,cumBid:cumBid.get(k),cumAsk:cumAsk.get(k)})),imbalance:top10A+top10B?+((top10B-top10A)/(top10B+top10A)).toFixed(3):undefined,ownOrderIds:D.account.orders.map(o=>o.id),positionRef:D.account.pos?'paper://pos/'+D.sym:undefined,
  quality:{source:'katana-mock-engine',lastEventAt:new Date(Q.lastSeqChange||Date.now()).toISOString(),stale:Q.state==='stale',sequenceStatus:D.status==='ok'?'ok':D.status,qualityFlags:['fixture',...(D.l2?[]:['l1-only'])],mode:Q.state==='replay'?'replay':'paper'}}}
function agentExplain(){if(!D.levels.size)return;let best=null;D.levels.forEach((l,k)=>{const size=Math.max(l.bid,l.ask);const stack=l.chg!=null&&l.chg>0?l.chg:0;const sc=size+stack*1.5;if(!best||sc>best.sc)best={k,l,sc,side:l.bid>=l.ask?'bid':'ask'}});if(!best)return;
 S.autoCenter=false;$('#btnAuto').classList.remove('on');const target=Math.round(best.k/S.agg)*S.agg;const delta=(target-view.centerK)/S.agg;view.centerK=target;view.off-=delta;spring(view,'off',0,'gentle');sfx('lift');
 setTimeout(()=>{agentMark={k:best.k};paint(true);sfx('tick');const n=$('#note');const side=best.side==='bid'?'买':'卖';const size=best.side==='bid'?best.l.bid:best.l.ask;const chg=best.l.chg;const dist=D.bbo?Math.abs(best.k-(best.side==='bid'?D.bbo.bid:D.bbo.ask)):0;
  n.innerHTML=`<b>QUANT · 盘口</b><p>${price(best.k)} 挂${side} ${fmt(size)}，是可见 ${D.levels.size} 档里最大的${chg&&chg>0?`，2 秒内堆叠 +${fmt(chg)}`:chg&&chg<0?`，2 秒内在撤 ${fmt(chg)}`:''}；距最优${side}价 ${dist} tick。${best.side==='bid'?'下方有承接':'上方有压力'}，看它是不是被吃掉还是先撤——撤了就是假墙。</p><div class="acts"><span class="p" data-a="draft">在此价挂${side==='买'?'买':'卖'}草稿</span><span data-a="note">记备注</span><span data-a="x">关</span></div>`;n.style.display='block';
  n.querySelectorAll('[data-a]').forEach(s=>s.addEventListener('click',()=>{const act=s.dataset.a;if(act==='draft'){if(guardTrade('草稿')){draft={side:best.side==='bid'?'buy':'sell',k:best.k,qty:S.qty,stop:false};sfx('lift');paint(true)}}else if(act==='note'){run(`note ${price(best.k)} 大单 ${fmt(size)} ${chg>0?'堆叠':''}`)}else sfx('tick');n.style.display='none';agentMark=null;paint(true)}))},450)}
$('#btnAgent').addEventListener('click',agentExplain);
/* =================================================================
   9. 帧与初始化
   ================================================================= */
new ResizeObserver(()=>rebuild()).observe(lad);rebuild();chips();hud();
let last=performance.now();function loop(now){const dt=Math.min(.05,(now-last)/1000);last=now;if(springs.length){stepSprings(dt);rowsEl.style.transform=`translateY(${(view.off*S.rowH).toFixed(2)}px)`}requestAnimationFrame(loop)}requestAnimationFrame(loop);
window.KDOM={run,settings:S,cols:COLS,artifact,state:Q,data:D,view};
})();
