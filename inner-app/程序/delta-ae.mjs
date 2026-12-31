const s31c034_0x326018=s31c034_0x3a7b;import s31c034_0x56b947 from'node:path';import{mkdir,writeFile,link,copyFile,constants}from'node:fs/promises';function s31c034_0x3a7b(_0x3d48a5,_0x58d581){const _0x3a7b2a=s31c034_0x58d5();s31c034_0x3a7b=function(_0xb449b8,_0x1fbf4a){_0xb449b8=_0xb449b8-0xf0;let _0x4ebc78=_0x3a7b2a[_0xb449b8];return _0x4ebc78;};return s31c034_0x3a7b(_0x3d48a5,_0x58d581);}import{aeRenderer,publishAe}from'./ae-creative.mjs';function s31c034_0x58d5(){const _0x46af14=['sapphire','copy','hits','-movflags','isArray','EPERM','EXDEV','Assets','底片.mp4','length','isSafeInteger','every','includes','movie.mp4','code','图层.json','jobFolder',',master,bin,W,H,D,fps);','clear','some','isInteger','slice','AE\x20镜头时序或素材尺寸无效，请重新核对剪辑计划。','catch','1:a:0','candidate.mp4','join','signal','mp4','+faststart','S1.mp4','stringify','jsx','绘制.js.txt','raw','-map','boolean','plugins','剪点、调色与混音底片','cuts','isFinite','throwIfAborted','rsmb','render','ENOSYS'];s31c034_0x58d5=function(){return _0x46af14;};return s31c034_0x58d5();}import{ff}from'./agent-assets.mjs';const s31c034_0x24f132=()=>{const _0x85759a=s31c034_0x3a7b;throw Error(_0x85759a(0x106));};export function aeNumbers(_0x2ab029){const _0x54bbea=s31c034_0x3a7b;const {frames:_0x2cd42a,fps:_0x5eb867,size:_0x3d9e92,opening:_0x4aecde,hits:_0x337a7a,cuts:_0x10e6aa,plugins:_0x522dc8,blur:_0x351ec5}=_0x2ab029;if(!Number[_0x54bbea(0xfa)](_0x2cd42a)||_0x2cd42a<0x2||!(Number[_0x54bbea(0x118)](_0x5eb867)&&_0x5eb867>=0x1&&_0x5eb867<=0x63)||!Array[_0x54bbea(0xf4)](_0x3d9e92)||_0x3d9e92[_0x54bbea(0xf9)]!==0x2||!_0x3d9e92[_0x54bbea(0xfb)](_0x4ceb90=>Number[_0x54bbea(0x104)](_0x4ceb90)&&_0x4ceb90>0x0&&_0x4ceb90<=0x7530&&!(_0x4ceb90%0x2))||!Number['isFinite'](_0x4aecde)||_0x4aecde<0x0||_0x4aecde>_0x2cd42a/_0x5eb867+0.001||!Number['isFinite'](_0x351ec5)||_0x351ec5<0x0||_0x351ec5>0x2||!Array[_0x54bbea(0xf4)](_0x522dc8)||_0x522dc8[_0x54bbea(0x103)](_0x56b112=>![_0x54bbea(0xf0),_0x54bbea(0x11a)][_0x54bbea(0xfc)](_0x56b112))||!Array[_0x54bbea(0xf4)](_0x337a7a)||!Array[_0x54bbea(0xf4)](_0x10e6aa))s31c034_0x24f132();for(const [_0x57007b,_0x541954,_0x3fe2e5]of[[_0x337a7a,0x4,0x2],[_0x10e6aa,0x5,0x1]]){for(const _0x2c3b62 of _0x57007b){if(!Array['isArray'](_0x2c3b62)||_0x2c3b62[_0x54bbea(0xf9)]!==_0x541954||!Number[_0x54bbea(0x104)](_0x2c3b62[0x0])||_0x2c3b62[0x0]<0x0||_0x2c3b62[0x0]>=_0x2cd42a||_0x541954===0x4&&typeof _0x2c3b62[0x1]!==_0x54bbea(0x114)||!_0x2c3b62[_0x54bbea(0x105)](_0x3fe2e5)[_0x54bbea(0xfb)](_0x299792=>Number[_0x54bbea(0x118)](_0x299792)&&_0x299792>=0x0&&_0x299792<=0x1))s31c034_0x24f132();}}const {multiShake:multiShake=![],motionBlur:motionBlur=!![],shakeOnly:shakeOnly=[]}=_0x2ab029;if(typeof multiShake!==_0x54bbea(0x114)||typeof motionBlur!==_0x54bbea(0x114)||!Array[_0x54bbea(0xf4)](shakeOnly)||shakeOnly[_0x54bbea(0x103)](_0x1f4280=>!Number[_0x54bbea(0xfa)](_0x1f4280)||_0x1f4280<0x0||_0x1f4280>=_0x337a7a[_0x54bbea(0xf9)]))s31c034_0x24f132();return{'n':_0x2cd42a,'opening':_0x4aecde,'hits':_0x337a7a,'cuts':_0x10e6aa,'sapphire':_0x522dc8[_0x54bbea(0xfc)](_0x54bbea(0xf0)),'rsmb':_0x522dc8[_0x54bbea(0xfc)](_0x54bbea(0x11a)),'blur':_0x351ec5,'multiShake':multiShake,'motionBlur':motionBlur,'shakeOnly':shakeOnly};}const s31c034_0x4aaf76=String[s31c034_0x326018(0x112)]`function artwork(d,master,bin,W,H,D,fps){
  var i,j,k,t,power,amp,fx,layer,h,pt,pt2,u,point,at;
  var plate=master.layers.add(bin.S1);
  plate.name='01 | Timing, grade and original sound';
  plate.audioEnabled=false;
  var transforms=plate.property('ADBE Transform Group');
  var scale=transforms.property('ADBE Scale');
  var position=transforms.property('ADBE Position');
  var rotation=transforms.property('ADBE Rotate Z');
  if(d.opening<=1/fps&&!d.hits.length&&!d.cuts.length)plate.timeRemapEnabled=true;
  function effect(item,id){
    var group=item.property('ADBE Effect Parade');
    if(!group.canAddProperty(id))throw Error('Missing AE effect '+id);
    return group.addProperty(id);
  }
  function key(prop,time,value){
    prop.setValueAtTime(Math.min(D-1/fps,Math.max(0,time)),value);
  }
  function adjustment(name,a,b){
    var l=master.layers.addSolid([1,1,1],name,W,H,1,D);
    l.adjustmentLayer=true;
    l.inPoint=Math.max(0,a);
    l.outPoint=Math.min(D,Math.max(l.inPoint+1/fps,b));
    return l;
  }
  function mark(name,sec){
    master.markerProperty.setValueAtTime(sec,new MarkerValue(name));
  }
  function shock(x){
    return x<0||x>=26?0:x<=1?x:(Math.exp(-.174*(x-1))-Math.exp(-4.35))/(1-Math.exp(-4.35));
  }
  function vibration(x){
    return d.multiShake?Math.max(shock(x),.72*shock(x-6),.48*shock(x-12)):shock(x);
  }
  function light(hit,n){
    var time=hit[0]/fps;
    var l=master.layers.addSolid(hit[1]?[1,.70,.32]:[.61,.88,1],'Result '+n,Math.max(20,Math.round(W*.082)),Math.max(2,Math.round(H*.008)),1,D);
    l.inPoint=time;l.outPoint=Math.min(time+.44,D);
    l.blendingMode=BlendingMode.SCREEN;
    l.property('ADBE Transform Group').property('ADBE Position').setValue([W*hit[2],H*Math.min(.98,hit[3]+.014)]);
    var opacity=l.property('ADBE Transform Group').property('ADBE Opacity');
    key(opacity,time,0);key(opacity,time+1/fps,79);key(opacity,time+.11,34);key(opacity,time+.4,0);
    effect(l,'ADBE Gaussian Blur 2').property(1).setValue(Math.max(2,H*.005));
  }
  if(d.rsmb&&d.blur>0&&d.motionBlur){
    fx=effect(plate,'RS Motion Blur Pro A 3.x');
    fx.property('RS Motion Blur Pro A 3.x-0007').setValue(Math.min(.32,d.blur));
  }
  if(d.opening>1/fps){
    if(d.motionBlur){
      fx=effect(plate,'ADBE Gaussian Blur 2');
      fx.property(3).setValue(1);
    }
    for(i=0;i<=10;i++){
      u=i/10;power=(1-u)*(1-u)*(1+u);
      key(scale,u*d.opening,[100,100+90*power]);
      if(d.motionBlur)key(fx.property(1),u*d.opening,45*H/1080*power);
    }
  }
  for(i=0;i<d.cuts.length;i++){
    h=d.cuts[i];at=h[0]/fps;
    mark('Round '+(i+1),at);
    pt=[h[1]*W,h[2]*H];pt2=[h[3]*W,h[4]*H];
    if(d.sapphire){
      layer=adjustment('Round zoom '+(i+1),at-10/60,at+11/60);
      fx=effect(layer,'S_BlurMoCurves');
      fx.property('S_BlurMoCurves-0059').setValue(3);
      fx.property('S_BlurMoCurves-0060').setValue(3);
      key(fx.property('S_BlurMoCurves-0050'),at-1/fps,pt);
      key(fx.property('S_BlurMoCurves-0050'),at,pt2);
    }
    var bounce=[[-10,0],[-3,52],[0,350],[3,-120],[6,80],[10,0]];
    for(j=0;j<bounce.length;j++){
      k=bounce[j][0];t=at+k/60;
      u=1-Math.abs(k)/10;power=u*u*(3-2*u);
      var dy=bounce[j][1]*H/1080;
      var z=1-.65*power;
      if(d.sapphire){
        key(fx.property('S_BlurMoCurves-0051'),t,z);
        key(fx.property('S_BlurMoCurves-0054'),t,dy);
      }else{
        point=k<0?pt:pt2;
        key(scale,t,[100/z,100/z]);
        key(position,t,[W/2+(W/2-point[0])*(1/z-1),H/2+(H/2-point[1])*(1/z-1)+dy]);
      }
    }
  }
  for(i=0;i<d.hits.length;i++){
    var shakeOnly=false,steps=d.multiShake?38:26;
    for(k=0;k<d.shakeOnly.length;k++)if(i===d.shakeOnly[k])shakeOnly=true;
    h=d.hits[i];at=h[0]/fps;amp=shakeOnly?1.42:h[1]?4.34:2.16;
    mark(shakeOnly?'Shake':h[1]?'Heavy result':'Result',at);
    if(!shakeOnly)light(h,i+1);
    if(d.sapphire||!shakeOnly)layer=adjustment('Impact '+(i+1),at,at+(steps+2)/60);
    if(d.sapphire){
      fx=effect(layer,'S_Shake');
      fx.property('S_Shake-0059').setValue(25*W/1920);
      fx.property('S_Shake-0064').setValue(30*H/1080);
      fx.property('S_Shake-0054').setValue(1);
      fx.property('S_Shake-0100').setValue(1.10);
      fx.property('S_Shake-0102').setValue(.93);
      fx.property('S_Shake-0106').setValue(.05);
      for(j=0;j<=steps;j++){
        key(fx.property('S_Shake-0050'),at+j/60,amp*vibration(j));
      }
    }else{
      plate.motionBlur=d.motionBlur;
      for(j=0;j<=steps;j++){
        t=at+j/60;power=amp*vibration(j);
        key(scale,t,[100+1.6*power,100+1.6*power]);
        key(rotation,t,.17*power*Math.sin(j*1.37));
        key(position,t,[W*(.5+.005*power*Math.sin(j*1.79+.5)),H*(.5-.004*power*Math.cos(j*1.57+.35))]);
      }
    }
    if(shakeOnly)continue;
    fx=effect(layer,'ADBE Brightness & Contrast 2');
    for(j=0;j<=26;j++)key(fx.property(1),at+j/60,(h[1]?48:68)*shock(j));
  }
  return master;
}`;export function deltaArtwork(_0x11e2f2){const _0x4efc18=s31c034_0x326018;return'('+s31c034_0x4aaf76+')('+JSON[_0x4efc18(0x10f)](aeNumbers(_0x11e2f2))+_0x4efc18(0x101);}export async function finishInAe(_0x19fa7d,_0x3c85e0,_0x52318c){const _0x3ca71b=s31c034_0x326018;const _0x3b263b=deltaArtwork(_0x52318c);const {size:[_0x56f25c,_0x327fc7],fps:_0x525294,frames:_0x2e3677}=_0x52318c;const _0x403396=s31c034_0x56b947['join'](_0x3c85e0,'底片.mp4');const _0x15ef10=[{'id':'S1','name':_0x3ca71b(0x116),'file':_0x403396,'format':_0x3ca71b(0x10c),'hasAudio':!![]}];const _0x290889={'renderer':'ae','language':_0x3ca71b(0x110),'media':['S1'],'audio':'S1','pluginTime':_0x52318c[_0x3ca71b(0xf2)]['length']?(_0x52318c['hits']['at'](-0x1)[0x0]+0x1)/_0x525294:_0x52318c['cuts'][_0x3ca71b(0xf9)]?_0x52318c[_0x3ca71b(0x117)]['at'](-0x1)[0x0]/_0x525294:0x0};await writeFile(s31c034_0x56b947[_0x3ca71b(0x10a)](_0x3c85e0,_0x3ca71b(0xff)),JSON[_0x3ca71b(0x10f)](_0x52318c,null,0x2),{'flag':'wx'});await writeFile(s31c034_0x56b947[_0x3ca71b(0x10a)](_0x3c85e0,_0x3ca71b(0x111)),_0x3b263b,{'flag':'wx'});const _0x3a7bef=await aeRenderer(_0x290889,_0x3b263b,_0x15ef10,_0x3c85e0,{..._0x19fa7d,'deltaProof':!![],'deltaPlugins':_0x52318c[_0x3ca71b(0x115)][_0x3ca71b(0xf9)]>0x0},_0x56f25c,_0x327fc7,_0x2e3677/_0x525294,_0x525294,_0x2e3677);try{await _0x3a7bef[_0x3ca71b(0x11b)](_0x3c85e0);_0x19fa7d[_0x3ca71b(0x10b)][_0x3ca71b(0x119)]();await ff(_0x3c85e0,['-i',_0x3ca71b(0x109),'-i',_0x3ca71b(0xf8),_0x3ca71b(0x113),'0:v:0',_0x3ca71b(0x113),_0x3ca71b(0x108),'-c',_0x3ca71b(0xf1),_0x3ca71b(0xf3),_0x3ca71b(0x10d),_0x3ca71b(0xfd)],_0x19fa7d['signal']);}finally{await _0x3a7bef[_0x3ca71b(0x102)]();}return async _0x23bb5c=>{const _0x1aac95=_0x3ca71b;await publishAe(_0x19fa7d,_0x3c85e0,_0x23bb5c,_0x15ef10);const _0x3242e4=s31c034_0x56b947['join'](_0x19fa7d[_0x1aac95(0x100)],_0x1aac95(0xf7));await mkdir(_0x3242e4);const _0x3044bd=s31c034_0x56b947[_0x1aac95(0x10a)](_0x3c85e0,'AE',_0x1aac95(0xf7),_0x1aac95(0x10e)),_0x4fcd40=s31c034_0x56b947[_0x1aac95(0x10a)](_0x3242e4,'S1.mp4');await link(_0x3044bd,_0x4fcd40)[_0x1aac95(0x107)](async _0x195db5=>{const _0x2452b3=_0x1aac95;if(![_0x2452b3(0xf5),_0x2452b3(0xf6),'ENOTSUP',_0x2452b3(0x11c),'EOPNOTSUPP'][_0x2452b3(0xfc)](_0x195db5[_0x2452b3(0xfe)]))throw _0x195db5;await copyFile(_0x3044bd,_0x4fcd40,constants['COPYFILE_EXCL']);});};}