// Project artwork, terrain and annotations in a single coordinate system.
// Coordinates belong to the original source image, even when the camera moves.
function motionSurface(width,height){
  const el=new OffscreenCanvas(width,height);
  return el.getContext('2d',{willReadFrequently:true});
}

function motionProjector(image,opts={},elevation=()=>0){
  const left=opts.view?.[0]??0,top=opts.view?.[1]??0;
  const du=opts.view?.[2]??1,dv=opts.view?.[3]??1;
  if(!(du>0&&dv>0))throw Error('图面取景需指定正的宽高');
  const w=opts.width??540,h=opts.height??(w*image.height*dv/(image.width*du));
  if(![w,h,du,dv,left,top].every(Number.isFinite)||w<=0||h<=0||w>16000||h>16000)
    throw Error('图面尺寸无效');
  const cx=opts.x??0,cy=opts.y??0,theta=opts.yaw||0;
  const a=Math.max(-1.28,Math.min(1.28,opts.tilt??.58)),roll=opts.roll||0;
  const c=Math.cos(theta),s=Math.sin(theta),ct=Math.cos(a),st=Math.sin(a);
  const cr=Math.cos(roll),sr=Math.sin(roll);
  const distance=Math.max(w,h)*Math.max(1.32,opts.distance||2.65);
  const stretch=Math.max(0,Math.min(.36,opts.rise??.16))*Math.min(w,h);
  const center=[left+du*.5,top+dv*.5];
  function lift(u,v){
    if(!stretch)return 0;
    // Fade the height to the machined edge, so a hill cannot protrude through the bezel.
    const edge=Math.max(0,Math.min(1,Math.min((u-left)/du,(v-top)/dv,(left+du-u)/du,(top+dv-v)/dv)*9));
    return stretch*elevation(u,v)*(opts.rim===false?1:edge*edge*(3-2*edge))
  }
  function project([u,v],height=0,ground=true){
    const x=w*(u-center[0])/du,y=h*(v-center[1])/dv;
    const z=height+(ground?lift(u,v):0);
    const right=x*c-y*s,along=x*s+y*c;
    const up=along*ct-z*st,near=along*st+z*ct;
    const scale=distance/(distance-near);
    return {x:cx+scale*(cr*right-sr*up),y:cy+scale*(sr*right+cr*up),scale,z:near/distance,
      inside:u>=left-1e-6&&v>=top-1e-6&&u<=left+du+1e-6&&v<=top+dv+1e-6};
  }
  function path(points,t){
    if(!Array.isArray(points)||!points.length)throw Error('路线必须有坐标');
    if(points.length===1)return points[0].slice(0,2);
    let total=0;
    const spans=points.slice(1).map(([u,v],i)=>{
      const d=Math.hypot((u-points[i][0])*image.width,(v-points[i][1])*image.height);total+=d;return d
    });
    let length=Math.max(0,Math.min(1,t))*total;
    for(let i=0;i<spans.length;i++){
      const d=spans[i];
      if(length<=d||i===spans.length-1){
        const p=d?Math.min(1,length/d):0;
        return [0,1].map(k=>points[i][k]+p*(points[i+1][k]-points[i][k]))
      }
      length-=d
    }
    return points.at(-1).slice(0,2)
  }
  return {w,h,view:[left,top,du,dv],project,path,lift,tilt:a,yaw:theta,roll,center};
}

function createStageTools(ctx,{layer,portrait,badge,relief,clamp,ease,onUse,depthFor,software}){
  const cache=new WeakMap(),heights=new WeakMap();
  const pi=Math.PI;
  let gpu,softCount=0,gpuCount=0,terrainCount=0;
  function surfaceData(image,max=1400){
    if(cache.has(image))return cache.get(image);
    const factor=Math.min(1,max/Math.max(image.width,image.height));
    const w=Math.max(1,Math.round(image.width*factor)),h=Math.max(1,Math.round(image.height*factor));
    const g=motionSurface(w,h);
    g.drawImage(image,0,0,w,h);
    const rgba=g.getImageData(0,0,w,h).data;
    const raw={w,h,rgba,canvas:g.canvas};
    cache.set(image,raw);return raw
  }
  function sampler(image){
    if(!image)return ()=>0;
    if(heights.has(image))return heights.get(image);
    const {rgba,w,h}=surfaceData(image,600);
    const height=(u,v)=>{
      const x=clamp(u)*(w-1),y=clamp(v)*(h-1);
      const i=Math.floor(x),j=Math.floor(y),dx=x-i,dy=y-j;
      const a=4*(j*w+i),b=i<w-1?a+4:a,c=j<h-1?a+4*w:a,d=c+b-a;
      const gray=((1-dy)*(rgba[a]*(1-dx)+rgba[b]*dx)+dy*(rgba[c]*(1-dx)+rgba[d]*dx))/255;
      return clamp((gray-.16)*1.26)*rgba[a+3]/255
    };
    heights.set(image,height);return height
  }
  function gpuRenderer(){
    if(software)return null;
    const canvas=new OffscreenCanvas(2,2);
    const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,preserveDrawingBuffer:true,failIfMajorPerformanceCaveat:true,premultipliedAlpha:false});
    if(!gl)return null;
    const program=gl.createProgram();
    function compile(type,source){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error('图面着色器不可用');
      gl.attachShader(program,shader);gl.deleteShader(shader)
    }
    compile(gl.VERTEX_SHADER,'#version 300 es\nlayout(location=0) in vec4 p;layout(location=1) in vec3 uvLight;out vec3 v;void main(){float w=1.0/p.w;gl_Position=vec4(p.xy,-p.z,1.0)*w;v=uvLight;}');
    compile(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec3 v;uniform sampler2D tex;out vec4 color;void main(){vec4 t=texture(tex,v.xy);color=vec4(t.rgb*v.z,t.a);}');
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))return null;
    gl.useProgram(program);
    const array=gl.createBuffer(),elements=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,array);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,28,0);
    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,28,16);
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
    const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    let previous=null;
    return (art,vertices,indices,w,h)=>{
      if(canvas.width!==w)canvas.width=w;
      if(canvas.height!==h)canvas.height=h;
      if(previous!==art){
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,art.canvas);
        gl.generateMipmap(gl.TEXTURE_2D);previous=art
      }
      gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.DEPTH_BUFFER_BIT|gl.COLOR_BUFFER_BIT);
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STREAM_DRAW);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('图面加速不可用');
      return canvas
    }
  }
  // Same height field on a computer without graphics acceleration. The software rasterizer
  // interpolates reciprocal depth so annotations and texture stay registered under perspective.
  let cpu;
  function raster(art,V,T,w,h){
    if(!cpu||cpu.canvas.width!==w||cpu.canvas.height!==h)cpu=motionSurface(w,h);
    const out=cpu.createImageData(w,h),buf=out.data,depth=new Float32Array(w*h);
    const {rgba, w:tw, h:th}=art;
    const points=new Float32Array(V);
    for(let i=0;i<points.length;i+=7){points[i]=(points[i]+1)*w/2;points[i+1]=(1-points[i+1])*h/2}
    for(let m=0;m<T.length;m+=3){
      const a=T[m]*7,b=T[m+1]*7,c=T[m+2]*7;
      const ax=points[a],ay=points[a+1],bx=points[b],by=points[b+1],cx=points[c],cy=points[c+1];
      const d=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(d)<1e-6)continue;
      const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(w-1,Math.ceil(Math.max(ax,bx,cx)));
      const y0=Math.max(0,Math.floor(Math.min(ay,by,cy))),y1=Math.min(h-1,Math.ceil(Math.max(ay,by,cy)));
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const u=x+.5-cx,v=y+.5-cy;
        const f=((by-cy)*u+(cx-bx)*v)/d,g=((cy-ay)*u+(ax-cx)*v)/d,k=1-f-g;
        if(Math.min(f,g,k)<-1e-5)continue;
        const i=y*w+x,F=f*V[a+3],G=g*V[b+3],K=k*V[c+3],q=F+G+K;
        if(q<=depth[i])continue;
        depth[i]=q;
        const tx=clamp((F*V[a+4]+G*V[b+4]+K*V[c+4])/q*tw-.5,0,tw-1);
        const ty=clamp((F*V[a+5]+G*V[b+5]+K*V[c+5])/q*th-.5,0,th-1);
        const light=(F*V[a+6]+G*V[b+6]+K*V[c+6])/q;
        const ix=Math.floor(tx),iy=Math.floor(ty),dx=tx-ix,dy=ty-iy;
        const t=(ix+iy*tw)*4,xr=ix<tw-1?4:0,yd=iy<th-1?tw*4:0;
        for(let j=0;j<4;j++){
          const r=t+j;
          buf[i*4+j]=((rgba[r]*(1-dx)+rgba[r+xr]*dx)*(1-dy)+
            (rgba[r+yd]*(1-dx)+rgba[r+yd+xr]*dx)*dy)*(j===3?1:light);
        }
      }
    }
    cpu.putImageData(out,0,0);return cpu.canvas
  }

  let last;
  function board(image,options={}){
    if(!image)throw Error('图面需要有效的素材图片');
    const {x=0,y=0,alpha=1,view=[0,0,1,1]}=options;
    const depth=options.heightMap||depthFor(image),sample=sampler(depth);
    const gold=options.finish==='gold'||(!options.finish&&!!depth);
    const tint=options.tint||(gold?'#F6D694':'#DEEDF8');
    const model=motionProjector(image,options,sample);
    const {w,h,project,path,lift}=model,side=Math.min(w,h),unit=side/500;
    const [u0,v0,uw,vh]=view;
    const thickness=options.thickness??side*.058;
    const objects=[];
    const corners=[[u0,v0],[u0+uw,v0],[u0+uw,v0+vh],[u0,v0+vh]];
    const base=corners.map(p=>project(p,0,false));
    const cut=options.rim!==false;
    function poly(points,fill,line,width=1){
      ctx.beginPath();for(const [i,p] of points.entries()){if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y)}
      ctx.closePath();
      if(fill){ctx.fillStyle=fill;ctx.fill()}
      if(line){ctx.lineWidth=width;ctx.strokeStyle=line;ctx.stroke()}
    }
    function point(uv,up=0){return project(uv,up)}
    function pin(icon,uv,o={}){
      const p=point(uv,o.lift||0);
      if(!p.inside||!icon||alpha<=0||(o.alpha??1)<=0||(o.enter??1)<=0)return p;
      const size=(o.size||side*.18)*Math.sqrt(p.scale);
      const amount=clamp(o.enter??1);
      const r=size*(o.portrait ? .54 : .35)*Math.min(1,amount*2);
      if(o.reserve!==false)objects.push({...p,r});
      layer({x:p.x,y:p.y,alpha:alpha*(o.alpha??1)},()=>{
        ctx.save();ctx.scale(r,r*.39);ctx.translate(0,o.portrait ? .8 : 1.72);
        const shade=ctx.createRadialGradient(0,0,.03,0,0,1.48);
        shade.addColorStop(0,'rgba(0,0,0,.6)');shade.addColorStop(1,'transparent');
        ctx.fillStyle=shade;ctx.fillRect(-1.5,-1.5,3,3);ctx.restore();
        const l=o.lift||0;
        if(l>0){
          const anchor=point(uv);
          ctx.beginPath();ctx.moveTo(anchor.x-p.x,anchor.y-p.y);ctx.lineTo(0,0);
          ctx.strokeStyle=o.tint||tint;ctx.lineWidth=Math.max(1,1.7*unit);ctx.stroke()
        }
        if(o.portrait)portrait(icon,{x:0,y:0,r:size/2,enter:o.enter??1,tint:o.tint||tint,light:o.light||0});
        else badge(icon,{x:0,y:0,width:size,enter:o.enter??1,shine:o.shine??-1});
      });
      return p
    }
    function route(points,o={}){
      const start=clamp(o.from??0),end=clamp(o.travel??1);
      const here=path(points,end),p=point(here),ink=o.color||tint;
      const thickness=o.width||Math.max(2,7*unit);
      if(end>start&&alpha>0&&points.length>1){
        const line=[];
        // Split in image space (including every turn), then reproject the whole route for this camera.
        let total=0;
        const dist=points.map(([u,v],i)=>{
          if(i)total+=Math.hypot((u-points[i-1][0])*image.width,(v-points[i-1][1])*image.height);
          return total
        });
        const stops=[start,...dist.slice(1,-1).map(d=>d/(total||1)).filter(q=>q>start&&q<end),end];
        for(let n=1;n<stops.length;n++){
          const a=stops[n-1],b=stops[n],count=Math.max(1,Math.ceil((b-a)*66));
          for(let j=n===1?0:1;j<=count;j++)line.push(point(path(points,a+(b-a)*j/count)))
        }
        if(!o.icon&&o.arrow!==false&&o.occlude!==false){
          while(line.length>1&&objects.some(q=>Math.hypot(q.x-line.at(-1).x,q.y-line.at(-1).y)<q.r+2.2*thickness))line.pop();
        }
        if(line.length>1)layer({alpha:alpha*(o.alpha??1)},()=>{
          poly(base);ctx.clip();
          if(o.occlude!==false)for(const marker of objects){
            poly(base);ctx.moveTo(marker.x+marker.r,marker.y);ctx.arc(marker.x,marker.y,marker.r,0,2*pi);
            ctx.clip('evenodd')
          }
          ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath();
          for(const [i,q] of line.entries()){if(i)ctx.lineTo(q.x,q.y);else ctx.moveTo(q.x,q.y)}
          ctx.setLineDash(o.dash||[]);ctx.lineDashOffset=o.offset||0;
          ctx.strokeStyle='rgba(2,12,19,.74)';ctx.lineWidth=thickness*1.95;ctx.stroke();
          ctx.strokeStyle=ink;ctx.lineWidth=thickness;ctx.shadowColor=ink;ctx.shadowBlur=thickness;ctx.stroke();
          ctx.shadowBlur=0;ctx.lineWidth=thickness*.31;ctx.strokeStyle='rgba(255,255,245,.76)';ctx.stroke();
          if(o.arrow!==false&&!o.icon){
            const q=line[Math.max(0,line.length-3)],head=line.at(-1),a=Math.atan2(head.y-q.y,head.x-q.x);
            layer({x:head.x,y:head.y,angle:a,scale:thickness},()=>{
              ctx.setLineDash([]);ctx.fillStyle=ink;ctx.beginPath();ctx.moveTo(1.5,0);
              ctx.lineTo(-2.7,-2.1);ctx.lineTo(-1.7,0);ctx.lineTo(-2.7,2.1);ctx.closePath();ctx.fill()
            })
          }
        })
      }
      if(o.icon)pin(o.icon,here,{...o,portrait:o.portrait!==false});
      return {...p,uv:here}
    }
    function lens(uv,o={}){
      const center=point(uv),radius=o.r??side*.19;
      if(!center.inside||radius<=0||alpha<=0||o.enter===0)return center;
      const zoom=Math.max(.1,o.zoom??2),tx=o.x??center.x,ty=o.y??center.y;
      const color=o.tint||tint,amount=clamp(o.enter??1);
      layer({alpha:alpha*(o.alpha??1)*amount},()=>{
        const dx=tx-center.x,dy=ty-center.y,d=Math.hypot(dx,dy);
        if(d>radius){
          const f=1-radius/d;
          ctx.beginPath();ctx.moveTo(center.x,center.y);ctx.lineTo(center.x+dx*f,center.y+dy*f);
          ctx.lineWidth=2*unit;ctx.strokeStyle=color;ctx.stroke();
          ctx.beginPath();ctx.arc(center.x,center.y,6*unit,0,2*pi);ctx.stroke();
        }
        layer({x:tx,y:ty,scale:.8+.2*ease(amount,'settle')},()=>{
          ctx.shadowBlur=radius*.28;ctx.shadowColor='rgba(0,0,0,.40)';
          ctx.beginPath();ctx.arc(0,0,radius,0,2*pi);ctx.fillStyle=o.background||'#0F1B25';ctx.fill();
          ctx.strokeStyle=color;ctx.lineWidth=Math.max(2,radius*.036);ctx.stroke();
          ctx.shadowColor='transparent';
          ctx.beginPath();ctx.arc(0,0,radius*.97,0,2*pi);ctx.clip();
          const factor=zoom*center.scale*model.w/(image.width*model.view[2]);
          ctx.drawImage(image,-uv[0]*image.width*factor,-uv[1]*image.height*factor,image.width*factor,image.height*factor)
        })
      });
      return center
    }
    const tools={point,route,pin,lens,at:(points,t)=>point(path(points,t))};
    if(alpha<=0)return tools;
    const coordinates=[w,h,model.yaw,model.tilt,model.roll,options.distance,options.rise,...view,options.light,options.exposure].join(':');
    if(!last||last.image!==image||last.key!==coordinates||last.heightMap!==depth){
      const density=clamp(Math.round(Math.max(w,h)/15),14,68);
      const N=depth?density:6,stride=N+1,vertices=new Float32Array(stride*stride*7),indices=new Uint16Array(N*N*6);
      let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
      const azimuth=(options.light??-.95)-model.yaw;
      for(let j=0;j<=N;j++)for(let i=0;i<=N;i++){
        const u=u0+uw*i/N,v=v0+vh*j/N,k=j*stride+i,at=k*7;
        const p=point([u,v]);
        minX=Math.min(minX,p.x-x);minY=Math.min(minY,p.y-y);
        maxX=Math.max(maxX,p.x-x);maxY=Math.max(maxY,p.y-y);
        const dx=(lift(u+uw/N,v)-lift(u-uw/N,v))*N/(w*2);
        const dy=(lift(u,v+vh/N)-lift(u,v-vh/N))*N/(h*2);
        const lambert=(1.-Math.cos(azimuth)*dx-Math.sin(azimuth)*dy)/Math.hypot(1,dx,dy);
        const lit=clamp((.58+.47*lambert)*(options.exposure??1),.32,1.48);
        vertices.set([p.x-x,p.y-y,p.z,p.scale,u,v,lit],at);
        if(i<N&&j<N)indices.set([k,k+1,k+stride,k+1,k+stride+1,k+stride],6*(j*N+i));
      }
      const rw=maxX-minX,rh=maxY-minY;
      const quality=Math.min(1.2,1512/Math.max(rw,rh));
      const pixels=Math.max(2,Math.ceil(rw*quality)),rows=Math.max(2,Math.ceil(rh*quality));
      for(let i=0;i<vertices.length;i+=7){vertices[i]=2*(vertices[i]-minX)/rw-1;vertices[i+1]=1-2*(vertices[i+1]-minY)/rh}
      const texture=surfaceData(image);
      let canvas;
      if(gpu===undefined){try{gpu=gpuRenderer()}catch{gpu=null}}
      if(gpu){
        try{canvas=gpu(texture,vertices,indices,pixels,rows);gpuCount++}
        catch{gpu=null}
      }
      if(!canvas){canvas=raster(texture,vertices,indices,pixels,rows);softCount++}
      if(depth)terrainCount++;
      last={image,key:coordinates,heightMap:depth,canvas,minX,minY,rw,rh}
    }
    layer({alpha},()=>{
      if(cut){
        const brass=ctx.createLinearGradient(x-w*.51,y-h*.38,x+w*.46,y+h*.42);
        const edge=gold?['#724325','#FFEEB9','#B67D37','#F4C983','#82562B']:
          ['#566373','#F9FBFF','#8496A4','#E6EFF6','#384552'];
        [0,.2,.43,.73,1].forEach((p,i)=>brass.addColorStop(p,edge[i]));
        ctx.lineJoin='round';
        const bottom=corners.map(p=>project(p,-thickness,false));
        ctx.save();ctx.shadowColor='rgba(0,0,0,.84)';ctx.shadowBlur=side*.11;ctx.shadowOffsetY=side*.076;
        poly(bottom,'#07101B');ctx.restore();
        for(let j=0;j<4;j++){
          const k=(j+1)%4;
          const a=base[j],b=base[k],d=bottom[j];
          if((b.x-a.x)*(d.y-a.y)-(b.y-a.y)*(d.x-a.x)>0)continue;
          poly([a,b,bottom[k],d],j%2?(gold?'#46372E':'#77818C'):'#1A2230',brass,2.4*unit)
        }
        poly(corners.map(p=>project(p,-thickness*.72,false)),null,brass,3*unit);
        poly(base,'#0B1A22',brass,10*unit);
      }
      ctx.drawImage(last.canvas,x+last.minX,y+last.minY,last.rw,last.rh);
      if(cut){
        const line=corners.map(p=>point(p));
        ctx.save();ctx.globalAlpha*=.90;poly(line,null,'#112632',5*unit);poly(line,null,tint,1.5*unit);ctx.restore();
        for(let j=0;j<4;j++){
          const a=line[j],b=line[(j+1)%4],d=line[(j+3)%4];
          ctx.beginPath();ctx.moveTo(a.x+.09*(b.x-a.x),a.y+.09*(b.y-a.y));ctx.lineTo(a.x,a.y);
          ctx.lineTo(a.x+.09*(d.x-a.x),a.y+.09*(d.y-a.y));
          ctx.strokeStyle=gold?'#FFF2C4':'#FAFDFF';ctx.lineWidth=3.7*unit;ctx.stroke()
        }
      }
    });
    onUse(image);
    return tools
  }
  function cast(image,{x=0,y=0,width=480,alpha=1,pivot=[.5,.5],angle=0,enter=1,depth=0,
      tint='#FFDE9B',rim=.018,sweep=-1,facing=1}={}){
    if(!image||enter<=0||alpha<=0||width<=0)return;
    const art=surfaceData(image);
    if(!art.crop){
      const {w,h,rgba}=art;
      let l=w,t=h,r=-1,b=-1;
      for(let i=0;i<w*h;i++)if(rgba[i*4+3]>20){const u=i%w,v=(i/w)|0;l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v)}
      if(r<l||b<t)return;
      const cw=r-l+1,ch=b-t+1;
      const dest=motionSurface(cw,ch);
      dest.drawImage(art.canvas,l,t,cw,ch,0,0,cw,ch);
      art.crop=dest.canvas;
    }
    const cut=art.crop,hh=width*cut.height/cut.width;
    const u=clamp(enter);
    layer({x,y,angle,scale:.88+.12*ease(u,'out'),alpha:alpha*ease(u,'out')},()=>{
      ctx.scale(facing<0?-1:1,1);
      const ox=width*(.5-pivot[0]),oy=hh*(.5-pivot[1]);
      ctx.save();
      ctx.shadowColor='rgba(0,5,15,.64)';ctx.shadowOffsetX=width*.014;ctx.shadowOffsetY=width*.035;ctx.shadowBlur=width*.065;
      ctx.drawImage(cut,ox-width/2,oy-hh/2,width,hh);ctx.restore();
      if(rim>0){
        ctx.save();ctx.shadowColor=tint;ctx.shadowBlur=width*rim*.67;ctx.shadowOffsetX=-width*rim*.47;
        ctx.drawImage(cut,ox-width/2,oy-hh/2,width,hh);ctx.restore()
      }
      if(depth>0||sweep>=0)relief(cut,{x:ox,y:oy,width,height:hh,depth,sweep,light:tint});
    });
    onUse(image)
  }
  return {tools:{board,cast},stats:()=>({acceleratedBoards:gpuCount,softwareBoards:softCount,heightFields:terrainCount})};
}
