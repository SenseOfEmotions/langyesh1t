const loadImage=async src=>{const img=new Image();img.src=src;await img.decode();return img};
const loaded=async obj=>Object.fromEntries(await Promise.all(Object.entries(obj||{}).map(async ([key,src])=>[key,await loadImage(src)])));
const ready=(async()=>{
  const images=await loaded(JOB.images);
  for(const [k,img] of Object.entries(await loaded(JOB.proofs)))Studio.cache.set(k,img);
  await document.fonts.ready;
  const draw=makeDesign(Studio,images,JOB);
  window.renderCover=(ratio,scale=JOB.scale,params={})=>{
    const [W,H]=JOB.sizes[ratio], c=Studio.plate(W,H,scale,true);
    draw({c,W,H,ratio,scale,copy:params.copy||JOB.copy,fx:params.fx||JOB.effects,layout:params.layout||{},polish:params.polish??true});
    return c.canvas;
  };
})();

const ui=id=>document.getElementById(id), ratios=Object.keys(JOB.sizes);
let ratio=ratios[0],state,painting,delay,dirty=false;
const defaults={dx:0,dy:0,zoom:1,angle:0};
function fresh(){
 return {id:JOB.name,copy:{...JOB.copy},fx:{...JOB.effects},polish:true,
    views:Object.fromEntries(ratios.map(r=>[r,Object.fromEntries(JOB.layers.map(k=>[k,{...defaults}]))]))};
}
function notify(text){ui('notice').textContent=text}
function params(){return {...state,layout:state.views[ratio]}}
function show(){
 clearTimeout(delay);
 const [w,h]=JOB.sizes[ratio];
 for(let el of ui('ratios').children)el.setAttribute('aria-pressed',String(ratio===el.textContent));
 ui('final').setAttribute('aria-pressed',String(state.polish));ui('base').setAttribute('aria-pressed',String(!state.polish));
 const can=window.renderCover(ratio,Math.min(1,JOB.scale),params());
 ui('stage').replaceChildren(can);
 ui('size').textContent=Math.round(w*JOB.scale)+' × '+Math.round(h*JOB.scale)+' px';
 ui('hint').textContent='拖动画面可移动所选图层。只调整当前 '+ratio+' 画幅。';
 notify('');
}
function change(){
 dirty=true; clearTimeout(delay);delay=setTimeout(show,90);
}
const fields=[['dx','水平',-450,450,1],['dy','垂直',-450,450,1],['zoom','缩放',.4,1.8,.01],['angle','旋转',-30,30,1]];
function slider(container,obj,key,title,min,max,step,effect=false){
 const label=document.createElement('label');label.textContent=title;label.className='range';
 const el=document.createElement('input'),out=document.createElement('output');
 Object.assign(el,{type:'range',min,max,step,value:obj[key]});el.setAttribute('aria-label',title);
 const value=()=>out.textContent=(step<1?Math.round(Number(el.value)*100)+'%':el.value+(key==='angle'?'°':''));
 value();el.oninput=()=>{obj[key]=+el.value;if(effect)state.polish=true;value();change()};
 label.append(el,out);ui(container).append(label);
}
function sliders(){
 ui('layout').replaceChildren();
 for(const f of fields)slider('layout',state.views[ratio][ui('which').value],...f);
}
function rebuild(){
 ui('words').replaceChildren();ui('fx').replaceChildren();
 for(const key of Object.keys(JOB.copy)){
   const label=document.createElement('label');label.textContent=key;
   const input=document.createElement('input');input.type='text';input.value=state.copy[key];
   input.maxLength=Math.max(40,JOB.copy[key].length);input.spellcheck=false;
   input.oninput=()=>{state.copy[key]=input.value;change()};
   label.append(input);ui('words').append(label);
 }
 for(const k of Object.keys(JOB.effects))slider('fx',state.fx,k,k,0,1.5,.01,true);
 sliders();show();
}
function download(data,name){
 const a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(data);
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
async function saveImage(ext){
 if(painting)return;painting=true;ui('jpg').disabled=ui('png').disabled=true;
 try{
   show();const name=JOB.name+'_'+ratio.replace(/:/g,'x')+(state.polish?'_精修':'_基础')+'.'+ext;
   notify('正在导出…');
   const can=window.renderCover(ratio,JOB.scale,params());
   const blob=await new Promise(res=>can.toBlob(res,ext==='jpg'?'image/jpeg':'image/png',.955));
   if(!blob)throw Error('图片编码失败');
   download(blob,name);notify('已生成 '+ext.toUpperCase());
 }catch(e){notify('导出失败 '+e.message)}
 finally{ui('jpg').disabled=ui('png').disabled=painting=false}
}
function readParams(raw){
 const d=fresh();
 if(raw.id!==JOB.name||typeof raw.polish!=='boolean')throw Error('参数与工程不匹配');
 d.polish=raw.polish;
 const num=(x,a,b)=>{if(!Number.isFinite(x)||x<a||x>b)throw Error('数值超出范围');return x};
 for(const k of Object.keys(d.copy)){
   if(typeof raw.copy[k]!=='string'||raw.copy[k].length>Math.max(40,JOB.copy[k].length))throw Error('请检查文字内容');
   d.copy[k]=raw.copy[k];
 }
 for(const k of Object.keys(d.fx))d.fx[k]=num(raw.fx[k],0,1.5);
 for(const r of ratios)for(const k of JOB.layers)for(const [key,,min,max] of fields)
   d.views[r][k][key]=num(raw.views[r][k][key],min,max);
 return d;
}
ready.then(()=>{
 document.title=ui('name').textContent=JOB.name+' · 封面工作稿';
 state=fresh();
 for(const r of ratios){
    const b=document.createElement('button');b.textContent=r;
    b.onclick=()=>{ratio=r;sliders();show()};ui('ratios').append(b);
 }
 ui('final').onclick=()=>{state.polish=true;show()};
 ui('base').onclick=()=>{state.polish=false;show()};
 for(const id of JOB.layers)ui('which').add(new Option(id,id));
 ui('which').onchange=sliders;
 if(Studio.cache.size)ui('fonts').textContent='已内嵌定稿字样。修改文字时优先用本机同款字体，缺字时由浏览器替换。';
 ui('center').onclick=()=>{
   state.views[ratio][ui('which').value]={...defaults};
   dirty=true;sliders();show();
 };
 let drag=null, raf;
 const stage=ui('stage');
 stage.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||e.target.tagName!=='CANVAS')return;
   const bounds=e.target.getBoundingClientRect(), target=state.views[ratio][ui('which').value];
   drag={target,x:e.clientX,y:e.clientY,dx:target.dx,dy:target.dy,id:e.pointerId,scale:JOB.sizes[ratio][0]/bounds.width};
   stage.setPointerCapture(e.pointerId);stage.classList.add('moving');
 });
 stage.addEventListener('pointermove',e=>{
   if(!drag||drag.id!==e.pointerId)return;
   const {target,x,y,dx,dy,scale}=drag;
   target.dx=Studio.clamp(Math.round(dx+(e.clientX-x)*scale),-450,450);
   target.dy=Studio.clamp(Math.round(dy+(e.clientY-y)*scale),-450,450);
   dirty=true;
   if(!raf)raf=requestAnimationFrame(()=>{raf=null;sliders();show()});
 });
 stage.addEventListener('lostpointercapture',e=>{
   if(drag&&e.pointerId===drag.id){drag=null;stage.classList.remove('moving')}
 });
 for(const ext of ['jpg','png']){ui(ext).disabled=false;ui(ext).onclick=()=>saveImage(ext)}
 ui('save').onclick=()=>{download(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),JOB.name+'_封面参数.json');dirty=false;notify('参数已生成')};
 ui('open').onclick=()=>ui('file').click();
 ui('file').onchange=async e=>{
   const f=e.target.files[0];if(!f)return;e.target.value='';
   try{
     if(f.size>1e6)throw Error('文件过大');
     const next=readParams(JSON.parse(await f.text()));
     if(dirty&&!confirm('载入参数将替换当前未保存的修改，继续吗？'))return;
     state=next;dirty=false;rebuild();notify('已载入');
   }catch(err){notify('载入失败，请选择本工程的参数')}
 };
 ui('reset').onclick=()=>{if(!dirty||confirm('要放弃修改并恢复原稿吗？')){state=fresh();dirty=false;rebuild()}};
 rebuild();
}).catch(err=>{ui('stage').textContent='载入失败 '+err.message;console.error(err)});
