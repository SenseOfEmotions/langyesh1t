'use strict';
class MapTable {
  constructor(image, heightMap) {
    const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=900;
    const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:false,preserveDrawingBuffer:true});
    if(!gl) throw Error('WebGL terrain unavailable');
    this.canvas=canvas;this.gl=gl;
    const program=gl.createProgram();
    const vertex=`#version 300 es
      precision highp float;
      in vec3 mesh;
      out vec2 uv; out float high;
      uniform vec4 camera; uniform vec4 angle; uniform float level;
      void main(){
        uv=mesh.xy; high=mesh.z;
        vec2 d=(uv-.5)*vec2(1.,.905);
        vec2 p=vec2(d.x*angle.x-d.y*angle.y, d.x*angle.y+d.y*angle.x);
        float z=mesh.z+level;
        float vertical=p.y*angle.z-z*angle.w;
        float depth=p.y*angle.w+z*angle.z;
        float w=1.-depth*camera.w;
        vec2 origin=vec2(camera.x/640.-1.,1.-camera.y/360.);
        gl_Position=vec4(origin*w+vec2(p.x*camera.z/640.,-vertical*camera.z/360.),-depth*.75,w);
      }`;
    const fragment=`#version 300 es
      precision highp float;
      in vec2 uv;in float high;out vec4 fragmentColor;uniform sampler2D tex;
      uniform vec3 style;uniform float level;
      void main(){
        vec4 p=texture(tex,uv);
        if(p.a<.44)discard;
        float l=dot(p.rgb,vec3(.299,.587,.114));
        vec3 c;
        if(level<-.0001){
          float ledge=.55+.45*cos(level*530.);
          c=mix(vec3(.10,.14,.16),vec3(.40,.43,.37),ledge*.56+.52*l);
        }else{
          vec3 film=mix(vec3(.028,.09,.105),vec3(.82,.82,.60),pow(l,.91));
          c=mix(p.rgb,film,style.x);
          c*=1.02+high*1.6;
          c=mix(c,(vec3(.78,.75,.63)+p.rgb*.24)*(.56+.45*l),style.y);
        }
        fragmentColor=vec4(c,1.);
      }`;
    for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(program,s);
    }
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
    const mini=document.createElement('canvas');const n=100;mini.width=n+1;mini.height=n+1;
    const cx=mini.getContext('2d',{willReadFrequently:true});cx.drawImage(heightMap||image,0,0,n+1,n+1);
    const dat=cx.getImageData(0,0,n+1,n+1).data;const vertexData=[],idx=[];
    this.height=new Float32Array((n+1)*(n+1));this.n=n;
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
      const k=j*(n+1)+i,b=4*k,lum=(dat[b]*.3+dat[b+1]*.58+dat[b+2]*.12)/255;
      const z=heightMap?lum*.082:.008+Math.max(0,lum-.22)*.044+(dat[b+1]-dat[b+2])/255*.022;
      this.height[k]=z;vertexData.push(i/n,j/n,z);
      if(i<n&&j<n)idx.push(k,k+1,k+n+1,k+1,k+n+2,k+n+1);
    }
    const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertexData),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(program,'mesh');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);
    const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW);this.count=idx.length;
    const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    this.uniform={};for(const k of ['camera','angle','level','style'])this.uniform[k]=gl.getUniformLocation(program,k);
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clearColor(0,0,0,0);
  }
  sample(u,v){
    const ix=Math.max(0,Math.min(this.n,Math.round(u*this.n))),iy=Math.max(0,Math.min(this.n,Math.round(v*this.n)));
    return this.height[iy*(this.n+1)+ix];
  }
  point(c,u,v,lift=0){
    const [cx,cy,size,yaw,pitch,persp]=c,dx=u-.5,dy=(v-.5)*.905,z=this.sample(u,v)+lift;
    const x=dx*Math.cos(yaw)-dy*Math.sin(yaw),y=dx*Math.sin(yaw)+dy*Math.cos(yaw);
    const k=size/(1-(y*Math.sin(pitch)+z*Math.cos(pitch))*persp);
    return [cx+x*k,cy+(y*Math.cos(pitch)-z*Math.sin(pitch))*k];
  }
  draw(c,paper=false) {
    const gl=this.gl,u=this.uniform,[cx,cy,size,yaw,pitch,persp]=c;
    gl.viewport(0,0,this.canvas.width,this.canvas.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(u.camera,cx,cy,size,persp);gl.uniform4f(u.angle,Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch));
    gl.uniform3f(u.style,paper?.53:.28,paper?.20:0,0);
    for(const z of [-.045,-.034,-.022,-.01,0]){
      gl.uniform1f(u.level,z);gl.drawElements(gl.TRIANGLES,this.count,gl.UNSIGNED_SHORT,0);
    }
    return this.canvas;
  }
}
