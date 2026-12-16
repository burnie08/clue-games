// Smoke test: Christmas party room XMAS (8 fixed spots, host only watches, late join, fact cards, reset, owner takes host back).
// Usage: cd tests && node smoke-xmas.js
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');const ROOT=path.join(__dirname,'..');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const html=fs.readFileSync(path.join(ROOT,'geo-clue.html'),'utf8');const src=html.match(/<script>([\s\S]*)<\/script>/)[1];
// ---- fake Upstash (pipeline REST) ----
const db=new Map();let cmds=0;
function run(c){cmds++;const [op,k,...a]=c;switch(op){
 case 'GET':return db.has(k)?db.get(k):null;
 case 'SET':{if(a.includes('NX')&&db.has(k))return null;db.set(k,a[0]);return 'OK';}
 case 'HSET':{const h=db.get(k)||{};h[a[0]]=a[1];db.set(k,h);return 1;}
 case 'HSETNX':{const h=db.get(k)||{};if(a[0] in h)return 0;h[a[0]]=a[1];db.set(k,h);return 1;}
 case 'HGETALL':{const h=db.get(k)||{};return Object.entries(h).flat();}
 case 'HDEL':{const h=db.get(k)||{};let n=0;for(const f of a)if(f in h){delete h[f];n++;}return n;}
 case 'EXPIRE':return 1;case 'DEL':{let n=0;for(const x of [k,...a])if(db.delete(x))n++;return n;}default:throw new Error('cmd '+op);}}
process.env.KV_REST_API_URL='https://fake.upstash';process.env.KV_REST_API_TOKEN='t';
global.fetch=async(u,o)=>({ok:true,json:async()=>JSON.parse(o.body).map(c=>({result:run(c)}))});
const handler=require(path.join(ROOT,'api','room.js'));
async function callApi(body){return new Promise(res=>{const r={h:{},code:200,setHeader(){},status(c){this.code=c;return this},json(j){res({status:this.code,j})}};handler({method:'POST',body,query:{}},r);});}
// ---- browser factory ----
let panoN=0;
function browser(name,url){
 const dom=new JSDOM(html,{runScripts:'outside-only',url:url||'https://clue-games.vercel.app/geo-clue.html'});const w=dom.window;
 w.localStorage.setItem('gc:settings',JSON.stringify({key:'AIzaX',name,timer:0}));
 w.navigator.clipboard={writeText:async t=>{w.__copied=t}};
 class LL{constructor(a,b){this.a=a;this.b=b}lat(){return this.a}lng(){return this.b}}
 class O{constructor(o){this.o=o||{};this.ls={}}addListener(e,f){this.ls[e]=f}setMap(m){this.m=m}getMap(){return this.m}}
 class Marker extends O{constructor(o){super(o);this.m=o.map;this.p=o.position}setPosition(p){this.p=p}getPosition(){return new LL(this.p.lat,this.p.lng)}}
 class Map extends O{setCenter(){}setZoom(){}fitBounds(){}}
 class Pano extends O{setOptions(){}getPano(){return 'x'}setPano(){}setPov(){}setZoom(){}}
 const locs={};class SVS{async getPanorama(r){if(r.pano){const l=global.__panoLocs[r.pano];return{data:{location:{pano:r.pano,latLng:new LL(l.lat,l.lng),description:'Road '+r.pano}}}}const id='PANO'+(++panoN);global.__panoLocs[id]={lat:r.location.lat,lng:r.location.lng};return{data:{location:{pano:id,latLng:new LL(r.location.lat,r.location.lng),description:'Road '+id}}}}}
 w.__LL=LL;
 w.google={maps:{importLibrary:async k=>({core:{LatLngBounds:class{extend(){}},SymbolPath:{CIRCLE:0}},maps:{Map,Polyline:O},streetView:{StreetViewPanorama:Pano,StreetViewService:SVS,StreetViewSource:{GOOGLE:'g',OUTDOOR:'o'}},marker:{Marker}})[k]}};
 w.fetch=async(u,o)=>{if(String(u).includes('api/usage'))return{ok:false,status:503,json:async()=>({error:'nodb'})};if(String(u).includes('api/config'))return{ok:true,status:200,json:async()=>({googleMapsKey:''})};const {status,j}=await callApi(JSON.parse(o.body));return{ok:status<300,status,json:async()=>j}};
  w.eval(fs.readFileSync(path.join(ROOT,'data/world.js'),'utf8')); w.eval(src+';window.__t={g:()=>game,map:()=>map,poll:pollRoom,live:()=>live};');
 const d=w.document;
 const api={w,d,
  async ready(){await sleep(20);if(w.__gcReady)await w.__gcReady();await sleep(80);},
  guess(off){const r=w.__t.g().rounds[w.__t.g().idx];w.__t.map().ls.click({latLng:new LL(r.lat+off,r.lng+off)});d.querySelector('#guessBtn').click();},
  panel(){return d.querySelector('#resPanel').textContent.replace(/\s+/g,' ').trim();},
  async poll(){await w.__t.poll();await sleep(20);}};
 return api;}
global.__panoLocs={};
let fails=0;const check=(label,ok,info)=>{console.log((ok?'PASS ':'FAIL ')+label+(info!==undefined?'  -> '+JSON.stringify(info):''));if(!ok)fails++;};
(async()=>{
 const XU='https://clue-games.vercel.app/geo-clue.html?room=XMAS';
 const A=browser('Andrew',XU);await sleep(50);
 check('home shows the Christmas invite',A.d.querySelector('#chalBanner').textContent.includes('Christmas Party'));
 A.d.querySelector('#hJoinInv').click();await sleep(80);await A.ready();await sleep(80);
 const room=JSON.parse(db.get('gc:room:XMAS')||'null');
 check('first visit makes room XMAS with 8 rounds, party on, 45s timer',room&&room.code==='XMAS'&&room.rounds.length===8&&room.settings.party===true&&room.settings.timer===45,room&&{code:room.code,n:room.rounds.length});
 check('lobby looks festive',A.d.body.classList.contains('xmas')&&A.d.querySelector('#lobbyBody').textContent.includes('Christmas Party'));
 const B=browser('Sam',XU),C=browser('Kim',XU);await sleep(40);
 B.d.querySelector('#hJoinInv').click();await sleep(60);await B.ready();
 C.d.querySelector('#hJoinInv').click();await sleep(60);await C.ready();
 await A.poll();
 const lob=A.d.querySelector('#lobbyBody').textContent.replace(/\s+/g,' ');
 check('lobby: 2 players out of 50, host listed as screen runner',lob.includes('Players (2/50)')&&lob.includes('Host: Andrew'),lob.slice(0,260));
 check('lobby says 8 rounds',lob.includes('8 rounds'));
 A.d.querySelector('#lbStart').click();await sleep(50);await B.poll();await C.poll();await A.poll();
 check('host is watching, cannot guess',A.d.querySelector('#guessBtn').disabled&&A.d.querySelector('#guessBtn').textContent.includes('watching'),A.d.querySelector('#guessBtn').textContent);
 check('HUD says round 1 of 8',B.d.querySelector('#hRound').textContent.replace(/\s/g,'')==='Round1/8',B.d.querySelector('#hRound').textContent);
 let D=null;
 for(let r=0;r<8;r++){
   if(r===2){ D=browser('Lee',XU);await sleep(40);D.d.querySelector('#hJoinInv').click();await sleep(60);await D.ready();await D.poll();
     check('late player can join mid-game and lands on round 3',D.w.__t.g()&&D.w.__t.g().idx===2,D.w.__t.g()&&D.w.__t.g().idx); }
   B.guess(0.01);C.guess(r%2?2:0.5);if(D)D.guess(1);await sleep(40);
   await A.poll();await B.poll();
   if(r===0){ check('round ends when every PLAYER guessed (host not counted)',A.panel().includes('Round 1 of 8'),A.panel().slice(0,80));
     await sleep(1700);
     check('fact card shows the Finland spot',A.d.querySelector('#clueCard').classList.contains('on')&&A.d.querySelector('#clueT').textContent.includes('Santa Claus Village'),A.d.querySelector('#clueT').textContent);
     check('result rows hold only players',!A.panel().includes('Andrew'),A.panel().slice(0,200)); }
   if(r===7){ await sleep(1700); check('last fact is Die Hard',A.d.querySelector('#clueTx').textContent.includes('Die Hard')); }
   A.d.querySelector('#liveNext').click();await sleep(40);await A.poll();await B.poll();await C.poll();if(D)await D.poll();
 }
 const fin=A.panel();
 check('final: Sam wins, host not in standings',/Sam wins/.test(fin)&&!/Andrew/.test(fin.split('Awards')[0]),fin.slice(0,200));
 const fr=JSON.parse(db.get('gc:room:XMAS'));
 check('party game does not count for ranks',fr.ranked&&fr.ranked.skip==='party',fr.ranked);
 check('host gets a reset button',!!A.d.querySelector('#liveReset'));
 // owner opens a new tab while the room sits on the final screen: they can still get in and take host back
 const A3=browser('Andrew',XU);A3.w.localStorage.setItem('gc:pid',A.w.localStorage.getItem('gc:pid'));await sleep(30);
 A3.d.querySelector('#hJoinInv').click();await sleep(60);await A3.ready();await A3.poll();
 check('owner new tab is host again and sees reset',JSON.parse(db.get('gc:room:XMAS')).hostId===A3.w.sessionStorage.getItem('gc:sid')&&!!A3.d.querySelector('#liveReset'),JSON.parse(db.get('gc:room:XMAS')).hostId);
 A3.w.confirm=()=>true;A3.d.querySelector('#liveReset').click();await sleep(60);await A3.poll();await B.poll();
 const rr=JSON.parse(db.get('gc:room:XMAS'));
 check('reset: back to lobby, guesses wiped',rr.state==='lobby'&&!db.has('gc:room:XMAS:g'),rr.state);
 check('reset puts the round timer back to 45s',rr.settings.timer===45,rr.settings.timer);
 check('players see the lobby again',B.d.querySelector('#lobby').classList.contains('on'));
 // owner's computer is gone: room left on the final screen, a player on another computer becomes host and can reset
 { const f=JSON.parse(db.get('gc:room:XMAS'));f.state='final';f.hostId='gone';db.set('gc:room:XMAS',JSON.stringify(f));db.set('gc:room:XMAS:h',String(Date.now()-60000));
   const P=browser('Andrew',XU);await sleep(30);P.d.querySelector('#hJoinInv').click();await sleep(60);await P.ready();await P.poll();await P.poll();
   check('other computer takes host on a finished party room',JSON.parse(db.get('gc:room:XMAS')).hostId===P.w.sessionStorage.getItem('gc:sid'));
   check('and gets the reset button',!!P.d.querySelector('#liveReset'));
   P.w.confirm=()=>true;P.d.querySelector('#liveReset').click();await sleep(60);
   check('reset from the other computer works',JSON.parse(db.get('gc:room:XMAS')).state==='lobby');
   // host removes a player from the lobby
   await P.poll();await B.poll();
   const bid=B.w.sessionStorage.getItem('gc:sid');
   const nk=await callApi({action:'kick',code:'XMAS',id:bid,to:P.w.sessionStorage.getItem('gc:sid')});
   check('only the host can remove players',nk.status===403,nk.status);
   check('host sees Remove buttons, players do not',P.d.querySelectorAll('#lobbyBody .kickP').length>0&&B.d.querySelectorAll('#lobbyBody .kickP').length===0);
   const kb=[...P.d.querySelectorAll('#lobbyBody .kickP')].find(x=>x.dataset.id===bid);
   P.w.confirm=()=>true;kb.click();await sleep(60);
   check('removed player is gone from the room',!(bid in (db.get('gc:room:XMAS:p')||{})));
   await B.poll();
   check('removed player is sent home',!B.d.querySelector('#lobby').classList.contains('on')&&/removed/.test(B.d.body.textContent)); }
 // owner device in a new tab takes host back
 rr.hostId=B.w.sessionStorage.getItem('gc:sid');db.set('gc:room:XMAS',JSON.stringify(rr));
 const A2=browser('Andrew',XU);A2.w.localStorage.setItem('gc:pid',A.w.localStorage.getItem('gc:pid'));await sleep(30);
 A2.d.querySelector('#hJoinInv').click();await sleep(60);await A2.ready();await A2.poll();
 check('owner device takes host back',JSON.parse(db.get('gc:room:XMAS')).hostId===A2.w.sessionStorage.getItem('gc:sid'));
 // normal rooms unchanged: 5 rounds, can't late-join
 const N=await callApi({action:'create',id:'h1',name:'H',settings:{},rounds:Array.from({length:5},(_,i)=>({pano:'p'+i,lat:i,lng:i}))});
 check('normal room still 5 rounds',N.status===200&&JSON.parse(db.get('gc:room:'+N.j.code)).rounds.length===5);
 const N8=await callApi({action:'create',id:'h1',name:'H',party:true,settings:{},rounds:Array.from({length:8},(_,i)=>({pano:'p'+i,lat:i,lng:i}))});
 const r8=N8.status===200&&JSON.parse(db.get('gc:room:'+N8.j.code));
 check('party flag ignored without the XMAS code (normal 5-round room)',r8&&!r8.settings.party&&r8.rounds.length===5,N8.status);
 console.log(fails?`\n${fails} FAILED`:'\nall passed');process.exit(fails?1:0);
})();
