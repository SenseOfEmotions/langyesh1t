function makeGL(w,h,premultiplied){
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,depth:true,premultipliedAlpha:premultiplied,preserveDrawingBuffer:true});
  if(!gl)throw Error('WebGL2 is required for the combined terrain and equipment layers');
  gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);return [canvas,gl]
}
function programOf(gl,vs,fs){
  const p=gl.createProgram();
  for(const [ty,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const s=gl.createShader(ty);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s)
  }
  gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));gl.useProgram(p);return p
}
function uploadTexture(gl,im,repeatX=false){
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,repeatX?gl.REPEAT:gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.generateMipmap(gl.TEXTURE_2D);
  return tex
}
function useTex(gl,p,name,unit,tex){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(gl.getUniformLocation(p,name),unit)}
function vertexBuffer(gl,data){const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);return b}
class ArmoryDeck{
  constructor(vs,fs,vertices,environment,faces,etches){
    [this.canvas,this.gl]=makeGL(1600,900,true);const gl=this.gl,p=programOf(gl,vs,fs);this.p=p;vertexBuffer(gl,vertices);this.count=vertices.length/9;
    for(const [name,n,offset] of [['model',3,0],['normal',3,3],['uv0',2,6],['part',1,8]]){const a=gl.getAttribLocation(p,name);gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,n,gl.FLOAT,false,36,offset*4)}
    this.faces={};this.etches={};for(const k of Object.keys(faces)){this.faces[k]=uploadTexture(gl,faces[k]);this.etches[k]=uploadTexture(gl,etches[k])}
    useTex(gl,p,'env',4,uploadTexture(gl,environment,true));this.u={};for(const n of ['rot','center','width','depth','distance_cam','alloy','opacity','beam','unfunded','fill'])this.u[n]=gl.getUniformLocation(p,n);
    gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  }
  begin(){this.gl.clear(this.gl.COLOR_BUFFER_BIT|this.gl.DEPTH_BUFFER_BIT)}
  card(front,back,x,y,w,pitch,yaw,roll,depth,alpha,beam,missing=0,fill=1){
    if(alpha<=.004)return;const gl=this.gl,p=this.p,u=this.u;
    for(const [n,unit,tex] of [['front_art',0,this.faces[front]],['back_art',1,this.faces[back]],['front_h',2,this.etches[front]],['back_h',3,this.etches[back]]])useTex(gl,p,n,unit,tex);
    const a=pitch*Math.PI/180,b=yaw*Math.PI/180,c=roll*Math.PI/180,sa=Math.sin(a),sb=Math.sin(b),sc=Math.sin(c),A=Math.cos(a),B=Math.cos(b),C=Math.cos(c);
    gl.uniformMatrix3fv(u.rot,false,new Float32Array([C*B,sc*B,-sb,C*sb*sa-sc*A,sc*sb*sa+C*A,B*sa,C*sb*A+sc*sa,sc*sb*A-C*sa,B*A]));
    gl.uniform2f(u.center,x,y);gl.uniform1f(u.width,w);gl.uniform1f(u.depth,depth);gl.uniform1f(u.distance_cam,1450);
    const alloy=front==='1422'?[.44,.57,.64]:front==='1233'?[.63,.50,.64]:[.73,.54,.27];
    gl.uniform3fv(u.alloy,alloy);gl.uniform1f(u.opacity,alpha);gl.uniform1f(u.beam,beam);gl.uniform1f(u.unfunded,missing);gl.uniform1f(u.fill,fill);gl.drawArrays(gl.TRIANGLES,0,this.count)
  }
  finish(){return this.canvas}
}
