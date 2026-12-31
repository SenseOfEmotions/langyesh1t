'use strict';
window.motionNotes=(()=>{
  const $node=(tag,style='',label='')=>{
    const n=document.createElement(tag);
    if(style)n.className=style;
    if(label)n.textContent=label;
    return n;
  };
  const send=payload=>studioChat.post('/api/motion-notes',payload);
  const button=(label,fn,kind='small')=>{
    const b=$node('button',kind,label);b.type='button';b.addEventListener('click',fn);return b;
  };
  const kinds=[['keep','沿用'],['avoid','避开'],['off','停用']];
  const choice=(label,values,current)=>{
    const select=$node('select');
    select.setAttribute('aria-label',label);
    for(const raw of values){
      const [value,caption]=Array.isArray(raw)?raw:[raw,raw];
      select.add(new Option(caption,value));
    }
    select.value=current;
    return select;
  };
  const showTime=sec=>Math.floor(sec/60)+':'+(sec%60).toFixed(1).padStart(4,'0');
  const sourceLine=row=>[row.sourceName,Number.isFinite(row.sourceAt)?showTime(row.sourceAt):null].filter(Boolean).join(' · ');
  function enlarge(row,src){
    const viewer=$node('dialog','me-dialog me-preview');
    const top=$node('div','me-line'),img=$node('img');
    viewer.setAttribute('aria-label',row.name+'示意图');
    top.append($node('h2','',row.name),button('返回偏好',()=>viewer.close(),'subtle'));
    img.src=src;img.alt=row.name;
    viewer.append(top,img,$node('p','',row.note));
    viewer.onclose=()=>viewer.remove();document.body.append(viewer);viewer.showModal();
  }
  const suggestion=value=>String(value||'').replace(/(?:第|从|到|在)?(?:\d{1,2}[:：]\d{2}(?:[.]\d+)?|\d+(?:[.]\d+)?\s*秒)(?:\s*[-至到—]\s*\d+(?:[.]\d+)?秒)?(?:附近|处|开始)?/gu,'')
    .replace(/(?:画面|屏幕)?[（(]\s*(?:0?\.\d+|\d{2,4})[，, ]+\s*(?:0?\.\d+|\d{2,4})\s*[)）]/gu,'')
    .replace(/「[^」]{1,35}」/g,'本片关键词').replace(/(?:原版|上次|本次)?(?:试镜|方案)\s*[AB]\s*版?/gi,'').trim();
  const commit=async(payload,onDone,notify)=>{
    try{const response=await send(payload);onDone(response);return true}
    catch(error){notify.textContent=error.message;return false}
  };
  async function edit({entry,job,refresh,at}={}){
    const row=entry||{},film=job?.result?.director;
    const concept=film?.concepts?.[(film.winner||1)-1];
    let data;
    try{data=await send({action:'list'})}catch(error){toast(error.message);return}
    const dialog=$node('dialog','me-dialog');
    dialog.setAttribute('aria-label',row.id?'编辑动效经验':'记下动效做法');
    const form=$node('form','me-editor');
    const head=$node('div','me-line');
    const cancel=()=>dialog.close();
    head.append($node('h2','',row.id?'编辑动效经验':'记下动效做法'),button('取消',cancel,'subtle'));
    const fields={},add=(key,label,input)=>{
      const wrap=$node('label','me-field');
      wrap.append($node('span','',label),input);fields[key]=input;
      input.name=key;
      return wrap;
    };
    function text(key,label,placeholder,max,value,multi=false){
      const el=$node(multi?'textarea':'input');
      el.placeholder=placeholder;el.maxLength=max;
      if(multi)el.rows=3;
      el.value=(value||'').slice(0,max);
      return add(key,label,el);
    }
    form.append(head);
    if(row.sourceName||job)form.append($node('div','me-muted',row.sourceName?sourceLine(row):
      [film?.topic||job.name,Number.isFinite(at)?showTime(at):''].filter(Boolean).join(' · ')));
    const topic=row.topic||(data.topics.includes(film?.genre)?film.genre:'通用');
    const bin=$node('div','me-line me-picks');
    bin.append(add('state','倾向',choice('倾向',kinds,row.state||'keep')),
      add('topic','题材',choice('题材',data.topics,topic)),
      add('use','适合的段落',choice('适合的段落',data.uses,row.use||'整体')));
    form.append(bin,text('note',job?'想留下的做法（可改）':'想记住什么','例如，路线变更时收回原来的箭头，让头像转向新目标。',170,row.note||suggestion(concept?.visual),true));
    fields.note.required=true;
    if(job&&Number.isFinite(at)){
      const opt=$node('label','me-attach'),include=$node('input');
      include.type='checkbox';include.name='includeFrame';
      opt.append(include,document.createTextNode('附上 '+showTime(at)+' 这一帧，匹配时供模型参考'));
      form.append(opt)
    }
    const more=$node('details','me-more');
    more.open=!!entry;
    more.append($node('summary','','名称、匹配词和可变部分（选填）'),
      text('name','名称','留空时从做法中提取',36,row.name||concept?.concept),
      text('tags','匹配词','例如，转线、视野、路径。任一命中即可',110,row.tags),
      text('adapt','每次可以换什么','例如，颜色、取景和切入的方向跟着原画走。',100,row.adapt));
    const foot=$node('div','me-line');
    const notice=$node('div','me-muted','只记做法。下一条片的素材、时长和位置重新判断。');
    notice.setAttribute('role','status');
    const save=$node('button','primary me-save','保存经验');save.type='submit';
    foot.append(notice,save);form.append(more,foot);
    const focus=document.activeElement;
    const finish=next=>{dialog.close();refresh?.(next);toast('已保存到我的偏好')};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(save.disabled)return;
      save.disabled=true;
      const payload={action:'save',...Object.fromEntries(new FormData(form)),id:row.id,revision:row.revision};
      payload.includeFrame=payload.includeFrame==='on';
      if(job){payload.source=job.id;if(Number.isFinite(at))payload.at=at}
      if(!await commit(payload,finish,notice))save.disabled=false;
    };
    dialog.onclose=()=>{dialog.remove();if(focus?.isConnected)focus.focus()};
    dialog.append(form);document.body.append(dialog);dialog.showModal();
    fields.note.focus();fields.note.select();
  }
  function openWork(job,container){
    if(job.status!=='已完成'||!job.result?.director||container.querySelector('.me-add'))return;
    container.append(button('记下做法',()=>{
      const player=document.querySelector('#modalBody video');
      const current=player?.currentSrc||player?.src;
      const at=current&&current.includes('/api/result/'+job.id)&&player.currentTime>=0&&player.currentTime<player.duration?player.currentTime:undefined;
      edit({job,at});
    },'small me-add'));
  }
  function mount(root){
    if(!root||root.querySelector('.me-card'))return;
    const box=$node('section','surface-card me-card'),header=$node('div','me-line');
    const title=$node('h2','','动效经验');
    header.append(title,button('＋ 记一条',()=>edit({refresh:draw}),'small'));
    const note=$node('p','me-muted','按本片内容匹配做法，最多附一张示意图。关闭个人偏好或限定参考来源后，不会自动带入。');
    note.setAttribute('role','status');
    const list=$node('div','me-list');let busy=false;
    box.append(header,note,list);root.prepend(box);
    function draw(result){
      if(!box.isConnected)return;
      list.replaceChildren();
      title.textContent='动效经验'+(result.items.length?' · '+result.items.length:'');
      if(!result.items.length)list.append($node('p','me-muted','可从作品的剪辑取舍里点「记下做法」，也可以直接写一句。'));
      const rank=r=>r.state==='off'?3:r.stills&&r.state==='keep'?0:r.state==='keep'?1:2;
      for(const row of [...result.items].sort((a,b)=>rank(a)-rank(b))){
        const item=$node('div','me-item');item.dataset.preference=row.state;
        const content=$node('div','me-copy'),tools=$node('div','me-line me-tools');
        content.append($node('strong','',row.name),$node('span','me-muted','　'+row.topic+' · '+row.use));
        content.append($node('p','',row.note));
        const detail=[row.adapt?'可变化的部分　'+row.adapt:'',sourceLine(row)].filter(Boolean).join('　');
        if(detail)content.append($node('small','me-muted',detail));
        if(row.stills){
          const src='/api/motion-still/'+row.id;
          const a=button('',()=>enlarge(row,src),'me-still');
          const img=$node('img');img.src=src;img.loading='lazy';img.alt='放大查看「'+row.name+'」';
          a.append(img);item.append(a)
        }
        const selector=choice(row.name+'的倾向',kinds,row.state);
        const change=async(payload,label)=>{
          if(busy){selector.value=row.state;return}
          busy=true;selector.disabled=true;
          const ok=await commit({id:row.id,revision:row.revision,...payload},next=>{draw(next);note.textContent=label},note);
          if(!ok){selector.disabled=false;selector.value=row.state}
          busy=false
        };
        selector.onchange=()=>change({action:'state',state:selector.value},'已更新，下次创作生效。');
        tools.append(selector,button('编辑',()=>edit({entry:row,refresh:draw}),'subtle'),
          button('移除',()=>{if(confirm('移除「'+row.name+'」这条经验？原作品和已保存的预设都会保留。'))change({action:'remove'},'已移除这条经验。')},'subtle'));
        item.append(content,tools);list.append(item);
      }
    }
    send({action:'list'}).then(draw).catch(e=>{note.textContent=e.message});
  }
  return {mount,openWork};
})();
