'use strict';
window.creatorModels=(()=>{
  const key='langye.creator.tuning.v1',base={provider:'codex',model:'gpt-6.3-astra',effort:'persistent'};
  const levels={none:'关闭',minimal:'最小',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最大',ultra:'Ultra',persistent:'持续模式'};
  const titles={codex:'Codex',claude:'Claude Code',antigravity:'反重力'};
  const nice=id=>id.replace(/^gpt-/i,'GPT-').replace(/-(Astra|Sol|Terra|Luna)$/i,(_,v)=>' '+v[0].toUpperCase()+v.slice(1).toLowerCase());
  const cache=new Map(), memory=new Map();
  const read=()=>{try{const v=JSON.parse(localStorage.getItem(key)||'{}');return v&&typeof v==='object'?v:{}}catch{return {}}};
  function current(provider){
    const stored=memory.get(provider)||read()[provider];
    const fallback=provider==='codex'?base:{provider,model:'',effort:''};
    if(!stored||typeof stored.model!=='string'||typeof stored.effort!=='string')return {...fallback};
    return {provider,model:stored.model,effort:stored.effort}
  }
  function normalize(rows){
    const seen=new Set(),out=[];
    for(const raw of rows||[]){
      const row=typeof raw==='string'?{id:raw}:raw;
      if(!row||typeof row.id!=='string'||!/^[a-z0-9][a-z0-9._:/-]{0,160}$/i.test(row.id)||seen.has(row.id)||row.hidden)continue;
      seen.add(row.id);
      const efforts=[...new Set((row.efforts||[]).map(e=>typeof e==='string'?e:e?.effort||e?.reasoningEffort).filter(e=>Object.hasOwn(levels,e)))];
      out.push({id:row.id,fast:row.fast===true,default:row.default===true,name:nice(row.name||row.id),efforts,defaultEffort:efforts.includes(row.defaultEffort)?row.defaultEffort:''})
    }
    return out
  }
  function load(who,force=false){
    const old=cache.get(who);
    if(old?.pending)return old.pending;
    if(!force&&old?.until>Date.now())return Promise.resolve(old.rows);
    const entry={rows:old?.rows||[]};
    entry.pending=Promise.resolve().then(async()=>{
      try{
        const result=who==='codex'?await studioChat.post('/api/creator-models',{refresh:force}):
          await window.suiteCreatorCatalogue?.(who);
        const rows=normalize(result?.models);
        if(!rows.length)throw Error(result?.note||titles[who]+' 未返回可用模型。');
        entry.rows=rows;entry.until=Date.now()+60000;entry.error='';return rows
      }catch(err){
        entry.error=err.message||'模型列表暂时不可用。';return []
      }finally{entry.pending=null}
    });
    cache.set(who,entry);
    return entry.pending
  }
  function nameOf(v){
    if(!v.model)return titles[v.provider]+' · 跟随剪辑台';
    const model=cache.get(v.provider)?.rows.find(m=>m.id===v.model);
    return (model?.name||nice(v.model))+' · '+(levels[v.effort]||'模型默认')
  }
  function remember(v){
    const data=read(),prev=memory.get(v.provider)||data[v.provider]||{};
    const saved={...v,byModel:{...prev.byModel,...(v.model?{[v.model]:v.effort}:{})}};
    memory.set(v.provider,saved);
    data[v.provider]=saved;
    try{localStorage.setItem(key,JSON.stringify(data))}catch{toast('浏览器未能记住选择，仅本次页面有效。')}
    if(v.provider==='codex')window.suiteAETuning?.({...v});
    updateLabels()
  }
  function selectModel(who,row){
    if(!row)return remember({provider:who,model:'',effort:''});
    const previous=(memory.get(who)||read()[who])?.byModel?.[row.id];
    const preferred=previous??(row.id===base.model?'persistent':row.defaultEffort);
    remember({provider:who,model:row.id,effort:row.efforts.includes(preferred)?preferred:row.defaultEffort})
  }
  function snapshot(who){
    const v=current(who),rows=cache.get(who)?.rows;
    if(!v.model&&who!=='codex')return null;
    if(rows?.length){
      const match=rows.find(r=>r.id===v.model);
      if(!match||v.effort&&!match.efforts.includes(v.effort))throw Error('请在「更换」中重新选择可用模型和思考强度。')
    }
    return v
  }
  const el=(tag,cls,text)=>Object.assign(document.createElement(tag),{className:cls||'',textContent:text||''});
  function updateLabels(){
    for(const field of document.querySelectorAll('.creator-tuning')){
      const list=field._providers;
      if(!list?.length)continue;
      const label=list.map(w=>nameOf(current(w))).join('　/　');
      const summary=field.querySelector('output');
      const text=(list.length>1?'各出一版 · ':'')+label;
      if(summary.textContent!==text)summary.textContent=text;
      summary.title='更换模型和思考强度';
      const main=field.nextElementSibling?.querySelector('.send-main');
      if(main&&list.length===1&&list[0]==='codex'){
        main.title=field.dataset.original==='false'?'快速试剪 · '+label:'一键出片 · '+label+(field.dataset.direct==='true'?' · 轻量直出':' · 独立审片');main.setAttribute('aria-label',main.title)
      }
    }
  }
  function panel(who,multi){
    const wrap=el('div','ct-provider');
    const head=el('div','ct-line'),refresh=el('button','ct-refresh','刷新'),reset=el('button','ct-reset',who==='codex'?'恢复 6.3 持续':'跟随剪辑台');
    refresh.type=reset.type='button';
    const title=el('span','',multi?titles[who]+' 模型':'具体模型');
    head.append(title,refresh,reset);
    const model=el('select','ct-model'),effort=el('select','ct-effort'),line=el('label','ct-level');
    model.setAttribute('aria-label',titles[who]+' 具体模型');effort.setAttribute('aria-label',titles[who]+' 思考强度');
    line.append(el('span','','思考强度'),effort);
    const note=el('small','ct-note');note.setAttribute('role','status');
    wrap.append(head,model,line,note);
    const commit=()=>{remember({...current(who),model:model.value,effort:effort.value});paint()};
    const motion=window.lyEffortMotion?.select(wrap,line,effort,commit);
    let rows=[];
    const paint=()=>{
      const v=current(who),row=rows.find(r=>r.id===v.model);
      const opts=rows.map(r=>new Option(r.name,r.id));
      if(who!=='codex')opts.unshift(new Option('跟随剪辑台',''));
      if(!row&&v.model)opts.unshift(new Option(nice(v.model)+'（待核对）',v.model));
      model.replaceChildren(...opts);model.value=v.model;
      const choices=row?.efforts||[];
      const levelsList=[new Option(v.model?'模型默认':'跟随剪辑台',''),...choices.map(id=>new Option(levels[id],id))];
      if(v.effort&&!choices.includes(v.effort))levelsList.push(new Option((levels[v.effort]||v.effort)+'（待核对）',v.effort));
      effort.replaceChildren(...levelsList);effort.value=v.effort;
      effort.disabled=!choices.length;model.disabled=!rows.length;
      motion?.refresh(choices);
      note.textContent=cache.get(who)?.error||(!row&&v.model?'此型号当前不可用，请刷新或另选。':
        v.effort&&!choices.includes(v.effort)?'请重新选择此模型支持的强度。':
        row&&!choices.length?'该助手未提供可选思考档位，使用模型默认。':'');
      updateLabels()
    };
    const fill=async force=>{
      model.replaceChildren(new Option(nice(current(who).model)||'读取中…',''));
      model.disabled=effort.disabled=refresh.disabled=reset.disabled=true;
      motion?.refresh([]);
      note.textContent='正在读取可用模型…';
      rows=await load(who,force);refresh.disabled=reset.disabled=false;
      if(wrap.isConnected)paint()
    };
    refresh.onclick=()=>fill(true);
    model.onchange=()=>{motion?.stop();selectModel(who,rows.find(r=>r.id===model.value));paint()};
    effort.onchange=()=>{motion?.choose();commit()};
    reset.onclick=()=>{remember(who==='codex'?{...base}:{provider:who,model:'',effort:''});paint();motion?.reset()};
    fill(false);return wrap
  }
  function render(field){
    const body=field.querySelector('.ct-list'),providers=field._providers;
    const key=providers.join(',');
    if(!field.classList.contains('expanded')){body.replaceChildren();delete body.dataset.providers;return}
    if(body.dataset.providers===key)return;
    body.dataset.providers=key;
    body.replaceChildren(...providers.map(w=>panel(w,providers.length>1)))
    const pane=field.closest('.setup');
    if(pane)requestAnimationFrame(()=>{
      if(!field.isConnected||!field.classList.contains('expanded')||pane.scrollHeight<=pane.clientHeight)return;
      const submit=field.nextElementSibling;
      if(!submit)return;
      const gap=submit.getBoundingClientRect().bottom-Math.min(innerHeight,pane.getBoundingClientRect().bottom)+12;
      if(gap>0)pane.scrollTop+=Math.min(gap,Math.max(0,field.getBoundingClientRect().top-pane.getBoundingClientRect().top-8))
    })
  }
  function bind(field,providers){
    field._providers=[...providers];
    if(!field.classList.contains('creator-tuning')){
      field.classList.add('creator-tuning');
      const group=el('div','ct-list');field.append(group);
      const toggle=field.querySelector('legend button'),summary=field.querySelector('output');
      toggle.title='选择助手、模型和思考强度';
      toggle.onclick=()=>{
        const expanded=field.classList.toggle('expanded');
        toggle.textContent=expanded?'收起':'更换';toggle.setAttribute('aria-expanded',String(expanded));render(field)
      };
      summary.onclick=()=>toggle.click()
    }
    updateLabels();render(field)
  }
  function ae(host){
    const field=el('fieldset','ct-ae'),header=el('legend'),toggle=el('button','textbtn','更换');
    toggle.type='button';toggle.setAttribute('aria-expanded','false');header.append(toggle);
    field.append(header,el('output'));
    const toolbar=host.querySelector('.ap-head');
    toolbar.insertBefore(field,toolbar.querySelector('a'));
    host.addEventListener('pointerdown',e=>{
      if(field.classList.contains('expanded')&&!field.contains(e.target))toggle.click()
    });
    field.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&field.classList.contains('expanded')){e.preventDefault();toggle.click();toggle.focus()}
    });
    bind(field,['codex'])
  }
  window.addEventListener('storage',e=>{
    if(e.key!==key)return;
    memory.clear();updateLabels();
    for(const group of document.querySelectorAll('.creator-tuning.expanded')){
      delete group.querySelector('.ct-list').dataset.providers;render(group)
    }
  });
  window.addEventListener('creation-mode-change',updateLabels);
  return {bind,ae,snapshot,current,nameOf,localCodexCatalogue:()=>load('codex')}
})();
