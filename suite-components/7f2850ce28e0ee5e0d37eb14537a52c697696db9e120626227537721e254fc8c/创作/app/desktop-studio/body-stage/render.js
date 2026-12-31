'use strict';
// A scene is drawn over the source frame at the same presentation time.
const canvas=document.createElement('canvas'),g=canvas.getContext('2d',{alpha:false});
const plate=document.createElement('canvas'),c=plate.getContext('2d');
const clip=x=>Math.max(0,Math.min(1,x)),smooth=x=>{x=clip(x);return x*x*(3-2*x)};
const base=new URL('./',location.href);
const img=async url=>{const r=await fetch(new URL(url,base));if(!r.ok)throw Error('读取画面失败 '+r.status);return createImageBitmap(await r.blob())};
const get=async(name,type)=>{const r=await fetch(new URL(name,base));if(!r.ok)throw Error('缺少图形资源 '+name);return r[type]()};
let map,deck,assets={},config;
function label(text,x,y,size,color,font='Stage Head',maxWidth=560){
 if(!text)return;c.save();c.fillStyle=color;c.textBaseline='middle';c.font=size+'px "'+font+'","Microsoft YaHei",sans-serif';
 const width=c.measureText(text).width;
 if(width>maxWidth)c.font=Math.floor(size*maxWidth/width)+'px "'+font+'","Microsoft YaHei",sans-serif';
 c.fillText(text,x,y);c.restore()
}
function feather(right=false){
 c.save();if(right){c.translate(1280,0);c.scale(-1,1)}
 const grd=c.createLinearGradient(0,0,870,0);
 grd.addColorStop(0,'rgba(4,13,17,.92)');grd.addColorStop(.55,'rgba(5,15,19,.71)');grd.addColorStop(1,'rgba(7,14,16,0)');
 c.fillStyle=grd;c.fillRect(0,0,875,720);c.restore()
}
function fit(image,x,y,w,h){
 const k=Math.min(w/image.width,h/image.height);c.drawImage(image,x+(w-image.width*k)/2,y+(h-image.height*k)/2,image.width*k,image.height*k)
}
function drawScene(source,s,t){
 const W=canvas.width,H=canvas.height;
 g.drawImage(source,0,0,W,H);c.setTransform(W/1280,0,0,H/720,0,0);c.clearRect(0,0,1280,720);
 const layout=s.layout||{},subject=layout.subject||[],text=layout.text||[],inset=layout.inset||[];
 const hasText=Boolean(s.title||s.detail||s.kicker);
 const age=t-s.start,duration=s.end-s.start,alpha=Math.min(smooth(age/.25),smooth((s.end-t)/.28));
 if(s.kind!=='edge'){
   c.save();c.filter='blur(13px) brightness(0.34) saturate(0.56)';
   c.drawImage(source,-25,-18,1330,756);c.restore();
   const wash=c.createLinearGradient(0,0,1280,720);
   wash.addColorStop(0,'rgba(6,17,18,.69)');wash.addColorStop(.65,'rgba(10,20,23,.16)');wash.addColorStop(1,'rgba(55,38,20,.30)');
   c.fillStyle=wash;c.fillRect(0,0,1280,720)
 }else if(!s.layout||hasText)feather(text.length>0&&text[0]+text[2]/2>.5);
 if(s.pip){
   const [x,y,w]=inset.length?[inset[0]*1280,inset[1]*720,inset[2]*1280]:[80,413,400],h=w*9/16;
   c.drawImage(source,x,y,w,h);
   c.strokeStyle='rgba(216,211,180,.56)';c.lineWidth=1;c.strokeRect(x,y,w,h)
 }
 const e=smooth(age/.55);
 const [tx,ty,tw]=text.length?[text[0]*1280,text[1]*720,text[2]*1280]:[74,280,510];
 if(hasText){
   c.save();c.translate(tx-22*(1-e),ty);
   label(s.kicker,4,-70,22,'#e7bc76','Stage Body',tw);
   label(s.title,0,0,74,'#fff3dc','Stage Head',tw);
   if(s.title&&s.detail){c.fillStyle='#c8a565';c.fillRect(5,50,Math.min(tw,Math.max(2,75*e)),2)}
   label(s.detail,4,87,28,'#d6ded9','Stage Body',tw);c.restore()
 }
 const sx=subject[0]*1280,sy=subject[1]*720,sw=subject[2]*1280;
 if(s.kind==='map'){
   const cam=[subject.length?sx:895,subject.length?sy:384,(subject.length?sw:628)*(1+.022*e),-.115+.08*smooth(age/duration),.52+.06*(1-e),.22];
   c.drawImage(map.draw(cam),0,0,1280,720);
   const points=s.route.map(([u,v])=>map.point(cam,u,v,.009));trace(points,smooth((age-.22)/Math.max(.5,duration*.55)));
 }else if(s.kind==='hero'){
   const h=assets[s.asset];c.save();c.translate(34*(1-e),0);if(subject.length)fit(h,sx-sw/2,sy-sw/2,sw,sw);else fit(h,535,-18,755,755);c.restore()
 }else if(s.kind==='card'){
   const turn=smooth((age-duration*.4)/Math.max(.35,duration*.23)),back=s.back||s.asset;
   deck.begin();deck.card(s.asset,back,subject.length?sx:924,subject.length?sy:370,subject.length?sw:305,-5,23-13*e-180*turn,-5,0,1,-.3+1.7*e);c.drawImage(deck.finish(),0,0,1280,720)
 }else if(s.kind==='timer'){
   const a=smooth((age-.12)/Math.max(.4,duration*.6)),x=subject.length?sx:919,y=subject.length?sy:360,r=subject.length?sw/2:155;
   c.lineWidth=2;c.strokeStyle='#937f5b';c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.stroke();
   for(let i=0;i<60;i++){const phi=i*Math.PI/30;c.beginPath();c.moveTo(x+Math.sin(phi)*(r-6),y-Math.cos(phi)*(r-6));
    c.lineTo(x+Math.sin(phi)*(r-(i%5?12:23)),y-Math.cos(phi)*(r-(i%5?12:23)));c.stroke()}
   c.lineWidth=7;c.strokeStyle='#eec275';c.beginPath();c.arc(x,y,r+8,-Math.PI/2,-Math.PI/2+a*2*Math.PI);c.stroke();
   c.save();c.textAlign='center';label(s.value,x,y,Math.min(96,r*.7),'#fff2d4',/^[\x20-\x7e]*$/.test(s.value)?'Stage Number':'Stage Body',r*1.62);c.restore()
 }else if(s.route.length){
   trace(s.route.map(([x,y])=>[x*1280,y*720]),smooth((age-.18)/Math.max(.4,duration*.6)))
 }
 // Retain the source's burned-in lower captions on the original timeline.
 c.save();c.globalCompositeOperation='destination-out';const foot=c.createLinearGradient(0,508,0,573);
 foot.addColorStop(0,'rgba(0,0,0,0)');foot.addColorStop(1,'rgba(0,0,0,1)');c.fillStyle=foot;c.fillRect(0,508,1280,212);c.restore();
 g.save();g.globalAlpha=alpha;g.drawImage(plate,0,0,W,H);g.restore()
}
function trace(points,progress){
 if(points.length<2)return;
 let lengths=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
 let remain=progress*lengths.reduce((a,b)=>a+b,0),last=points[0];const drawn=[last];
 for(let i=0;i<lengths.length;i++){
  const [x,y]=points[i],[nx,ny]=points[i+1],r=clip(remain/Math.max(.001,lengths[i]));
  last=[x+(nx-x)*r,y+(ny-y)*r];drawn.push(last);remain-=lengths[i];if(remain<=0)break
 }
 c.save();c.beginPath();c.moveTo(...drawn[0]);for(const point of drawn.slice(1))c.lineTo(...point);
 c.lineJoin=c.lineCap='round';c.strokeStyle='#d79538';c.lineWidth=6;c.shadowColor='#ffc877';c.shadowBlur=14;c.stroke();
 c.shadowBlur=0;c.strokeStyle='#fff3be';c.lineWidth=2;c.stroke();c.beginPath();c.arc(...last,5,0,2*Math.PI);c.fillStyle='#ffefae';c.fill();c.restore()
}
async function render(){
 config=await get('config','json');canvas.width=plate.width=config.width;canvas.height=plate.height=config.height;
 for(const [name,url] of Object.entries(config.images))assets[name]=await img(url);
 for(const [name,url] of Object.entries(config.fonts)){
   const font=new FontFace(name,'url('+new URL(url,base)+')');document.fonts.add(await font.load())
 }
 const mapScene=config.scenes.find(s=>s.kind==='map');
 if(mapScene)map=new MapTable(assets[config.terrain],assets[config.heightMap]);
 const faces=Object.fromEntries([...new Set(config.scenes.filter(s=>s.kind==='card').flatMap(s=>[s.asset,s.back||s.asset]))].map(k=>[k,assets[k]]));
 if(Object.keys(faces).length){
   const [vs,fs,geo,env]=await Promise.all([get('card.vert','text'),get('card.frag','text'),get('card-geometry.f32','arrayBuffer'),img('studio.png')]);
   deck=new ArmoryDeck(vs,fs,new Float32Array(geo),env,faces,faces)
 }
 for(const i of config.active){
   const t=(i+config.offset)/config.fps;
   const s=config.scenes.find(v=>v.start<=t&&t<v.end);
   const frame=await img('frame/'+i);drawScene(frame,s,t);frame.close();
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.97));
   const res=await fetch('paint/'+i,{method:'POST',body:blob});if(!res.ok)throw Error('保存合成帧失败')
 }
 await fetch('done',{method:'POST',body:'ok'})
}
render().catch(err=>fetch('failed',{method:'POST',body:String(err.stack||err)}));

