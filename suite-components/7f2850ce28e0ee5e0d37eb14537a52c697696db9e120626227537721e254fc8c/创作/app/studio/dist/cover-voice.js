export function agentVoice(button,box,api,session,message){
  let current;
  const idle=()=>{button.disabled=false;button.dataset.state='idle';button.setAttribute('aria-pressed','false');button.title=button.ariaLabel='语音输入'};
  function cancel(){
    const take=current;current=null;if(take){clearTimeout(take.timer);if(take.rec?.state==='recording')take.rec.stop();take.stream?.getTracks().forEach(t=>t.stop());take.abort.abort()}idle();
  }
  button.onclick=async()=>{
    if(current?.rec?.state==='recording'){current.rec.stop();return}
    if(current)return;
    const take={session:session(),draft:box.value,start:box.selectionStart,end:box.selectionEnd,abort:new AbortController()};current=take;
    button.disabled=true;message('等待麦克风权限…');
    try{
      if(!navigator.mediaDevices?.getUserMedia||!globalThis.MediaRecorder)throw Error('此窗口无法使用麦克风，可在输入框使用系统语音输入。');
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(current!==take){stream.getTracks().forEach(t=>t.stop());return}
      take.stream=stream;
      try{
        const ctx=new AudioContext(),meter=ctx.createAnalyser();meter.fftSize=256;
        const src=ctx.createMediaStreamSource(stream);src.connect(meter);const values=new Uint8Array(meter.fftSize);
        const tick=setInterval(()=>{if(!stream.active||current!==take){clearInterval(tick);src.disconnect();ctx.close().catch(()=>{});button.style.removeProperty('--mic-level');return}
          meter.getByteTimeDomainData(values);const peak=values.reduce((m,n)=>Math.max(m,Math.abs(n-128)),0);button.style.setProperty('--mic-level',String(Math.min(1,peak/55)))},90);
      }catch{}

      const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg'].find(t=>MediaRecorder.isTypeSupported(t));
      if(!mime)throw Error('此窗口没有可用的录音格式。');
      const rec=new MediaRecorder(stream,{mimeType:mime}),parts=[];take.rec=rec;
      rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data)};
      rec.onerror=()=>{if(current===take){cancel();message('录音中断，请重新录入。')}};
      rec.onstop=async()=>{
        clearTimeout(take.timer);stream.getTracks().forEach(t=>t.stop());if(current!==take)return;
        button.disabled=true;button.dataset.state='working';message('正在本机转写…');
        try{
          const r=await api('/api/v2/agent-dictate','POST',new Blob(parts,{type:mime}),take.abort.signal);
          if(current!==take||session()!==take.session)return;
          const a=box.value===take.draft?take.start:box.selectionStart,b=box.value===take.draft?take.end:box.selectionEnd;
          const text=(r.text||'').trim();if(!text)throw Error('未识别到人声，请重试。');
          box.setRangeText(text.slice(0,Math.max(0,box.maxLength-box.value.length+b-a)),a,b,'end');
          box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();message('已转写，可修改后发送。');
        }catch(e){if(current===take)message(e.message)}finally{if(current===take){current=null;idle()}}
      };
      rec.start(250);button.disabled=false;button.dataset.state='recording';button.setAttribute('aria-pressed','true');button.title=button.ariaLabel='停止录音并转写';message('正在听 · 点击麦克风结束');
      take.timer=setTimeout(()=>{if(rec.state==='recording')rec.stop()},60000);
    }catch(e){if(current===take){cancel();message(e.name==='NotAllowedError'?'麦克风权限未开启，可在 Windows 或剪辑窗口中允许录音。':e.message)}}
  };
  idle();return {cancel,get active(){return Boolean(current)}};
}
