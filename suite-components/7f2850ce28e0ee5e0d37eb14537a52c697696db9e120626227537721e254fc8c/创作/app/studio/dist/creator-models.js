'use strict';
window.creatorModels=(()=>{
 function bind(field){
   field._providers=['opencode'];
   field.querySelector('legend').textContent='';
   field.querySelector('output').textContent='朗夜帧 AI · 平台积分';
   field.title='与当前剪辑工程共用账号和思考强度';
   field.style.pointerEvents='auto';
   field.querySelector('output').style.cursor='default';
 }
 function ae(host){
   const field=document.createElement('fieldset');field.className='ct-ae';
   field.append(document.createElement('legend'),document.createElement('output'));
   const toolbar=host.querySelector('.ap-head');
   toolbar.insertBefore(field,toolbar.querySelector('a'));bind(field);
 }
 return {bind,ae,current:()=>null,snapshot:()=>undefined,nameOf:()=>'朗夜帧 AI',localCodexCatalogue:async()=>[]};
})();
