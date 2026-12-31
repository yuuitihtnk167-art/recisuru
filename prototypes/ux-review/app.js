// Standalone usability model. Nothing leaves memory.
const app=document.querySelector('#app')
const icons={
 camera:'M2 7h5l2-3h6l2 3h5v13H2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 list:'M5 3h14v18l-4-2-3 2-3-2-4 2z M9 8h6M9 13h6',
 photo:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4 M15 8h1',
 cloud:'M7 18a5 5 0 1 1-1-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8 M12 21V11m-4 4 4-4 4 4',
 gear:'M3 6h6m4 0h8M3 18h9m4 0h5M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M16 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 home:'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
 back:'M14 5l-7 7 7 7',next:'M9 5l7 7-7 7',
 bin:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
 zoom:'M16 16l6 6M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M6 10h8M10 6v8',
 restore:'M3 5v6h6M3 11a9 9 0 1 1 2 7'
}
const icon=k=>k?'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[k]+'"/></svg>':''
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const btn=(act,label,cls='',i='')=>'<button data-a="'+act+'" class="'+cls+'">'+icon(i)+'<span>'+label+'</span></button>'
const mainBtn=(a,l,i)=>btn(a,l,'primary',i)
const menu=(a,l,i,s='')=>btn(a,l+(s?'<small>'+s+'</small>':''),'menu',i).replace('</button>',icon('next')+'</button>')
const row=(...args)=>'<div class="row equal">'+args.join('')+'</div>'
const card=(...args)=>'<section class="panel stack">'+args.join('')+'</section>'
const sub=t=>'<p class="sub">'+t+'</p>'
const warn=t=>'<p class="warning">'+t+'</p>'
const good=t=>'<p class="notice" role="status">'+t+'</p>'
const hero=`<div class="hero" aria-hidden="true"><svg viewBox="0 0 360 200" fill="none">
<circle cx="183" cy="115" r="100" fill="#eaf6ff"/><g transform="rotate(13 200 100)">
<rect x="162" y="38" width="115" height="167" rx="6" fill="#5587bc" opacity=".25"/>
<path fill="white" d="M150 30h118v155l-10-7-10 7-10-7-10 7-10-7-10 7-10-7-10 7-10-7-10 7-8-7-10 7z"/>
<path d="M190 53h38M169 89h39m19 0h23m-81 19h30m28 0h23m-81 19h47m11 0h23" stroke="#527494" stroke-width="6" stroke-linecap="round"/>
<path d="M166 69h86m-86 75h86" stroke="#7fa1c3" stroke-dasharray="5 3" stroke-width="3"/></g>
<g transform="rotate(-10 125 116)"><rect x="66" y="79" width="120" height="88" rx="19" fill="#123966"/><path d="M97 82l9-16h40l9 16" fill="#123966"/><rect x="66" y="86" width="120" height="72" rx="15" fill="#1264c9"/><circle cx="126" cy="122" r="32" fill="white"/><circle cx="126" cy="122" r="24" fill="#123966"/><circle cx="126" cy="122" r="15" fill="#3482dd"/><circle cx="133" cy="115" r="6" fill="white"/><rect x="78" y="97" width="14" height="8" rx="3" fill="#ffe197"/></g>
<path d="M67 25v32M51 41h32m210 86v22m-11-11h22" stroke="white" stroke-width="6" stroke-linecap="round"/></svg></div>`
function date(days=0){const d=new Date();d.setDate(d.getDate()-days);return d.toLocaleDateString('sv-SE')}
const yen=n=>n===null?'金額未入力':'¥'+Number(n).toLocaleString('ja-JP')
let seq=0
function sample(name,price,age,category,long=false){
 return {id:++seq,name,price,category,long,day:date(age),saved:date(age),note:'',tone:'標準',source:'撮影',image:name,printed:price,stamp:date(age)}
}
let records=[sample('みどり青果店',1280,0,'食費'),sample('こむぎベーカリー',860,1,'食費'),sample('青空スーパー',3240,1,'食費',true),sample('さくら薬局',1540,2,'日用品'),sample('港町喫茶',680,3,'外食'),sample('まちの書店',1760,4,'趣味'),sample('日和ストア',2780,6,'日用品',true),sample('森の花屋',990,8,'その他')]
const active=()=>records.filter(r=>!r.deleted)
const trash=()=>records.filter(r=>r.deleted)
let archives=[{name:'見本のバックアップ',rows:[sample('朝市マルシェ',2140,7,'食費'),{...records[1]},{...records[2],note:'週末の買い物'}]}]
function ticket(r,original=false){
 const n=r.long?27:4,h=230+n*26,items=['天然酵母パン','ミルク','りんご','野菜セット','お茶','コーヒー']
 const contrast=original?'標準':r.tone
 return `<svg class="ticket" viewBox="0 0 300 ${h}" role="img" aria-label="${esc(r.image)}の見本レシート" style="filter:${contrast==='くっきり'?'contrast(1.8)':contrast==='明るく'?'brightness(1.18)':'none'}">
 <rect width="300" height="${h}" fill="#f4f1e9"/><g fill="#35383a" font-family="monospace" font-size="15">
 <text x="150" y="40" font-weight="bold" font-size="21" text-anchor="middle">${esc(r.image)}</text>
 <text x="150" y="71" text-anchor="middle">${r.stamp}　 12:30</text>
 <path stroke="#555" stroke-dasharray="5 3" d="M20 90H280M20 ${h-120}H280"/>
 ${Array.from({length:n},(_,i)=>'<text x="24" y="'+(113+i*26)+'">'+items[i%6]+'</text><text x="275" text-anchor="end" y="'+(113+i*26)+'">'+yen(Math.floor(r.printed/n)+(i<r.printed%n?1:0))+'</text>').join('')}
 <text x="24" y="${h-84}" font-size="21">合計</text><text x="275" y="${h-84}" text-anchor="end" font-weight="bold" font-size="21">${yen(r.printed)}</text>
 <path stroke="#35383a" stroke-width="28" stroke-dasharray="2 4 5 2 3 2 1 4" d="M66 ${h-49}h168"/>
 <text x="150" y="${h-10}" text-anchor="middle" font-size="13">見本</text></g></svg>`
}
function summary(r){return '<b>'+esc(r.name||'店舗名未入力')+'</b><small>'+ (r.day||'購入日未入力') +'　'+esc(r.category)+(r.long?' · 長尺':'')+'</small>'}
function item(r,a,saved=false){return '<button class="menu item'+(saved?' saved':'')+'" data-a="'+a+'"><span class="thumb">'+ticket(r)+'</span><span>'+(saved?'<strong role="status">保存しました</strong>':'')+summary(r)+(r.deleted?'<small>削除 '+r.deleted+'</small>':'')+'</span><b class="price">'+yen(r.price)+'</b></button>'}
const identity=r=>card(summary(r),'<b>'+yen(r.price)+'</b>')
let stack=[{page:'home'}],busy=false,timer,flash='',mode='system',draft,source,selected,choices={},zoom=2,sort='保存が新しい順',filter='',currentArchive
const topPage=()=>stack.at(-1)
const cur=()=>records.find(r=>r.id===selected)
const originIndex=p=>stack.findLastIndex(x=>x.page===p)
const savePosition=()=>{topPage().scroll=document.querySelector('main')?.scrollTop||0}
history.scrollRestoration='manual'
history.replaceState({level:0},'')
function push(page,extra={}){
 savePosition()
 history.pushState({level:stack.length},'')
 stack.push({page,...extra})
 draw()
}
let after
function jump(index,callback){
 if(index===stack.length-1){callback?.();return}
 busy=true;after=callback;history.go(index-stack.length+1)
}
let returning, pendingExit
function askLeave(index){
 const stop=topPage().page==='working'
 pendingExit={index,stop}
 const dialog=document.createElement('dialog')
 dialog.setAttribute('aria-labelledby','question')
 dialog.innerHTML='<div class="stack"><h2 id="question">'+(stop?'処理を中止しますか？':'変更を破棄しますか？')+'</h2>'+sub(stop?'完了していない処理を取り消します。':'保存していない内容は失われます。')+mainBtn('resume',stop?'処理を続ける':'続ける')+btn('discard',stop?'中止する':'破棄して戻る','danger')+'</div>'
 dialog.onclose=()=>{dialog.remove();pendingExit=null}
 app.append(dialog);dialog.showModal()
}
function guarded(index){return stack.slice(index+1).some(s=>s.dirty||s.page==='working')}
function leave(index){if(guarded(index))askLeave(index);else jump(index)}
window.addEventListener('popstate',e=>{
 const index=e.state?.level
 if(!Number.isInteger(index))return
 if(returning){const cb=returning;returning=null;busy=false;cb();return}
 if(index>=stack.length){history.go(stack.length-1-index);return}
 if(!busy&&guarded(index)){
   busy=true
   const dialog=app.querySelector('dialog')
   returning=()=>dialog?dialog.close():askLeave(index)
   history.go(stack.length-1-index);return
 }
 stack.length=index+1
 const cb=after;after=null;busy=false
 draw();cb?.()
})
function finish(index,message,cb){
 clearTimeout(timer)
 jump(index,()=>{flash=message;cb?cb():draw()})
}
function work(task){
 push('working',{task})
 let t=0
 timer=setInterval(()=>{
   if(busy||pendingExit||topPage().page!=='working')return
   t+=10;document.querySelector('progress').value=t
   if(t<100)return
   clearInterval(timer)
   if(task==='create'){
    archives.unshift({name:'今回のバックアップ '+archives.length,rows:structuredClone(active())})
    finish(originIndex('backup'),'バックアップを作成しました（体験用）')
   }else if(task==='check'){
    topPage().page='contents';draw()
   }else if(task==='combine'){
    topPage().page='review';topPage().dirty=true;draw()
   }else{
    let rows=plan().filter(e=>e.status==='追加')
    rows.forEach(({r})=>records.unshift({...r,id:++seq,saved:date()}))
    finish(originIndex('backup'),rows.length+'件を追加しました（体験用）')
   }
 },240)
}
// Only the canned scenarios below. No real duplicate logic or ZIP processing.
function plan(){
 return currentArchive.rows.map((r,i)=>{
  const matches=records.filter(x=>x.id===r.id||x.image===r.image&&x.stamp===r.stamp)
  const same=matches.find(x=>!x.deleted&&['name','price','category','note','tone','day'].every(k=>r[k]===x[k]))
  const other=same||matches[0]
  return {r,i,other,status:!other?'追加':same?'保存済み':choices[i]||'あとで決める'}
 })
}
const photo=(r,original=false)=>'<button class="photo" data-a="zoom" aria-label="画像を拡大">'+ticket(r,original)+'</button>'
const select=(key,values,val)=>'<select name="'+key+'">'+values.map(v=>'<option '+(val===v?'selected':'')+'>'+v+'</option>').join('')+'</select>'
const input=(k,l,t='text')=>'<label>'+l+'<input name="'+k+'" type="'+t+'" value="'+esc(draft[k]??'')+'" maxlength="40"></label>'
// Only replace the in-memory collection after the complete candidate is ready.
function saveImage(screen){
 const editing=screen.page==='adjust'
 const existing=editing&&stack.at(-2).page==='detail'
 const candidate=editing?draft:screen.sample
 if(!candidate||(!editing&&screen.page!=='review'))return
 let saved
 try{
  const previous=records.find(x=>x.id===candidate.id)
  if(existing){
   if(!previous||previous.deleted||previous.id!==selected)throw Error()
   saved={...previous,tone:candidate.tone}
   if(previous.tone!==saved.tone)saved.previousTone=previous.tone
  }else{
   if(previous)throw Error()
   saved={...candidate,saved:date()}
  }
  const next=structuredClone(saved)
  records=existing?records.map(x=>x.id===next.id?next:x):[next,...records]
 }catch{
  screen.dirty=true
  const area=app.querySelector('main')
  if(!area.querySelector('[role=alert]'))area.insertAdjacentHTML('afterbegin',
   '<p class="warning" role="alert">保存できませんでした。編集内容は残っています。もう一度「保存する」を押してください。</p>')
  area.scrollTop=0
  return
 }
 if(!existing){filter=false;sort='保存が新しい順'}
 const index=originIndex('list')
 if(index<0)jump(0,()=>push('list',{savedId:saved.id}))
 else{
  stack[index].savedId=saved.id
  jump(index)
 }
}
function draw(){
 const s=topPage(),p=s.page,r=cur()
 let title='',content='',foot='',back='戻る',home=true
 const page=(name,html,actions='')=>{title=name;content=html;foot=actions}
 const homeBtn=btn('home','ホーム','','home')
 const decision=['confirm','move','purge','apply'].includes(p)
 if(decision){back='閉じる';home=false}
 switch(p){
 case 'home':
 page('ホーム',hero+btn('camera','レシートを撮影する','primary shoot','camera')+
 menu('list','保存したレシートを見る','list',active().length+'件')+
 menu('import','画像から取り込む','photo')+menu('backup','バックアップと復元','cloud'))
 break
 case 'settings':
 page('設定',card('<label>画面の明るさ'+select('mode',['端末に合わせる','ライト','ダーク'],mode==='dark'?'ダーク':mode==='light'?'ライト':'端末に合わせる')+'</label>',
 '<label>文字の大きさ'+select('size',['標準','大きめ','特大'],document.documentElement.style.fontSize==='200%'?'特大':document.documentElement.style.fontSize?'大きめ':'標準')+'</label>')+sub('レシートカンリスルンジャー · 操作体験版'))
 break
 case 'list':case 'trash':{
 const bin=p==='trash'
 const list=bin?trash().reverse():active().sort((a,b)=>sort==='金額が高い順'?b.price-a.price:sort==='購入日が新しい順'?b.day.localeCompare(a.day):b.saved.localeCompare(a.saved))
 const yesterday=date(1)
 const shown=filter&&!bin?list.filter(x=>x.saved===yesterday):list
 page((bin?'ゴミ箱':'保存したレシート')+' · '+shown.length+'件',
 (bin?warn('自動では削除されません。'):row(btn('yesterday',filter?'すべて表示':'昨日保存したもの'),btn('trash','ゴミ箱 '+trash().length+'件','','bin'))+'<label>並び順'+select('sort',['保存が新しい順','購入日が新しい順','金額が高い順'],sort)+'</label>'+(filter?good('昨日保存したレシート'):''))
 +(shown.length?shown.map(x=>item(x,'open:'+x.id,s.savedId===x.id)).join(''):sub(bin?'ゴミ箱は空です。':'該当するレシートはありません。')),
 bin?btn('back','一覧に戻る'):mainBtn('camera','レシートを撮影する','camera'))
 break}
 case 'detail':{
 const bin=!!r.deleted
 back=bin?'ゴミ箱へ':'一覧へ'
 page(bin?'ゴミ箱のレシート':'レシート詳細',
 (bin?warn('削除 '+r.deleted):'')+
 '<div class="row spread"><h2>'+esc(r.name||'店舗名未入力')+'</h2><b>'+yen(r.price)+'</b></div>'+sub((r.day||'購入日未入力')+' · '+esc(r.category)+(r.note?' ／ '+esc(r.note):''))+
 row(btn('original',s.original?'仕上がり画像':r.source==='撮影'?'撮影した画像':'選んだ画像'),btn('zoom','拡大','','zoom'))+photo(r,s.original)+sub('保存日 '+r.saved),
 bin?mainBtn('restore','元に戻す','restore')+btn('purge','完全に削除','danger'):btn('info','情報を編集')+btn('adjust','画像編集')+btn('move','削除','danger','bin'))
 break}
 case 'zoom':
 back='閉じる'
 page('画像の拡大','<div class="viewer"><div style="width:'+zoom*100+'%">'+ticket(s.image,s.original)+'</div></div>',btn('minus','縮小')+btn('fit','全体幅')+btn('plus','拡大'))
 break
 case 'info':
 page('レシート情報',input('name','店舗名')+input('day','購入日','date')+input('price','金額（円）','number')+'<label>カテゴリー'+select('category',['未分類','食費','外食','日用品','趣味','その他'],draft.category)+'</label>'+input('note','メモ'),mainBtn('update','変更を保存'))
 break
 case 'adjust':
 page('画像編集',row(...['標準','くっきり','明るく'].map(t=>btn('tone:'+t,t).replace('<button','<button aria-pressed="'+(draft.tone===t)+'"')))+photo(draft),mainBtn('save','保存する'))
 break
 case 'move':case 'purge':{
 const purge=p==='purge'
 page(purge?'完全に削除しますか？':'ゴミ箱に移しますか？',identity(r)+(purge?warn('画像もすべて消えます。元に戻せません。'):sub('ゴミ箱から元に戻せます。'))+btn('back','キャンセル')+btn('delete',purge?'完全に削除する':'ゴミ箱に移す',purge?'purge':'danger'))
 break}
 case 'camera':
 page(s.second?'長いレシート · 2枚目':'レシート撮影',sub(s.second?'前の画像と重ねてください':'枠に合わせてください')+'<div class="frame '+(s.second?'second':'')+'">'+ticket(s.sample)+'</div>'+sub('見本画像で撮影を体験できます。'),mainBtn('snap','撮影','camera'))
 break
 case 'import':
 page('画像から取り込む',sub('見本画像を選んでください')+recordsForImport.map((x,i)=>item(x,'pick:'+i)).join(''))
 break
 case 'review':
 page('仕上がりの確認',row(btn('back',source==='撮影'?'撮り直す':'選び直す'),btn('adjust','画像編集'))+photo(s.sample)+identity(s.sample),
 source==='撮影'&&!s.sample.long?btn('more','続きを撮る'):'' )
 foot+=mainBtn('save','保存する')
 break
 case 'backup':
 page('バックアップと復元',menu('create','バックアップを作成する','cloud','この端末のレシートをまとめる')+menu('choose','バックアップから復元する','restore','内容を確認して追加する')+sub('見本だけで体験できます。ファイルは作成されません。'))
 break
 case 'create':
 page('バックアップの作成',card('<h2>保存したレシート '+active().length+'件</h2>',sub('画像とレシート情報をまとめます。'),sub('ゴミ箱の'+trash().length+'件は含みません。')),active().length?mainBtn('make','作成する'):btn('back','戻る'))
 break
 case 'choose':
 page('バックアップを選ぶ',archives.map((x,i)=>menu('file:'+i,x.name,'list',x.rows.length+'件')).join('')+menu('error','読み込めない見本','list'))
 break
 case 'error':
 page('開けませんでした',warn('ファイルの一部が壊れています。')+sub('端末のレシートはそのままです。'),mainBtn('back','別のファイルを選ぶ'))
 break
 case 'working':
 page(({check:'内容を確認中',create:'作成中',combine:'画像を合成中',add:'追加中'})[s.task],'<progress value="0" max="100" aria-label="進み具合"></progress>'+sub('見本で処理しています。'),btn('back','中止'))
 break
 case 'contents':
 page('バックアップの内容',good(currentArchive.name+' · '+currentArchive.rows.length+'件')+currentArchive.rows.map((x,i)=>item(x,'preview:'+i)).join(''),mainBtn('plan','復元する内容を確認'))
 break
 case 'plan':{
 const rows=plan(),add=rows.filter(e=>e.status==='追加').length
 page('復元の予定',card('<h2>新しく追加するレシート '+add+'件</h2>','現在 '+active().length+'件 → 復元後 '+(active().length+add)+'件',sub('保存済み '+rows.filter(e=>e.status==='保存済み').length+'件 ／ あとで決める '+rows.filter(e=>e.status==='あとで決める').length+'件 ／ 見送り '+rows.filter(e=>e.status==='見送り').length+'件'))+
 rows.sort((a,b)=>Number(!!b.other&&!b.status.includes('保存済み'))-Number(!!a.other&&!a.status.includes('保存済み'))).map(({i,other,r,status})=>other&&status!=='保存済み'?menu('compare:'+i,other.deleted?'ゴミ箱にあります':'重複を確認','list',esc(r.name||'店舗名未入力')+' · '+status):card(summary(r),status)).join(''),
 add?mainBtn('apply',add+'件を復元する'):btn('home','ホームに戻る'))
 break}
 case 'compare':{
 const {r:x,other:y}=plan()[s.i]
 const label={name:'店名',price:'金額',category:'カテゴリー',day:'購入日',note:'メモ',tone:'仕上がり'}
 const diff=Object.keys(label).filter(k=>x[k]!==y[k])
 const side=(z,name)=>card('<h2>'+name+'</h2>',...diff.map(k=>'<b>'+label[k]+'　'+esc(z[k]??'なし')+'</b>'),item(z,'side:'+(z===x?'file':'device')))
 page('重複を確認',good('画像が同じです。'+(diff.length?diff.map(k=>label[k]).join('・')+'が違います。':''))+side(y,y.deleted?'ゴミ箱':'この端末')+side(x,'バックアップ')+sub('どちらを残しますか？')+
 btn('decision:見送り',y.deleted?'今回は追加しない':'端末の分だけ残す')+(y.deleted?sub('戻す場合は一覧のゴミ箱から操作できます。'):btn('decision:追加','両方残す'))+btn('decision:あとで決める','あとで決める'))
 break}
 case 'apply':
 page('復元しますか？',card('<h2>'+plan().filter(e=>e.status==='追加').length+'件を追加</h2>',sub('端末の内容は上書きしません。あとで決める分は追加しません。'))+btn('back','キャンセル')+mainBtn('add','復元する（体験）'))
 break
 }
 app.innerHTML='<header><nav>'+(p==='home'?'<h1>ホーム</h1>'+btn('settings','設定','','gear'):btn('back',back,'','back')+(home?homeBtn:''))+'</nav><div class="row spread">'+(p==='home'?'':'<h1>'+title+'</h1>')+'<span class="flag">体験版'+(p==='home'?' · 再読み込みでリセット':'')+'</span></div></header><main tabindex="-1">'+(flash?good(flash):'')+content+'</main>'+(foot?'<footer>'+foot+'</footer>':'')
 document.title=title+'｜レシスル体験版'
 const m=document.querySelector('main')
 m.scrollTop=s.scroll||0;flash=''
 m.focus({preventScroll:true})
 if(s.savedId){
  const saved=m.querySelector('.saved')
  saved?.scrollIntoView({block:'center'})
  if(saved?.offsetHeight>m.clientHeight)saved.scrollIntoView({block:'start'})
  delete s.savedId
 }
}
const recordsForImport=[sample('丘のパン屋',520,0,'食費'),sample('中央市場',1960,1,'食費',true)]
app.oninput=e=>{
 const {name,value}=e.target
 const s=topPage()
 if(s.page==='info'){
  draft[name]=name==='price'?(value===''?null:Number(value)):value;s.dirty=true;return
 }
 if(name==='mode'){mode=({'ライト':'light','ダーク':'dark'})[value]||'system';document.documentElement.dataset.mode=mode}
 if(name==='size')document.documentElement.style.fontSize=({'標準':'','大きめ':'130%','特大':'200%'})[value]
 if(name==='sort'){sort=value;draw()}
}
app.onclick=e=>{
 const b=e.target.closest('button')
 if(!b||busy)return
 const [a,v]=b.dataset.a.split(':'),s=topPage(),p=s.page
 if(['settings','list','trash','backup','import','create','choose','error','move','purge','apply'].includes(a)){push(a);return}
 switch(a){
 case 'home':leave(0);break
 case 'back':leave(stack.length-2);break
 case 'resume':app.querySelector('dialog').close();break
 case 'discard':{
 const {index,stop}=pendingExit
 app.querySelector('dialog').close()
 if(stack.slice(index+1).some(x=>x.page==='plan'))choices={}
 if(stop)clearInterval(timer)
 finish(index,stop?'処理を中止しました':'変更を破棄しました');break}
 case 'open':selected=+v;push('detail');break
 case 'yesterday':filter=!filter;s.scroll=0;draw();break
 case 'original':s.original=!s.original;draw();break
 case 'info':case 'adjust':
 draft={...(p==='review'?s.sample:cur())};push(a);break
 case 'tone':draft.tone=v;s.dirty=true;draw();break
 case 'update':{
 if(app.querySelector('input:invalid')||(draft.price!==null&&!Number.isSafeInteger(draft.price))){
 let msg=document.querySelector('main .warning')
 if(!msg)document.querySelector('main').insertAdjacentHTML('afterbegin',warn('購入日と金額の入力形式を確認してください。'))
 document.querySelector('main').scrollTop=0;return
 }
 Object.assign(cur(),draft,{name:draft.name.trim()})
 finish(stack.length-2,'変更しました');break}
 case 'zoom':case 'side':case 'preview':{
 const image=a==='preview'?currentArchive.rows[+v]:a==='side'?plan()[s.i][v==='file'?'r':'other']:s.sample||(p==='adjust'?draft:cur())
 zoom=a==='zoom'?2:1;push('zoom',{image,original:s.original});break}
 case 'plus':case 'minus':case 'fit':{
 const viewer=document.querySelector('.viewer')
 const prev=zoom;zoom=a==='fit'?1:Math.min(4,Math.max(1,zoom+(a==='plus'?0.5:-0.5)))
 viewer.firstChild.style.width=zoom*100+'%';viewer.scrollTop*=zoom/prev;break}
 case 'delete':case 'restore':{
 const purge=p==='purge',restore=a==='restore'
 if(purge)records=records.filter(x=>x.id!==selected)
 else cur().deleted=restore?undefined:new Date().toLocaleString('ja-JP')
 finish(originIndex(purge||restore?'trash':'list'),purge?'完全に削除しました':restore?'一覧に戻しました':'ゴミ箱に移しました')
 break}
 case 'camera':source='撮影';push('camera',{sample:sample('ひなた商店',1380,0,'未分類')});break
 case 'more':push('camera',{sample:{...s.sample,long:true},second:true});break
 case 'snap':if(s.second){work('combine');topPage().sample=s.sample}else push('review',{sample:{...s.sample},dirty:true});break
 case 'pick':source='画像';push('review',{sample:{...recordsForImport[+v],source,id:++seq,saved:date()},dirty:true});break
 case 'save':saveImage(s);break
 case 'make':work('create');break
 case 'file':currentArchive=archives[+v];choices={};work('check');break
 case 'plan':push('plan');break
 case 'compare':push('compare',{i:+v});break
 case 'decision':choices[s.i]=v;stack.at(-2).dirty=true;finish(stack.length-2,'選択を変更しました');break
 case 'add':jump(stack.length-2,()=>work('add'));break
 }
}
draw()
