// Local renderer library. No page, network, files, clocks or host callbacks.
function createMotion(ctx,THREE,software=false,onUse=()=>{},depthFor=()=>null){
  const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
  const mix=(a,b,u)=>a+(b-a)*u;
  const random=seed=>{
    let n=(seed|0)+0x6d2b79f5;
    n=Math.imul(n^n>>>15,n|1);n^=n+Math.imul(n^n>>>7,n|61);
    return ((n^n>>>14)>>>0)/4294967296
  };
  const ease=(u,curve='smooth')=>{
    u=clamp(u);
    if(u===0||u===1)return u;
    if(typeof curve==='function')return curve(u);
    if(Array.isArray(curve)&&curve.length===4){
      const [a,b,c,d]=curve,bezier=(x,y,z)=>3*x*(1-z)**2*z+3*y*(1-z)*z*z+z**3;
      let l=0,r=1;
      for(let i=0;i<15;i++){const t=(l+r)/2;if(bezier(clamp(a),clamp(c),t)<u)l=t;else r=t}
      return bezier(b,d,(l+r)/2)
    }
    switch(curve){
      case 'linear':return u;
      case 'in':return u**3;
      case 'out':return 1-(1-u)**3;
      case 'settle':return 1-Math.exp(-7*u)*(Math.cos(10*u)+.7*Math.sin(10*u));
      case 'sine':return (1-Math.cos(u*Math.PI))/2;
      case 'expo':return 1-2**(-10*u);
      default:return u*u*(3-2*u)
    }
  };
  const progress=(t,a,b,curve)=>ease(b===a?Number(t>=b):(t-a)/(b-a),curve);
  function keys(t,points){
    if(!Array.isArray(points)||!points.length)throw Error('关键帧需要 [时间,数值,缓动]。');
    if(t<=points[0][0])return points[0][1];
    for(let i=1;i<points.length;i++){
      const [start,a]=points[i-1],[end,b,curve]=points[i];
      if(t<=end){
        const u=progress(t,start,end,curve);
        return Array.isArray(a)?a.map((n,j)=>mix(n,b[j],u)):mix(a,b,u)
      }
    }
    return points.at(-1)[1]
  }
  function layer(options,draw){
    const {x=0,y=0,angle=0,scale=1,alpha=1,blend='source-over'}=options;
    if(alpha<=0||scale===0)return;
    ctx.save();
    try{
      ctx.translate(x,y);ctx.rotate(angle);ctx.scale(scale,scale);
      ctx.globalAlpha*=clamp(alpha);ctx.globalCompositeOperation=blend;
      draw(ctx)
    }finally{ctx.restore()}
  }
  function pathAt(points,p){
    let total=0,lengths=[];
    for(let i=1;i<points.length;i++){
      const n=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);
      lengths.push(n);total+=n
    }
    let dist=clamp(p)*total;
    for(let i=0;i<lengths.length;i++){
      if(dist<=lengths[i]||i===lengths.length-1){
        const [x,y]=points[i],[x1,y1]=points[i+1],f=clamp(dist/(lengths[i]||1));
        return {x:mix(x,x1,f),y:mix(y,y1,f),angle:Math.atan2(y1-y,x1-x),i}
      }
      dist-=lengths[i]
    }
    return {x:points[0][0],y:points[0][1],angle:0,i:0}
  }
  function trace(points,p,{from=0,color='#fff',width=3,glow=0,dash=[],offset=0}={}){
    const tip=pathAt(points,p),tail=pathAt(points,from);
    if(p>from){
      ctx.save();ctx.lineJoin=ctx.lineCap='round';ctx.strokeStyle=color;ctx.lineWidth=width;
      ctx.setLineDash(dash);ctx.lineDashOffset=offset;
      if(glow){ctx.shadowColor=color;ctx.shadowBlur=glow}
      ctx.beginPath();ctx.moveTo(tail.x,tail.y);
      for(let i=tail.i+1;i<=tip.i;i++)ctx.lineTo(...points[i]);
      ctx.lineTo(tip.x,tip.y);ctx.stroke();ctx.restore()
    }
    return tip
  }
  function particles({x,y,age,life=.6,count=20,seed=1,speed=125,gravity=100,angle=0,spread=Math.PI*2,size=2,color='#fff',stretch=1}){
    if(age<0||age>=life)return;
    const u=age/life,alpha=ctx.globalAlpha;
    ctx.save();ctx.fillStyle=color;
    for(let i=0;i<Math.min(600,count);i++){
      const j=seed+i*7,a=angle+spread*(random(j)-.5),v=speed*(.35+.9*random(j+1));
      const z=.45+random(j+2),l=v*life*(1-Math.exp(-2*u))*.5*z,r=size*z*(1-u*.8);
      ctx.globalAlpha=alpha*(1-u)**2;ctx.beginPath();
      ctx.ellipse(x+Math.cos(a)*l,y+Math.sin(a)*l+gravity*age*age/2,r*stretch,r,a,0,Math.PI*2);
      ctx.fill()
    }
    ctx.restore()
  }
  let scratch;
  function relief(image,{x,y,width,height=width*image.height/image.width,angle=0,tilt=0,depth=0,shade='#241a12',sweep=-1,light='#fff7cb',alpha=1}){
    if(!image||!(width>0&&height>0&&alpha>0))return;
    onUse(image);
    const w=Math.min(2048,Math.ceil(width)),h=Math.min(2048,Math.ceil(height));
    if(!scratch||scratch.width!==w||scratch.height!==h)scratch=new OffscreenCanvas(w,h);
    const c=scratch.getContext('2d');c.reset();c.drawImage(image,0,0,w,h);
    layer({x,y,angle,alpha},()=>{
      ctx.transform(Math.cos(tilt),Math.sin(tilt)*.13,0,1,0,0);
      if(depth>0){
        c.globalCompositeOperation='source-in';c.fillStyle=shade;c.fillRect(0,0,w,h);
        const steps=Math.min(Math.ceil(depth),48);
        for(let i=steps;i;i--)ctx.drawImage(scratch,-width/2,-height/2+i*depth/steps,width,height);
        c.globalCompositeOperation='source-over';c.drawImage(image,0,0,w,h)
      }
      if(sweep>=0&&sweep<=1){
        c.globalCompositeOperation='source-atop';
        const x=(sweep*2-.5)*w,g=c.createLinearGradient(x-w*.3,h*.35,x+w*.3,h*.65);
        for(const [at,col] of [[0,'transparent'],[.42,light],[.51,'white'],[.72,light],[1,'transparent']])g.addColorStop(at,col);
        c.globalAlpha=.64;c.fillStyle=g;c.fillRect(0,0,w,h);
      }
      ctx.drawImage(scratch,-width/2,-height/2,width,height)
    })
  }
  // Project one geometry for both backends. The accelerated path rasterizes the same triangles.
  let gpu=null,loss=false;
  function accelerator(){
    if(software)return;
    const target=new OffscreenCanvas(32,32);
    const gl=target.getContext('webgl2',{antialias:true,alpha:true,failIfMajorPerformanceCaveat:true,premultipliedAlpha:true});
    if(!gl)return;
    const program=gl.createProgram();
    function compile(type,source){
      const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);
      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error('着色器不可用');
      gl.attachShader(program,sh);gl.deleteShader(sh)
    }
    compile(gl.VERTEX_SHADER,'#version 300 es\nlayout(location=0) in vec3 position;layout(location=1) in vec3 color;out vec3 tint;void main(){gl_Position=vec4(position,1.);tint=color;}');
    compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision mediump float;in vec3 tint;out vec4 frag;void main(){frag=vec4(tint,1.);}');
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))return;
    gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    for(let i=0;i<2;i++){
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12)
    }
    const draw=(pixels,vertices)=>{
      if(target.width!==pixels){target.width=target.height=pixels}
      gl.viewport(0,0,pixels,pixels);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STREAM_DRAW);gl.drawArrays(gl.TRIANGLES,0,vertices.length/6);
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('加速上下文不可用')
    };
    draw(32,new Float32Array([-1,-1,0,1,0,0,1,-1,0,1,0,0,0,1,0,1,0,0]));
    const px=new Uint8Array(4);gl.readPixels(16,16,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
    if(px[0]===255&&px[3]===255)gpu={target,draw}
  }
  try{accelerator()}catch{gpu=null}
  let meshCount=0;
  function mesh(geometry,{x,y,size=100,rx=0,ry=0,rz=0,color='#f5c879',shine=.7,perspective=4,alpha=1}){
    if(!THREE||!geometry?.isBufferGeometry)throw Error('请使用内置 THREE.BufferGeometry。');
    if(!(size>0&&alpha>0))return;
    meshCount++;
    const attr=geometry.getAttribute('position'),idx=geometry.index,n=idx?.count??attr.count;
    if(n>120000||attr.count>120000)throw Error('单个立体图形最多 4 万个三角面。');
    const mat=new THREE.Euler(rx,ry,rz),rgb=new THREE.Color(color).convertLinearToSRGB();
    const vectors=[],pts=[],faces=[],f=clamp(perspective,1.8,1000);
    geometry.computeBoundingSphere();
    const {radius,center}=geometry.boundingSphere;
    for(let i=0;i<attr.count;i++){
      const v=new THREE.Vector3().fromBufferAttribute(attr,i).sub(center).divideScalar(radius||1).applyEuler(mat);
      const a=f/(f-v.z);vectors.push(v);pts.push([v.x*a,v.y*a,v.z])
    }
    const peak=new THREE.Vector3(-.5,.65,.84).normalize(),key=new THREE.Vector3(.2,.45,.95).normalize();
    const tmp=new THREE.Vector3(),other=new THREE.Vector3();
    for(let i=0;i+2<n;i+=3){
      const a=idx?idx.getX(i):i,b=idx?idx.getX(i+1):i+1,c=idx?idx.getX(i+2):i+2;
      const normal=tmp.subVectors(vectors[b],vectors[a]).cross(other.subVectors(vectors[c],vectors[a])).normalize();
      const light=.29+.7*Math.max(0,normal.dot(peak))+.20*Math.abs(normal.y);
      const spec=shine*(Math.pow(Math.max(0,normal.dot(key)),24)+.42*Math.pow(1-Math.abs(normal.z),3));
      const col=[rgb.r,rgb.g,rgb.b].map(v=>clamp(v*light+spec));
      faces.push([pts[a],pts[b],pts[c],col,pts[a][2]+pts[b][2]+pts[c][2]])
    }
    const margin=1.26,side=size*margin;
    if(gpu){
      try{
        const data=new Float32Array(faces.length*18);let j=0;
        for(const [a,b,c,col] of faces)for(const v of [a,b,c]){
          data[j++]=v[0]/margin;data[j++]=v[1]/margin;data[j++]=-v[2]*.96;
          data[j++]=col[0];data[j++]=col[1];data[j++]=col[2]
        }
        gpu.draw(clamp(Math.ceil(side),32,2048),data);
        layer({x,y,alpha},()=>ctx.drawImage(gpu.target,-side/2,-side/2,side,side));return
      }catch{loss=true;gpu=null}
    }
    faces.sort((a,b)=>a[4]-b[4]);
    const k=size/2;
    layer({x,y,alpha},()=>{
      ctx.lineWidth=.68;ctx.lineJoin='round';
      for(const [a,b,c,col] of faces){
        ctx.fillStyle=ctx.strokeStyle='rgb('+col.map(v=>Math.round(v*255)).join(',')+')';
        ctx.beginPath();ctx.moveTo(k*a[0],-k*a[1]);ctx.lineTo(k*b[0],-k*b[1]);ctx.lineTo(k*c[0],-k*c[1]);
        ctx.closePath();ctx.fill();ctx.stroke()
      }
    })
  }
  function portrait(image,{x=0,y=0,r=44,enter=1,alpha=1,tint='#7DE1FF',angle=0,light=0}={}){
    if(!image||r<1||enter<=0||alpha<=0)return;
    const u=clamp(enter),tau=2*Math.PI;
    layer({x,y,angle,alpha:alpha*ease(u,'out'),scale:.62+.38*ease(u,'settle')},()=>{
      const ring=(s,ink,l,a=0,b=tau)=>{
        ctx.beginPath();ctx.arc(0,0,r*s,a,b);ctx.strokeStyle=ink;ctx.lineWidth=Math.max(1,r*l);ctx.stroke()
      };
      ctx.shadowColor='rgba(1,9,15,.85)';ctx.shadowBlur=r*.34;ctx.shadowOffsetY=r*.14;
      ctx.fillStyle='#061723';ctx.beginPath();ctx.arc(0,0,r*1.08,0,tau);ctx.fill();
      ctx.shadowColor='transparent';ctx.shadowOffsetY=0;
      const g=ctx.createLinearGradient(-r,-r,r,r);
      for(const [p,c] of [[0,'#FEEDBA'],[.27,'#986332'],[.45,'#F7D995'],[.69,'#7F5220'],[1,'#FFF7D7']])g.addColorStop(p,c);
      ring(1,g,.078);
      ctx.save();ctx.beginPath();ctx.arc(0,0,r*.92,0,tau);ctx.clip();
      const side=Math.min(image.width,image.height);
      ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,-r,-r,2*r,2*r);
      const v=ctx.createLinearGradient(0,-r,0,r);
      v.addColorStop(0,'rgba(255,255,255,.25)');v.addColorStop(.5,'transparent');v.addColorStop(1,'rgba(0,16,32,.53)');
      ctx.fillStyle=v;ctx.fillRect(-r,-r,2*r,2*r);ctx.restore();
      ctx.shadowBlur=r*.12;ctx.shadowColor=tint;ctx.lineCap='round';
      const a=-1.65+light*.55;
      ring(1.13,tint,.047,a,a+tau*.68*ease(u,'out'));
      ring(1.13,g,.048,a+tau*.78,a+tau*.94);
      ctx.fillStyle='#FFFBD7';ctx.beginPath();ctx.arc(1.13*r*Math.cos(a),1.13*r*Math.sin(a),.055*r,0,tau);ctx.fill();
    })
  }
  function badge(image,{x=0,y=0,width=100,enter=1,alpha=1,shine=-1,angle=0}={}){
    if(!image||enter<=0||alpha<=0||width<1)return;
    const u=clamp(enter),s=ease(u,'settle');
    layer({x,y,angle,scale:.25+.75*s,alpha:clamp(u*4)*alpha},()=>{
      if(u<1){
        const glow=ctx.createRadialGradient(0,0,0,0,0,width*.96);
        glow.addColorStop(0,'#FFF6B4');glow.addColorStop(.28,'rgba(255,187,63,.55)');glow.addColorStop(1,'transparent');
        layer({alpha:1-u,blend:'screen'},()=>{ctx.fillStyle=glow;ctx.fillRect(-width,-width,2*width,2*width)});
        particles({x:0,y:0,age:u*.6,life:.6,speed:width*3,gravity:width*.5,seed:42,count:18,size:width*.021,color:'#FFF4BE'})
      }
      relief(image,{x:0,y:0,width,height:width*image.height/image.width,angle:0,tilt:(1-u)*.68,depth:width*.037,sweep:shine<0&&u<1?u:shine});
    })
  }
  // Image-backed, movable map. Positions are normalized in the displayed crop.
  function mapPanel(image,{x=0,y=0,width=420,height=width*.78,angle=0,tilt=0,enter=1,alpha=1,
      focus=[.5,.5,1],pins=[],points=[],travel=1,tint='#F8D590',shade=.19}={}){
    if(!image||width<1||height<1||enter<=0||alpha<=0)return;
    const u=clamp(enter),h=height,w=width,s=Math.min(w,h),r=s*.046;
    layer({x,y:y+h*.10*(1-u),angle,scale:.87+.13*ease(u,'settle'),alpha:alpha*clamp(u*4)},()=>{
      ctx.transform(1,0,-Math.sin(tilt)*.12,Math.max(.45,Math.cos(tilt)),0,0);
      const panel=(inset=0,dy=0)=>{
        ctx.beginPath();ctx.roundRect(-w/2+inset,-h/2+inset+dy,w-2*inset,h-2*inset,Math.max(1,r-inset))
      };
      const metal=ctx.createLinearGradient(-w/2,h/2,w/2,-h/2);
      for(const [at,c] of [[0,'#92653E'],[.19,'#FFF2BD'],[.37,'#AD7A38'],[.62,'#F3D29C'],[.82,'#805634'],[1,'#FAD59C']])metal.addColorStop(at,c);
      ctx.save();ctx.shadowBlur=s*.17;ctx.shadowOffsetY=s*.08;ctx.shadowColor='rgba(1,8,14,.88)';
      panel(0,s*.035);ctx.fillStyle='#0A1620';ctx.fill();ctx.restore();
      panel(0,s*.032);ctx.strokeStyle=metal;ctx.lineWidth=s*.006;ctx.stroke();
      panel();ctx.fillStyle=metal;ctx.fill();
      panel(s*.009);ctx.fillStyle='#081C23';ctx.fill();
      panel(s*.018);ctx.clip();
      const [fx,fy,z]=focus,q=Math.max(w/image.width,h/image.height)*Math.max(1,z||1),sw=w/q,sh=h/q;
      ctx.drawImage(image,clamp(fx*image.width-sw/2,0,image.width-sw),clamp(fy*image.height-sh/2,0,image.height-sh),sw,sh,-w/2,-h/2,w,h);
      ctx.fillStyle='rgba(1,16,25,'+clamp(shade)+')';ctx.fillRect(-w/2,-h/2,w,h);
      const glow=ctx.createRadialGradient(0,0,s*.26,0,0,Math.max(w,h)*.61);
      glow.addColorStop(0,'transparent');glow.addColorStop(1,'rgba(0,10,22,.72)');
      ctx.fillStyle=glow;ctx.fillRect(-w/2,-h/2,w,h);
      if(points.length>1&&travel>0){
        const line=points.map(([a,b])=>[(a-.5)*w,(b-.5)*h]);
        trace(line,clamp(travel),{color:'#071F27',width:s*.033});
        const tip=trace(line,clamp(travel),{color:tint,width:s*.014,glow:s*.033});
        layer(tip,()=>{ctx.fillStyle=tint;ctx.beginPath();ctx.moveTo(s*.047,0);ctx.lineTo(-s*.028,s*.031);ctx.lineTo(-s*.015,0);ctx.lineTo(-s*.028,-s*.031);ctx.closePath();ctx.fill()})
      }
      for(const pin of pins){
        const px=(pin.x-.5)*w,py=(pin.y-.5)*h,amount=clamp(pin.enter??u),size=pin.size||s*.23;
        if(pin.portrait)portrait(pin.image,{x:px,y:py,r:size/2,enter:amount,tint:pin.tint||tint});
        else badge(pin.image,{x:px,y:py,width:size,enter:amount});
      }
    })
  }
  const stage=typeof createStageTools==='function'?
    createStageTools(ctx,{layer,portrait,badge,relief,clamp,ease,onUse,depthFor,software}):null;
  return Object.freeze({clamp,mix,random,ease,progress,keys,layer,pathAt,trace,particles,relief,mesh,portrait,badge,mapPanel,
    ...stage?.tools,
    stats:()=>({backend:gpu?'webgl2':'software',fallback:loss,three:!!THREE,meshes:meshCount,...stage?.stats()})})
}
