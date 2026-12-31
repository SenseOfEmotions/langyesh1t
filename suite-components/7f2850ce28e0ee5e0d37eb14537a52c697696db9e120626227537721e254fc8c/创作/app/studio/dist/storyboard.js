'use strict';
function editReferenceRange(m,done,draft=p){
 const saved=draft.bodyReferenceCuts?.[m.id]||{};
 modal('对标片段 · '+m.name,'<form id="referenceCut"><video class="viewer" controls preload="metadata"></video><div class="shot-times"><label>开始（秒）<input name="start" type="number" step="any" min="0"></label><label>结束（秒）<input name="end" type="number" step="any" min="0"></label></div><label>想学它哪一点？<textarea maxlength="400" name="note" placeholder="例如：右侧地图先出现，金线跟着口播走。"></textarea></label><div class="formfooter"><button type="button" class="small" id="wholeRef">恢复整条</button><button class="primary">保存片段</button></div></form>');
 const f=$('#referenceCut'),v=f.querySelector('video'),a=f.elements.start,b=f.elements.end,n=f.elements.note;
 if(draft!==p)n.placeholder='例如，只学这段的切点和音乐起伏，保留我自己的游戏原声。';
 for(const [field,title] of [[a,'用当前画面作起点'],[b,'用当前画面作终点']]){
   const button=document.createElement('button');button.type='button';button.className='textbtn';
   button.textContent=title;button.onclick=()=>field.value=Math.min(m.seconds,v.currentTime).toFixed(3);
   field.after(button);
 }
 a.value=saved.start??0;b.value=saved.end??m.seconds;n.value=saved.note||'';v.src='/api/clip/'+m.id;
 v.onloadedmetadata=()=>{v.currentTime=Number(a.value)||0};
 a.onchange=()=>{if(a.value!=='')v.currentTime=Number(a.value)};
 v.onplay=()=>{if(v.currentTime<Number(a.value)||v.currentTime>=Number(b.value))v.currentTime=Number(a.value)||0};
 v.ontimeupdate=()=>{if(!v.paused&&v.currentTime>=Number(b.value))v.pause()};
 $('#wholeRef').onclick=()=>{a.value=0;b.value=m.seconds;v.currentTime=0};
 f.onsubmit=ev=>{ev.preventDefault();const start=a.valueAsNumber,end=b.valueAsNumber;
  if(!(start>=0&&end>start&&end<=m.seconds+.001))return toast('请检查起止秒数，片长 '+m.seconds+' 秒。');
  (draft.bodyReferenceCuts||={})[m.id]={start,end,note:n.value.trim()};
  if(draft===p)persist();else saveHighlightDraft();close();done()
 }
}
async function showMapLibrary(){
 const maps=await api('/api/maps');
 modal('地图素材库','<div id="savedMaps" class="map-grid"></div><form id="addMap"><h3>添加地图</h3><label>地图名<input name="name" required maxlength="80"></label><div class="shot-times"><label>地图图片<input name="terrain" type="file" accept="image/png,image/jpeg,image/webp" required></label><label>高度图（可选）<input name="height" type="file" accept="image/png,image/jpeg,image/webp"></label></div><div class="formfooter"><button class="primary">存入并用于本片</button></div></form>');
 const current=p.bodyMap||maps[0]?.id;
 const grid=$('#savedMaps');
 for(const m of maps){
  const b=document.createElement('button');b.type='button';b.className='map-tile';b.setAttribute('aria-pressed',String(m.id===current));
  const img=document.createElement('img');img.src='/api/map-picture/'+encodeURIComponent(m.id);img.alt='';
  const name=document.createElement('strong');name.textContent=m.name;
  const info=document.createElement('small');info.textContent=(m.id===current?'本片使用 · ':'')+(m.height?'含高度图':'平面图');
  b.append(img,name,info);grid.append(b);b.onclick=()=>{p.bodyMap=m.id;persist();close();toast('本片使用「'+m.name+'」')}
 }
 const form=$('#addMap');form.onsubmit=async ev=>{ev.preventDefault();const b=form.querySelector('button');b.disabled=true;
  try{const result=await api('/api/maps',undefined,{method:'POST',body:new FormData(form)});p.bodyMap=result.id;persist();await showMapLibrary();toast('地图已存入创作台。')}
  catch(err){toast(err.message)}finally{b.disabled=false}
 }
}
function shotEditor(plan){
 const chapters=plan.chapters.filter(c=>c.type==='正文动效');
 if(!chapters.length||p.engine==='local')return ()=>true;
 const box=document.createElement('section');box.className='shot-editor';
 box.innerHTML='<h3>指定某一镜</h3><div class="shot-tools"><button class="small add-shot" type="button">＋ 添加分镜</button></div><div class="shot-list"></div><output aria-live="polite"></output>';
 const anchor=$('#planBack').parentElement;anchor.before(box);
 const list=box.querySelector('.shot-list'),hint=box.querySelector('output');
 const fail=message=>{hint.textContent=message;return false};
 function save(){
  const rows=[];
  for(const row of list.children){
   const [a,b,n]=row.querySelectorAll('input,textarea');const start=a.valueAsNumber,end=b.valueAsNumber,note=n.value.trim();
   if(!chapters.some(c=>start>=c.start-.001&&end<=c.end+.001&&start<end))return fail('起止秒数必须落在同一段正文内。');
   if(!note)return fail('请写下这一镜希望看到的变化。');
   rows.push({start,end,note})
  }
  rows.sort((a,b)=>a.start-b.start);
  if(rows.some((r,i)=>i>0&&rows[i-1].end>r.start))return fail('有两镜的时间重叠了，请调整起止秒数。');
  p.bodyShots=rows;persist();hint.textContent=rows.length?'已保存 '+rows.length+' 镜。':'';return true
 }
 function add(r={}){
  const row=document.createElement('div');row.className='shot-row';
  row.innerHTML='<div class="shot-times"><label>开始（秒）<input type="number" step="any" min="0"></label><label>结束（秒）<input type="number" step="any" min="0"></label><button type="button" class="textbtn remove-shot">移除</button></div><label>画面要求<textarea maxlength="500" placeholder="例如：说到快速转线时亮出地图路线，说到看一手时切回实机。"></textarea></label>';
  const [a,b,n]=row.querySelectorAll('input,textarea');a.value=r.start??chapters[0].start;b.value=r.end??Math.min(chapters[0].end,Number(a.value)+4);n.value=r.note||'';
  row.oninput=save;row.querySelector('.remove-shot').onclick=()=>{row.remove();save()};list.append(row);
  if(plan.canSample){
   const btn=document.createElement('button');btn.type='button';btn.className='small';btn.textContent='只做这一镜的小样';row.append(btn);
   btn.onclick=async()=>{if(!save())return;const start=a.valueAsNumber,end=b.valueAsNumber;
    if(end-start<1||end-start>30)return fail('小样可选 1 到 30 秒。');
    btn.disabled=true;try{const req=studioRequest();Object.assign(req,{name:projectOutputName()+' · '+start+'–'+end+' 秒小样',versions:1,generateCover:false,sampleWindow:{start,end}});
     close();await studioChat.submitFilms([req])
    }catch(err){toast(err.message)}finally{btn.disabled=false}
   }
  }
  return n
 }
 for(const r of p.bodyShots||[])add(r);
 box.querySelector('.add-shot').onclick=()=>add().focus();
 if(plan.spoken?.length){
  const s=document.createElement('select');s.setAttribute('aria-label','按口播定位分镜');s.add(new Option('按口播定位…',''));
  plan.spoken.forEach((line,i)=>s.add(new Option(line.start.toFixed(2)+' 秒 · '+line.text,String(i))));
  s.onchange=()=>{if(s.value==='')return;const line=plan.spoken[Number(s.value)];add({start:line.start,end:line.end}).focus();s.value=''};
  box.querySelector('.shot-tools').append(s)
 }
 return save
}
