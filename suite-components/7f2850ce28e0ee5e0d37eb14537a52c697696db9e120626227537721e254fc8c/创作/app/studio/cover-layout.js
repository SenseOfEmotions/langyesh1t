// Render the film-specific layout, including the approved glyphs, without any remote assets.
function makeDesign(S, A, job) {
  const factor=job.scale;
  function wrap(c,word,text,w,h){
    const vertical=word.direction==='vertical';
    const face=JSON.stringify(word.face)+',"Microsoft YaHei","PingFang SC",sans-serif';
    const weight=/regular|常规|正文/i.test(word.face)?500:800;
    const width=vertical?h:w, height=vertical?w:h, margin=word.stroke*.9+1;
    const parts=text.trim().split('\n');
    function fit(size){
      c.font=weight+' '+size+'px '+face;
      const lines=[];
      for(const part of parts){
        const length=s=>vertical?Array.from(s).length*size:c.measureText(s).width;
        const room=Math.max(1,width-2*margin);
        const tokens=[];
        for(const ch of part.match(/[A-Za-z0-9]+(?:[.:%×/-][A-Za-z0-9]+)*[%％]?|./gu)||[]){
          if(tokens.length&&'，。、：；！？%％）】》」!?.,:'.includes(ch))tokens[tokens.length-1]+=ch;
          else if(length(ch)>room)tokens.push(...Array.from(ch));
          else tokens.push(ch);
        }
        let rows=[[]];
        for(const t of tokens){
          let row=rows[rows.length-1];
          if(row.length&&length(row.join('')+t)>room){row=[];rows.push(row)}
          row.push(t);
        }
        // Balance the last phrase instead of stranding a question mark or a lone character.
        for(let i=rows.length-1;i>0;i--){
          const all=rows[i-1].concat(rows[i]);
          let best=Infinity;
          for(let k=1;k<all.length;k++){
            const left=all.slice(0,k).join('').trim(),right=all.slice(k).join('').trim();
            const l=length(left),r=length(right);
            if(!left||!right||Math.max(l,r)>room)continue;
            const score=Math.abs(l-r)+(left.match(/[（《「【·]$/)||right.match(/^[·，。！？]/)?width:0);
            if(score<best){best=score;rows[i-1]=all.slice(0,k);rows[i]=all.slice(k)}
          }
        }
        lines.push(...rows.map(r=>r.join('').trim()).filter(Boolean));
      }
      const pitch=size*1.09 + margin;
      const span=pitch*lines.length;
      return {lines,pitch,size,span,ok:span<=height && size+2*margin<=width};
    }
    let lo=1,hi=Math.max(3,Math.min(675,Math.round(word.size*.9)));
    while(lo<hi){
      const mid=Math.ceil((lo+hi)/2);
      if(fit(mid).ok)lo=mid;else hi=mid-1;
    }
    return fit(lo);
  }
  function lettering(c,word,text,x,y,w,h,strength) {
    if(!text.trim())return;
    const {lines,pitch,size,span}=wrap(c,word,text,w,h);
    const vert=word.direction==='vertical';
    const align={left:0,center:.5,right:1}[word.align]??.5;
    c.textBaseline='middle';c.textAlign='center';c.lineJoin='round';
    c.fillStyle=word.color;c.strokeStyle=word.outline;
    c.lineWidth=Math.max(.2,Math.min(size/6,word.stroke*1.8));
    const phrase=word.accent?.phrase,at=phrase?lines.join('').indexOf(phrase):-1;
    let pos=0;
    const show=(s,cx,cy,max)=>{
      c.save();
      if(word.shadow){
        const scale=Math.hypot(c.getTransform().a,c.getTransform().b);
        c.shadowColor='rgba(4,8,17,.75)';c.shadowBlur=(2+strength*4)*scale;
        c.shadowOffsetY=(1+strength*3)*scale;
      }
      if(word.stroke>0){c.strokeText(s,cx,cy,max);c.shadowColor='transparent'}
      c.fillText(s,cx,cy,max);
      if(at>=0 && at<pos+s.length && at+phrase.length>pos){
        const a=Math.max(0,at-pos),b=Math.min(s.length,at+phrase.length-pos);
        const span=c.measureText(s).width, scale=Math.min(1,max/Math.max(1,span));
        c.translate(cx-span*scale/2,cy);c.scale(scale,1);c.textAlign='left';
        c.fillStyle=word.accent.color;c.shadowColor='transparent';
        c.fillText(s.slice(a,b),c.measureText(s.slice(0,a)).width,0);
      }
      pos+=s.length;c.restore();
    };
    lines.forEach((line,index)=>{
      if(vert){
        const chars=Array.from(line);
        const cx=x+(w-span)*align+span-pitch*(index+.5);
        chars.forEach((ch,j)=>show(ch,cx,y+(h-size*chars.length)/2+size*(j+.5),size));
      }else{
        const real=Math.min(w,c.measureText(line).width);
        const cx=x+(w-real)*align+real/2;
        show(line,cx,y+(h-span)/2+(index+.5)*pitch,Math.max(1,w-c.lineWidth));
      }
    });
  }
  return ({c,W,H,ratio,copy,fx,layout,polish})=>{
    const design=job.designs[ratio];
    c.fillStyle=design.background;
    c.fillRect(0,0,W,H);
    const words=Object.fromEntries(design.layers.filter(l=>l.word).map(l=>[l.word,l]));
    for(const l of design.layers){
      const [x,y,w,h]=l.box.map(v=>v/factor);
      const pivot=l.pivot?l.pivot.map(v=>v/factor):[x+w/2,y+h/2];
      const original=words[l.group];
      const changed=original && original.initial!==copy[l.group];
      if(l.follows && (!copy[l.follows].trim() || (changed && l.glyphProof)))continue;
      const alpha=l.effect?(polish?fx[l.effect]??1:0):1;
      if(!alpha)continue;
      S.place(c,layout[l.group],pivot,d=>{
        d.translate(x+w/2,y+h/2);
        d.rotate(l.angle*Math.PI/180);
        if(l.word && changed){
          lettering(d,l,copy[l.word],-w/2,-h/2,w,h,polish?fx['字影']??1:0);
        }else{
          S.stamp(d,A[l.id],-w/2,-h/2,w,h,null,Math.min(alpha,1));
          if(alpha>1)S.stamp(d,A[l.id],-w/2,-h/2,w,h,null,alpha-1);
        }
      });
    }
  };
}

// Preview the current working copy, including unsaved type and per-orientation transforms.
function attachProofViews(){
  if(window.parent===window)return;
  const panel=document.createElement('div');
  panel.style.cssText='position:fixed;inset:0;z-index:50;display:none;align-items:center;justify-content:center;overflow:auto;background:#191b21;color:#f7f1dc;padding:12px';
  panel.setAttribute('role','region');
  document.body.append(panel);
  function render(mode){
    if(mode==='edit'){
      panel.style.display='none';panel.replaceChildren();
      document.querySelector('main').inert=false;return;
    }
    const isSmall=mode==='phone';
    const board=document.createElement('canvas');
    const w=isSmall?424:1444,h=isSmall?310:1170;
    board.width=w;board.height=h;
    board.style.cssText='max-width:100%;max-height:100%;object-fit:contain';
    const c=board.getContext('2d');
    c.imageSmoothingQuality='high';
    c.textAlign='left';c.fillStyle='#e7e7ee';
    c.font=(isSmall?'14':'23')+'px "Microsoft YaHei",sans-serif';
    for(const [i,polish] of (isSmall?[state.polish]:[false,true]).entries()){
      const y=isSmall?38:44+i*580;
      c.fillText((isSmall?'手机预览 · ':'')+(polish?'精修':'基础'),isSmall?8:14,y-14);
      for(const [j,r] of ratios.entries()){
        const width=isSmall?(j?192:208):(j?402:712);
        const canvas=window.renderCover(r,1,{...state,polish,layout:state.views[r]});
        const height=Math.round(width*canvas.height/canvas.width);
        c.drawImage(canvas,isSmall?(j?224:8):(j?742:12),y+(isSmall&&!j?50:0),width,height);
        if(!isSmall&&!j){
          const target=JOB.designs[r].layers.find(l=>l.word==='主标题'&&state.copy[l.word].trim())||
            JOB.designs[r].layers.find(l=>l.group==='主体');
          const [x0,y0,bw,bh]=target.box.map(v=>v/JOB.scale);
          const o=state.views[r][target.group];
          const x=Studio.clamp(x0+bw/2+o.dx-122,0,canvas.width-244);
          const top=Studio.clamp(y0+bh/2+o.dy-235,0,canvas.height-470);
          c.drawImage(canvas,x,top,244,470,1157,y,277,534);
        }
        canvas.width=canvas.height=1;
      }
    }
    document.querySelector('main').inert=true;
    panel.replaceChildren(board);panel.style.display='flex';
    panel.setAttribute('aria-label',isSmall?'当前横竖两版手机预览':'当前构图基础与精修对比');
  }
  window.addEventListener('message',event=>{
    const message=event.data;
    if(event.source!==window.parent||event.origin!=='http://'+location.host)return;
    if(message?.type==='cover-preview'&&['edit','phone','compare'].includes(message.mode)){
      inStudio=true;render(message.mode)
    }
  });
  window.parent.postMessage({type:'cover-ready'},'*');
}

let inStudio=false,sequence=0;
function saveInStudio(blob,name,view={ratio,polish:state.polish}){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const finish=(err,text)=>{
      clearTimeout(timer);window.removeEventListener('message',listen);
      if(err)reject(Error(err));else resolve(text);
    };
    const listen=event=>{
      if(event.source!==window.parent||event.origin!=='http://'+location.host)return;
      const m=event.data;
      if(m?.type==='cover-result'&&m.id===id)finish(m.error,m.text);
    };
    const timer=setTimeout(()=>finish('未收到创作台的保存回执，请检查本机服务。'),30000);
    window.addEventListener('message',listen);
    const ext=name.split('.').pop();
    window.parent.postMessage({type:'cover-save',id,ratio:view.ratio.replace(':','x'),mode:view.polish?'final':'base',ext,blob},'http://'+location.host);
  });
}
