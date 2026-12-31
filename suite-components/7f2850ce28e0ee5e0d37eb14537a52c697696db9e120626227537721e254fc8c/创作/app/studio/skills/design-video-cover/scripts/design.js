// Starter only. Inspect the photo, then replace this art direction and BOTH layouts in your copy.
function makeDesign(S,A,job){
  const {cover,place,fade,light,type,grain}=S;
  return ({c,W,H,polish,fx,layout,copy})=>{
    const v=H>W;
    c.fillStyle='#101218';c.fillRect(0,0,W,H);
    place(c,layout.照片,[W/2,H/2],d=>cover(d,A.photo,0,0,W,H,v?.55:.7,v?.32:.5));
    c.fillStyle=fade(c.createLinearGradient(0,H,v?0:W,v?0:H),[[0,'#070912f7'],[v?.25:.32,'#070912bf'],[v?.6:.86,'#07091200']]);
    c.fillRect(0,0,W,H);
    if(polish)light(c,W*.81,H*.19,400,405,'#ffb04e',.21*fx.光影);
    const face='"Microsoft YaHei","PingFang SC",sans-serif', normal={weight:900,face,align:0};
    const accent='#ffcb72';
    place(c,layout.标题,v?[440,923]:[340,560],d=>{
      const top=v?776:296;
      if(copy.引题){
        d.fillStyle=accent;d.fillRect(68,top+2,39,5);
        type(d,copy.引题,[125,top-14,392,34],{...normal,track:.1,color:'#fffaf0'});
      }
      type(d,copy.上句,v?[60,842,780,118]:[58,368,570,161],{...normal,color:'#fffcf2'});
      type(d,copy.下句,v?[60,986,775,133]:[58,568,628,166],{...normal,color:accent});
    });
    if(polish)grain(c,7*fx.颗粒);
  };
}
