import {targetSelector as editorSelector} from './suite-target-core.js';

// Both panels use the same selector instance, including the editor's project
// picker, native connector, model preferences and continuation receipts.
export function targetSelector(options) {
  const routing = editorSelector(options);window.suiteActiveProject=()=>options.prefs()?options.project():null;
  window.suiteAssistant=()=>{
    const prefs=options.prefs()||{},assistant=prefs.creationAssistant||'codex';
    return assistant==='opencode'&&prefs.opencodeSettings?.model?.startsWith('platform/')?'platform':assistant;
  };
  window.suiteListCreatorModels=async provider=>{
    const endpoint={claude:'/api/v2/claude-models',antigravity:'/api/v2/antigravity-models'}[provider];
    if(typeof endpoint!=='string')throw Error('创作助手无效。');
    const result=await options.api(endpoint,'POST',{});
    return {models:(result.models||[]).map(row=>typeof row==='string'?{id:row}:row),note:result.message||''}
  };
  let tail = Promise.resolve();
  window.suiteCoverSpeech=blob=>options.api('/api/v2/agent-dictate','POST',blob);
  window.suiteSendCreator = request => {
    const project = options.project();
    const run = tail.then(() => send(request,project));
    tail = run.catch(() => {});
    return run;
  };
  async function send({provider, prompt, taskId, creatorLink,creatorTuning,ae,expectedProject,quoteRevision,skill},project) {
    let dispatched = false;
    try {
      if (!['codex','claude','antigravity','opencode'].includes(provider) ||
          !/^[a-f0-9]{32}$/i.test(taskId) || typeof prompt !== 'string' || !prompt.trim())
        throw Error('创作任务格式无效');
      const student=!!quoteRevision&&!!document.getElementById?.('writer-engine');
      if(expectedProject&&expectedProject!==project)throw Error('剪辑工程已经切换，尚未发送。');
      const pointsDelta=provider==='opencode'&&skill==='delta-highlights';
      if(pointsDelta&&(!student||!expectedProject||creatorLink||ae||creatorTuning))
        throw Error('请在学员版三角洲击杀秀中确认积分并重新提交。');
      if(provider==='opencode'&&window.suiteAssistant()==='codex'){
        throw Error('本工程正在使用 Codex，尚未授权平台积分。');
      }
      if(student&&(provider!=='opencode'||window.suiteAssistant()!=='platform'))
        throw Error('本工程没有选用平台积分，未切换助手或下单。');
      if(provider==='opencode'&&!ae&&!pointsDelta&&creatorLink?.id!==taskId)throw Error('朗夜帧 AI 助手当前支持原创正片粗剪。请启用原创并添加视频，或在剪辑台发送时间线指令。');
      if (!project) throw Error('请先在剪辑台打开一个工程，再回创作台重试。任务单已保留。');
      if (project !== options.project()) throw Error('剪辑工程已切换，指令尚未发送。');
      const client = document.querySelector('.ly-software-strip select[aria-label="创作助手"]');
      if (!client || client.disabled) throw Error('剪辑台正在切换助手，请稍后重试。');
      if (client.value !== provider) {
        client.value = provider;
        await client.onchange();
      }
      const valid = () => options.project() === project && client.value === provider &&
        (options.prefs()?.creationAssistant || client.value) === provider;
      if (!valid()) throw Error('工程或创作助手已切换，请重试。');
      const mode = routing.timelineMode();
      if (mode === 'copy') throw Error('剪辑台当前为复制指令模式，请选择项目聊天后重试。');
      const film=provider==='codex'&&creatorLink?.id===taskId;
      const delta=provider==='codex'&&skill==='delta-highlights'&&!creatorLink&&!ae;
      // Built-in quotes belong to the active editor project, never to a creator preference.
      const tuning=provider==='opencode'?null:creatorTuning??(film?{provider,model:'gpt-6.3-astra',effort:'persistent'}:null);
      if(tuning&&(tuning.provider!==provider||!tuning.model||typeof tuning.effort!=='string'))throw Error('创作台模型设置不匹配，请重新选择。');
      const choice = await routing.forTimelineSend(project,mode,{original:film||delta,oneClick:film||delta});
      if (!choice || !valid()) throw Error('尚未选定发送目标，任务单已保留。');
      const settings = options.prefs()?.[provider+'Settings'] || {};
      let attachment;
      if(ae){
        if(!student||creatorLink||!(ae.video instanceof Blob)||!/^\.(mp4|mov|m4v|mkv|webm)$/.test(ae.ext))throw Error('请重新选择要点缀的成片。');
        const file=await options.api('/api/v2/media?ext='+ae.ext,'POST',ae.video);
        attachment={key:file.key,name:ae.name||'AE 原片'+ae.ext};
      }
      if(student){
        const current=await options.api('/api/v2/suite-offer','POST',{project,desk:'creator',issue:false});
        if(!valid()||current.revision!==quoteRevision||pointsDelta&&(current.project!==project||!choice.expectedModel?.startsWith('platform/')))throw Error('工程或平台设置已变更，请重新提交。');
      }
      const job = await options.api('/api/v2/asset-jobs','POST',{
        id:crypto.randomUUID(),project,kind:'agent',note:prompt,
        ...(pointsDelta?{deltaTask:taskId}:delta?{intentChoice:'production'}:{}),
        ...(options.prefs()?.tokenSaver===true?{tokenSaver:true}:{}),
        ...(creatorLink?{creatorLink}:{}),
        ...(attachment?{attachments:[attachment],inspection:'director'}:{}),
        ...(tuning?{creatorTuning:tuning}:{}),
        agentModel:provider==='opencode'?choice.expectedModel||null:tuning?.model || choice.model || settings.model || null,
        effort:tuning?(tuning.effort||null):settings.effort || null
      });
      if (!valid()) throw Error('工程已切换，指令尚未发送。');
      dispatched = true;
      const result = await routing.dispatch(project,choice,job.id);
      if (!['sent','running','done'].includes(result.state))
        return {state:result.state==='failed'?'not_sent':'uncertain',note:result.message || '请核对 Agent 回执'};
      if (provider==='codex' && (choice.mode==='dedicated'||result.info?.continuedFrom))
        routing.acceptReceipt(project,choice,result.sendRoute);
      if(student)return {state:'sent',note:pointsDelta?'已提交三角洲击杀秀，请到工程聊天查看。':creatorLink?'已提交到 朗夜帧 AI，成片会回到「作品」。':'点缀任务已交给全能 Agent。'};
      const label=tuning?tuning.model+' · '+(tuning.effort==='persistent'?'持续模式':tuning.effort||'模型默认'):'剪辑台';
      return {state:'sent',note:'已提交到 '+label+'。'+(film?'成片会自动回到「作品」。':'')};
    } catch(error) {
      return {state:dispatched&&error.deliveryState!=='failed'?'uncertain':'not_sent',note:error.message};
    }
  }
  return routing;
}
