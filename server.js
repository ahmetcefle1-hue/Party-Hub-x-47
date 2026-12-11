const express=require('express'),http=require('http'),QR=require('qrcode'),{randomInt,randomUUID}=require('crypto');
const {DatabaseSync}=require('node:sqlite'),GAMES=require('./games');
const app=express(),srv=http.createServer(app),io=new (require('socket.io').Server)(srv);
app.use(express.static('public'));
app.get('/scan.js',(_,res)=>res.sendFile(__dirname+'/node_modules/html5-qrcode/html5-qrcode.min.js'));
const db=new DatabaseSync('partyhub.db');
db.exec('CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY,data TEXT,updated INTEGER)');
db.prepare('DELETE FROM rooms WHERE updated<?').run(Date.now()-864e5);
const rooms=new Map(db.prepare('SELECT data FROM rooms').all().map(x=>{const r=JSON.parse(x.data);r.players.forEach(p=>p.on=false);return [r.code,r]}));
const pick=a=>a[randomInt(a.length)],mix=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const norm=s=>String(s).trim().replace(/[\u064B-\u0652]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/^ال/,'');
const save=r=>db.prepare('INSERT OR REPLACE INTO rooms VALUES(?,?,?)').run(r.code,JSON.stringify({code:r.code,host:r.host,players:r.players,phase:'lobby'}),Date.now());

function sync(r){
 const g=r.g,base={code:r.code,phase:r.phase,players:r.players.map(({id,name,avatar,score,on})=>({id,name,avatar,score,on})),
  game:g&&GAMES[g.i][0],round:g&&g.n,rounds:g&&g.rounds,left:g&&Math.max(0,g.ends-Date.now())};
 io.to(r.code+':tv').emit('state',{...base,view:g&&g.tv,strokes:g&&g.strokes});
 for(const p of r.players)io.to(r.code+':'+p.id).emit('state',{...base,me:p.id,view:g&&g.views[p.id],done:g&&p.id in g.ans});
}
function timer(r,sec,fn){clearTimeout(r.t);r.g.ends=Date.now()+sec*1000;r.t=setTimeout(()=>{fn(r);sync(r)},sec*1000)}

function start(r){
 const g=r.g,[name,type,data]=GAMES[g.i],ids=r.players.filter(p=>p.on).map(p=>p.id);
 if(ids.length<2){r.phase='lobby';r.g=null;return}
 Object.assign(g,{type,ids,ans:{},views:{},strokes:[],n:g.n+1,key:null,special:null,actor:null,stage:'play'});
 r.phase='play';let tv={title:name},v={},sec=30;
 const all=x=>ids.forEach(id=>g.views[id]={...x}),others=id=>ids.filter(i=>i!==id);
 const item=a=>a[(g.offset+g.n)%a.length];
 if(['quiz','poll','type'].includes(type)){const [text,...o]=item(data);g.key=o[0];tv.text=text;v={text,input:type==='type'?'text':'choice',options:type==='type'?null:mix(o)};tv.options=v.options}
 else if(type==='math'){const a=randomInt(3,30),b=randomInt(3,13);g.key=String(a*b);tv.text=`${a} × ${b} = ؟`;v={text:tv.text,input:'text'}}
 else if(type==='scramble'){g.key=item(data.split(';'));tv.text=mix(g.key).join(' ');v={text:'رتّب: '+tv.text,input:'text'}}
 else if(type==='memory'){g.key=Array.from({length:3+g.n},()=>randomInt(10)).join('');tv.text='احفظ: '+g.key;v={text:'انظر إلى التلفاز واحفظ الرقم'};
  all(v);g.tv=tv;return timer(r,5,r=>{g.tv={title:name,text:'اكتب الرقم'};all({text:'اكتب الرقم',input:'text'});timer(r,20,end)})}
 else if(type==='number'){g.key=randomInt(1,101);v={text:'خمّن رقماً من 1 إلى 100 (الأقرب يفوز)',input:'text'}}
 else if(type==='tap'){sec=10;v={text:'اضغط بأسرع ما يمكن!',input:'tap'}}
 else if(type==='rps')v={text:'اختر',input:'choice',options:['حجر','ورقة','مقص']};
 else if(type==='words'){g.key=item(data.split(';'));sec=25;v={text:`أطول كلمة تبدأ بحرف (${g.key}) ولا يكررها غيرك`,input:'text'}}
 else if(type==='write'){sec=45;v={text:item(data.split(';')),input:'text'}}
 if(v.text&&!tv.text)tv.text=v.text;
 all(v);
 if(['draw','act','whoami'].includes(type)){
  g.actor=ids[g.n%ids.length];g.key=item(data.split(';'));sec=type==='draw'?75:60;
  const who=r.players.find(p=>p.id===g.actor).name;
  tv.text=type==='whoami'?`${who} يخمّن من هو. أعطوه تلميحات!`:`دور ${who}`;
  if(type==='whoami'){all({text:'لمّح دون أن تقول: '+g.key});g.views[g.actor]={text:'من أنت؟',input:'guess'}}
  else{all({text:'خمّن!',input:'guess'});g.views[g.actor]={text:(type==='draw'?'ارسم: ':'مثّل: ')+g.key,input:type==='draw'?'draw':null}}
 }
 if(type==='secret'){
  const [list,role]=data.split('|'),item2=pick(list.split(';'));g.special=pick(ids);g.stage='talk';sec=90;
  const [a,b]=item2.split('~');
  all({text:a});g.views[g.special]={text:b||`أنت ${role}! تظاهر بأنك تعرف السر`};
  tv.text='ناقشوا بالدور دون كشف سركم، ثم صوّتوا على الدخيل';
 }
 if(type==='night'){
  const [bad,good,action]=data.split('|');g.special=pick(ids);g.stage='night';sec=30;
  all({text:`أنت ${good}. انتظر...`});
  g.views[g.special]={text:`أنت ${bad}. ${action}`,input:'choice',people:others(g.special)};
  tv.text='حلّ الليل...';
 }
 g.tv=tv;timer(r,sec,next);
}
function vote(r,text,ids,sec=30){
 const g=r.g;g.stage='vote';g.ans={};g.tv={...g.tv,text};
 for(const id of g.ids)g.views[id]={text,input:'choice',people:ids.filter(i=>i!==id)};
 timer(r,sec,end);
}
function next(r){
 const g=r.g;
 if(g.stage==='talk')return vote(r,'من هو الدخيل؟',g.ids);
 if(g.stage==='night'){
  const t=g.ans[g.special];g.target=t;const name=r.players.find(p=>p.id===t)?.name;
  const detective=GAMES[g.i][0]==='المحقق';
  vote(r,detective?'من هو المحقق؟':name?`خرج ${name}. من الفاعل؟`:'مرّ الليل بسلام. من الفاعل؟',g.ids,60);
  if(detective){const bad=g.ids.find(i=>i!==g.special&&i===t);if(bad)g.views[g.special].text='تأكدت من '+name+'. ضلّل الآخرين وصوّت'}
  else if(t)delete g.views[t].input;
  return;
 }
 if(g.type==='write'&&g.stage==='play'){
  g.texts={...g.ans};if(!Object.keys(g.texts).length)return end(r);
  vote(r,'صوّت لأفضل إجابة',Object.keys(g.texts));
  for(const v of Object.values(g.views))v.labels=g.texts;
  g.tv.options=Object.values(g.texts);return;
 }
 end(r);
}
function end(r){
 clearTimeout(r.t);const g=r.g,pts={},add=(id,n)=>pts[id]=(pts[id]||0)+n,A=Object.entries(g.ans),name=id=>r.players.find(p=>p.id===id)?.name||'—';
 let msg=g.key!=null?'الإجابة: '+g.key:'';
 if(['quiz','type','math','scramble','memory'].includes(g.type))A.filter(([,a])=>norm(a)===norm(g.key)).forEach(([id],i)=>add(id,Math.max(500,1000-i*100)));
 if(g.type==='poll'){const c={};A.forEach(([,a])=>c[a]=(c[a]||0)+1);const m=Math.max(...Object.values(c));A.filter(([,a])=>c[a]===m).forEach(([id])=>add(id,500));msg='نقاط للأغلبية'}
 if(g.type==='number'){const d=Math.min(...A.map(([,a])=>Math.abs(a-g.key)));A.filter(([,a])=>Math.abs(a-g.key)===d).forEach(([id])=>add(id,1000))}
 if(g.type==='tap')A.forEach(([id,a])=>add(id,a*10));
 if(g.type==='rps'){const beats={حجر:'مقص',ورقة:'حجر',مقص:'ورقة'};A.forEach(([id,a])=>add(id,A.filter(([,b])=>beats[a]===b).length*300));msg=A.map(([id,a])=>name(id)+': '+a).join('، ')}
 if(g.type==='words'){A.filter(([,a])=>a.startsWith(g.key)&&a.length>1&&A.filter(([,b])=>norm(b)===norm(a)).length===1).forEach(([id,a])=>add(id,a.length*100));msg=A.map(([id,a])=>name(id)+': '+a).join('، ')}
 if(g.type==='write'){A.forEach(([,t])=>g.texts?.[t]&&add(t,400));msg='النقاط حسب الأصوات'}
 if(['secret','night'].includes(g.type)){
  const right=A.filter(([id,a])=>id!==g.special&&a===g.special);right.forEach(([id])=>add(id,500));
  const caught=right.length>(g.ids.length-1)/2;if(!caught)add(g.special,1000);
  msg=`الدخيل هو ${name(g.special)} — ${caught?'انكشف!':'نجا!'}`;
 }
 for(const p of r.players)p.score+=pts[p.id]||0;
 r.phase=g.n>=g.rounds?'final':'results';g.tv={title:GAMES[g.i][0],text:msg};g.views=Object.fromEntries(r.players.map(p=>[p.id,{text:msg}]));g.ends=0;save(r);
}

io.on('connection',s=>{
 let r,pid,host=false;
 const on=(e,f)=>s.on(e,async(d,cb)=>{try{await f(d||{},typeof cb==='function'?cb:()=>{})}catch(x){console.error(x)}});
 on('host',async(d,cb)=>{
  r=rooms.get(d.code);
  if(!r||r.host!==d.token){let code;do code=String(randomInt(100000,1000000));while(rooms.has(code));r={code,host:randomUUID(),players:[],phase:'lobby'};rooms.set(code,r);save(r)}
  host=true;s.join(r.code+':tv');
  const url=`${process.env.PUBLIC_URL||d.origin}/?join=${r.code}`;
  cb({code:r.code,token:r.host,url,qr:await QR.toDataURL(url,{width:360,margin:1}),games:GAMES.map(g=>g[0])});sync(r);
 });
 on('join',(d,cb)=>{
  const room=rooms.get(String(d.code));if(!room)return cb({error:'لا توجد غرفة بهذا الرمز'});
  let p=room.players.find(p=>p.token===d.token);
  if(!p){
   const name=String(d.name||'').trim().slice(0,16);
   if(!name)return cb({error:'اكتب اسمك'});if(room.players.length>=10)return cb({error:'الغرفة ممتلئة'});
   p={id:randomUUID().slice(0,8),token:randomUUID(),name,avatar:String(d.avatar).slice(0,4),score:0};room.players.push(p);
  }
  r=room;pid=p.id;p.on=true;s.join(r.code+':'+pid);save(r);cb({token:p.token,code:r.code});sync(r);
 });
 on('start',d=>{
  if(!host||!['lobby','final'].includes(r.phase)||!GAMES[d.game]||r.players.filter(p=>p.on).length<2)return;
  r.players.forEach(p=>p.score=0);r.g={i:+d.game,n:0,rounds:Math.min(10,Math.max(1,+d.rounds||3)),offset:randomInt(100)};start(r);sync(r);
 });
 on('next',()=>{if(!host||!r.g)return;if(r.phase==='results')start(r);else if(r.phase==='play'&&r.g.type!=='memory')next(r);sync(r)});
 on('lobby',()=>{if(!host)return;clearTimeout(r.t);r.phase='lobby';r.g=null;sync(r)});
 on('answer',d=>{
  const g=r?.g;if(!pid||r.phase!=='play'||!g.ids.includes(pid))return;
  const v=g.views[pid],a=String(d.a).slice(0,80);
  if(v.input==='guess'){if(norm(a)===norm(g.key)){const me=r.players.find(p=>p.id===pid);me.score+=800;const actor=r.players.find(p=>p.id===g.actor);if(actor&&actor!==me)actor.score+=500;end(r);sync(r)}return}
  if(v.input==='tap'){g.ans[pid]=Math.min(150,(g.ans[pid]||0)+1);return}
  if(!['text','choice'].includes(v.input)||pid in g.ans)return;
  if(v.people&&!v.people.includes(a))return;
  if(v.options&&!v.options.includes(a))return;
  g.ans[pid]=a;
  const need=g.stage==='night'?[g.special]:g.ids.filter(i=>g.views[i].input);
  if(need.every(i=>i in g.ans))next(r);
  sync(r);
 });
 on('draw',d=>{const g=r?.g;if(!g||r.phase!=='play'||g.type!=='draw'||pid!==g.actor||g.strokes.length>3000)return;const l=d.l.slice(0,4).map(Number);g.strokes.push(l);io.to(r.code+':tv').emit('line',l)});
 on('leave',()=>{if(!pid)return;r.players=r.players.filter(p=>p.id!==pid);s.leave(r.code+':'+pid);pid=null;save(r);sync(r)});
 s.on('disconnect',()=>{const p=r?.players.find(p=>p.id===pid);if(p){p.on=!!io.sockets.adapter.rooms.get(r.code+':'+pid);sync(r)}});
});
srv.listen(process.env.PORT||3000,()=>console.log('PARTY HUB: http://localhost:'+(process.env.PORT||3000)));
