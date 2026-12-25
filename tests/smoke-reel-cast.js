// Reel Clue cast tile: checks which actors show up and their ring colours, including small parts (#6-40).
// Usage: cd tests && npm install && node smoke-reel-cast.js
const {JSDOM}=require('jsdom');const fs=require('fs');const path=require('path');const assert=require('assert');
const html=fs.readFileSync(path.join(__dirname,'..','reel-clue.html'),'utf8');
const w=new JSDOM(html,{runScripts:'outside-only',url:'https://clue-games.vercel.app/reel-clue.html'}).window;
w.localStorage.setItem('rc:settings',JSON.stringify({key:'k',region:'US',poolSize:20}));
w.localStorage.setItem('rc:m:1:US','{"id":1,"cast":[],"castAll":[]}'); // saved before the deeper search
// 45 actors per film: ids are film*1000+place, except where a shared actor is put in.
const film=(id,shared)=>({id,title:'Film '+id,release_date:'2000-01-01',genres:[],production_companies:[],release_dates:{results:[]},
 credits:{crew:[],cast:Array.from({length:45},(_,i)=>{const n=shared[i+1];return{id:n?n.charCodeAt(0):id*1000+i,name:'X '+(n||'f'+id+'n'+(i+1)),order:i}})}});
// place in cast -> shared actor
const films={1:film(1,{1:'A',2:'B',3:'C',6:'D',12:'E',20:'F',30:'G',42:'H',25:'I'}),
             2:film(2,{1:'A',2:'D',9:'B',4:'C',35:'E',3:'F',1:'A',10:'G',11:'H',43:'I'}),3:film(3,{})};
w.fetch=async u=>({ok:true,json:async()=>films[+new URL(u).pathname.split('/').pop()]||{results:[]}});
w.eval(html.match(/<script>([\s\S]*)<\/script>/)[1]+';window.__t={getMovie,compare};');
(async()=>{
 const [g,a,n]=[await w.__t.getMovie(1),await w.__t.getMovie(2),await w.__t.getMovie(3)];
 const read=(x,y)=>{const t=w.__t.compare(x,y).pop(),e=w.document.createElement('div');e.innerHTML=t.html;
  const f=q=>[...e.querySelectorAll(q)].map(k=>k.querySelector('span').textContent+':'+(k.className.split(' ')[1]||'-')).join(' ');
  return {cls:t.cls,more:f('.castMore .actor'),top:f('.actor').split(' ').slice(0,5).join(' ')};};
 const r=read(g,a);console.log('shared cast  | top 5:',r.top,'| also in both:',r.more);
 assert.equal(r.top,'A:g B:y C:g f1n4:- f1n5:-');
 assert.equal(r.more,'D:y E:g F:y G:g'); // H is #42 in the guess, I is #43 in the answer: both too deep
 const z=read(g,n);console.log('nothing shared | tile:',z.cls,'| also in both:',z.more||'(none)');assert.equal(z.cls,'x');assert.equal(z.more,'');
 const s=read(g,g);console.log('winning guess  | tile:',s.cls,'| also in both:',s.more||'(none)');assert.equal(s.cls,'g');assert.equal(s.more,'');
 assert.equal(w.localStorage.getItem('rc:m:1:US'),null);console.log('old saved movies cleared: OK');
 w.close();
})().catch(e=>{console.error(e);process.exit(1)});
