'use strict';
// A single student route, independent of old per-provider browser preferences.
const sendModes=(()=>{
 const names=Object.freeze({opencode:'朗夜帧 AI'});
 const help={opencode:'使用当前剪辑工程的平台积分与思考强度'};
 function bind(button,context){
   if(!button)return;
   let wrap=button.parentElement;
   if(!wrap.classList.contains('send-split')){
     wrap=document.createElement('div');wrap.className='send-split';
     button.before(wrap);wrap.append(button);button.classList.add('send-main');
   }
   wrap.dataset.context=context;
   const film=button.matches('[data-action="generate"],[data-h="generate"],#planRun');
   const label=button.querySelector('.gen-label span')||button;
   label.textContent=film?(button.id==='planRun'?'执行分镜方案':'开始制作'):context;
   button.title=context+' · '+help.opencode;
   button.setAttribute('aria-label',context+' · 朗夜帧 AI');
   if(!film)return;
   if(!wrap.previousElementSibling?.classList.contains('ai-recipients')){
     const field=document.createElement('fieldset');field.className='ai-recipients original-provider';
     const legend=document.createElement('legend');legend.textContent='朗夜帧 AI';
     field.append(legend,document.createElement('output'));wrap.before(field);
   }
   window.videoPresets?.provider(wrap,['opencode']);
 }
 return {names,providers:names,help,bind,recipients:()=>['opencode'],independent:k=>k==='opencode',get:()=>'opencode'};
})();
