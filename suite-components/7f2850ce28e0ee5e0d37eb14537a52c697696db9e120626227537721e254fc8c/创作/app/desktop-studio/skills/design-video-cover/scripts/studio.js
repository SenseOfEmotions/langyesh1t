/* A small Canvas toolkit. Coordinates are in design units, filters in device pixels. */
const Studio = (() => {
  const clamp = (x,a=0,b=1) => Math.min(b,Math.max(a,x));
  function rand(seed=77) {
    let n=seed>>>0;
    return () => (n=Math.imul(n,1664525)+1013904223>>>0)/4294967296;
  }
  function surface(w,h,read=false) {
    const el=document.createElement('canvas');
    el.width=Math.max(1,Math.round(w)); el.height=Math.max(1,Math.round(h));
    const c=el.getContext('2d',{willReadFrequently:read});
    c.imageSmoothingQuality='high'; return c;
  }
  function fade(g,stops) {
    stops.forEach(([p,color])=>g.addColorStop(p,color));return g;
  }
  function layer(c,paint,alpha=1,blend='source-over') {
    if(alpha<=0)return;
    c.save(); c.globalAlpha*=clamp(alpha); c.globalCompositeOperation=blend;
    try{paint(c)}finally{c.restore()}
  }
  function pixels(c,fn) {
    const {width:w,height:h}=c.canvas, img=c.getImageData(0,0,w,h);
    fn(img.data,w,h);c.putImageData(img,0,0);return c.canvas;
  }
  function crop(im,rect) {
    const [x,y,w,h]=rect||[0,0,im.width,im.height], d=surface(w,h);
    d.drawImage(im,x,y,w,h,0,0,w,h);return d.canvas;
  }
  function cover(c,im,x,y,w,h,fx=.5,fy=.5) {
    let k=Math.max(w/im.width,h/im.height);
    c.drawImage(im,(im.width-w/k)*clamp(fx),(im.height-h/k)*clamp(fy),w/k,h/k,x,y,w,h);
  }
  function light(c,x,y,rx,ry,col,alpha=1,mode='screen') {
    layer(c,d=>{
      d.translate(x,y);d.scale(rx,ry);
      d.fillStyle=fade(d.createRadialGradient(0,0,0,0,0,1),[[0,col],[1,col+'00']]);
      d.fillRect(-1,-1,2,2);
    },alpha,mode);
  }
  function stamp(c,im,x,y,w,h,col=null,alpha=1,mode='source-over',blur=0) {
    layer(c,d=>{
      if(blur>0)d.filter='blur('+blur*Math.hypot(d.getTransform().a,d.getTransform().b)+'px)';
      if(col){
        let z=surface(im.width,im.height); z.drawImage(im,0,0);
        z.globalCompositeOperation='source-in';z.fillStyle=col;z.fillRect(0,0,im.width,im.height);
        im=z.canvas;
      }
      d.drawImage(im,x,y,w,h);
    },alpha,mode);
  }
  // Source alpha minus its offset copy. Angle follows the key light.
  function rim(im,dx,dy,color,blur=2) {
    const d=surface(im.width,im.height);
    d.drawImage(im,0,0);d.globalCompositeOperation='destination-out';
    if(blur>0)d.filter='blur('+blur+'px)';
    d.drawImage(im,dx,dy);d.filter='none';d.globalCompositeOperation='source-in';
    d.fillStyle=color;d.fillRect(0,0,im.width,im.height);return d.canvas;
  }
  // Local contrast with a soft channel rolloff. For transparent images use a pre-cropped source.
  function sharpen(im,amount=.5,radius=2) {
    const c=surface(im.width,im.height,true);
    c.filter='blur('+radius+'px)';c.drawImage(im,0,0);c.filter='none';
    const soft=c.getImageData(0,0,im.width,im.height).data;
    c.clearRect(0,0,im.width,im.height);c.drawImage(im,0,0);
    return pixels(c,a=>{for(let i=0;i<a.length;i+=4)if(a[i+3]>40){
      for(let j=i;j<i+3;j++)a[j]+=clamp((a[j]-soft[j])*amount,-25,25);
    }});
  }
  function grain(c,amount=5,seed=7) {
    if(amount<=0)return;
    let r=rand(seed);
    pixels(c,a=>{for(let i=0;i<a.length;i+=4){
      const n=(r()+r()-1)*amount;
      a[i]+=n;a[i+1]+=n;a[i+2]+=n;
    }});
  }
  // Text masks remain keyed to the exact copy + face. No image of the cover is stored.
  const cache=new Map(), runs=new Map();
  function mask(text,face='sans-serif',weight=400,track=0) {
    const key=JSON.stringify([text,face,weight,track]);
    if(cache.has(key))return cache.get(key);
    if(runs.has(key))return runs.get(key);
    const sz=Math.max(24,Math.min(540,Math.floor(7800/Math.max(1,Array.from(text).length))));
    let d=surface(1,1);
    function font() {
      d.font=weight+' '+sz+'px '+face+', "Microsoft YaHei", "PingFang SC", sans-serif';
      d.textBaseline='alphabetic';d.textAlign='left';
      d.letterSpacing=track*sz+'px';
    }
    font();let m=d.measureText(text);
    let w=Math.ceil(m.actualBoundingBoxLeft+m.actualBoundingBoxRight)+6,
        h=Math.ceil(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)+6;
    if(!(w>6&&h>6))return d.canvas;
    d=surface(w,h);font();d.fillStyle='#fff';
    d.fillText(text,3+m.actualBoundingBoxLeft,3+m.actualBoundingBoxAscent);
    if(runs.size>40)runs.clear();
    runs.set(key,d.canvas);return d.canvas;
  }
  function type(c,str,box,opt={}) {
    if(!str || !str.trim()) return;
    let im=mask(str,opt.face,opt.weight,opt.track),[x,y,w,h]=box;
    const f=Math.min(w/im.width,h/im.height);
    const ww=opt.fillBox?w:im.width*f, hh=opt.fillBox?h:im.height*f;
    const left=x+(w-ww)*(opt.align??.5),top=y+(h-hh)*(opt.valign??.5);
    layer(c,d=>{
      d.translate(left+ww/2,top+hh/2); d.rotate((opt.angle||0)*Math.PI/180);
      d.transform(1,0,opt.skew||0,1,0,0);
      stamp(d,im,-ww/2,-hh/2,ww,hh,opt.color||'#141416');
    },opt.alpha??1);
  }
  function plate(w,h,scale=1,read=false){
    const d=surface(w*scale,h*scale,read);d.scale(scale,scale);return d;
  }
  function place(c,p,center,draw) {
    const [x,y]=center, {dx=0,dy=0,zoom=1,angle=0}=p||{};
    layer(c,d=>{
      d.translate(x+dx,y+dy);d.rotate(angle*Math.PI/180);d.scale(zoom,zoom);d.translate(-x,-y);draw(d);
    });
  }
  return {clamp,rand,surface,fade,layer,pixels,crop,cover,light,stamp,rim,sharpen,grain,mask,type,plate,place,cache,runs};
})();
