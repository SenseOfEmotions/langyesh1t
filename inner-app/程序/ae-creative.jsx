// Executed only by an isolated AfterFX instance. The argument is serialized data.
(function(plan) {
  var own=false,root=plan.root,where='init',notes=[],fps=plan.fps;
  function write(name,s){
    var f=new File(root+'/'+name);
    f.encoding='UTF-8';
    if(!f.open('w'))throw Error('cannot write '+name);
    f.write(s);f.close();
  }
  function sample(comp,num,name){
    var f=File(root+'/'+name+'.png');
    comp.saveFrameToPng(num/fps,f);
    // Older AE versions return before the encoder has flushed the PNG.
    // File.exists can be cached by ExtendScript. Reopen the path and wait
    // for a non-empty frame. The PNG reader and final decode verify content.
    for(var i=0;i<500;i++){
      var file=new File(f.fsName);
      if(file.exists&&file.length>32)return;
      $.sleep(60);
    }
    throw Error('missing PNG: '+name);
  }
  function keyed(prop,val,convert){
    if(val==null)return;
    var cv=convert||function(x){return x};
    if(val instanceof Array&&val[0] instanceof Array){
      for(var k=0;k<val.length;k++)prop.setValueAtTime(val[k][0],cv(val[k].length===2?val[k][1]:val[k].slice(1)));
    }else prop.setValue(cv(val));
  }
  function effect(layer,match){
    var group=layer.property('ADBE Effect Parade');
    if(!group.canAddProperty(match))throw Error('effect missing: '+match);
    var effect=group.addProperty(match);
    notes.push('effect|'+layer.name+'|'+effect.matchName);
    return effect;
  }
  function apply(layer,f){
    var e;
    if(f.name==='sweep'){
      e=effect(layer,'CC Light Sweep');
      keyed(e.property(1),f.center);keyed(e.property(2),f.angle);keyed(e.property(4),f.width);
      keyed(e.property(5),f.amount);keyed(e.property(6),f.edge);keyed(e.property(8),f.color);
    }else if(f.name==='burst'){
      e=effect(layer,'CC Light Burst 2.5');keyed(e.property(1),f.center);keyed(e.property(2),f.amount);keyed(e.property(3),f.length);
    }else if(f.name==='radial'){
      e=effect(layer,'CC Radial Fast Blur');keyed(e.property(1),f.center);keyed(e.property(2),f.amount);
    }else if(f.name==='glow'){
      e=effect(layer,'ADBE Glo2');keyed(e.property(2),f.threshold);keyed(e.property(3),f.radius);keyed(e.property(4),f.amount);
    }else if(f.name==='blur'){
      e=effect(layer,'ADBE Gaussian Blur 2');keyed(e.property(1),f.amount);
    }else if(f.name==='shadow'){
      e=effect(layer,'ADBE Drop Shadow');keyed(e.property(1),f.color);keyed(e.property(2),f.amount);
      keyed(e.property(3),f.angle);keyed(e.property(4),f.distance);keyed(e.property(5),f.radius);
    }else if(f.name==='fill'){
      e=effect(layer,'ADBE Fill');keyed(e.property(3),f.color);keyed(e.property(7),f.amount);
    }
  }
  function createLayer(comp,s,bin,origin){
    var layer,w=s.w,h=s.h,anchor,scale=[100,100];
    if(s.id){
      var item=bin[s.id];layer=comp.layers.add(item);
      if(item.hasAudio)layer.audioEnabled=false;
      if(!item.mainSource.isStill)layer.startTime=s.at-s.offset;
      scale=[100*w/item.width,100*h/item.height];
      anchor=[item.width/2,item.height/2];
      if(s.crop){
        scale=[100*w/s.crop[2],100*h/s.crop[3]];
        anchor=[s.crop[0]+s.crop[2]/2,s.crop[1]+s.crop[3]/2];
      }
    }else if(s.text){
      layer=comp.layers.addText(s.text);
      var p=layer.property('ADBE Text Properties').property('ADBE Text Document');
      var txt=p.value;
      txt.fontSize=s.size;txt.applyFill=true;txt.fillColor=s.color;
      txt.justification=ParagraphJustification.CENTER_JUSTIFY;
      try{txt.font=s.font||'MicrosoftYaHei-Bold'}catch(_){}
      p.setValue(txt);
      var r=layer.sourceRectAtTime(0,false);
      w=r.width;h=r.height;
      anchor=[r.left+w/2,r.top+h/2];
    }else{
      layer=comp.layers.addSolid(s.color,s.name,Math.round(w),Math.round(h),1,plan.duration);
      anchor=[Math.round(w)/2,Math.round(h)/2];
    }
    layer.name=s.name;layer.inPoint=s.at;layer.outPoint=s.end;
    if(s.blend==='screen')layer.blendingMode=BlendingMode.SCREEN;
    if(s.blend==='add')layer.blendingMode=BlendingMode.ADD;
    if(s.crop){
      var c=s.crop,mask=layer.property('ADBE Mask Parade').addProperty('ADBE Mask Atom'),shape=new Shape();
      shape.vertices=[[c[0],c[1]],[c[0]+c[2],c[1]],[c[0]+c[2],c[1]+c[3]],[c[0],c[1]+c[3]]];
      shape.closed=true;mask.property('ADBE Mask Shape').setValue(shape);
      if(s.feather)mask.property('ADBE Mask Feather').setValue([s.feather,s.feather]);
    }
    var tr=layer.property('ADBE Transform Group');
    tr.property('ADBE Anchor Point').setValue(anchor);
    keyed(tr.property('ADBE Position'),s.pos,function(v){return [v[0],v[1]-origin]});
    keyed(tr.property('ADBE Scale'),s.zoom,function(z){return [scale[0]*z/100,scale[1]*z/100]});
    keyed(tr.property('ADBE Rotate Z'),s.rotate);
    keyed(tr.property('ADBE Opacity'),s.opacity);
    layer.motionBlur=s.motionBlur;
    for(var j=0;j<s.fx.length;j++){where=s.name+' '+s.fx[j].name;apply(layer,s.fx[j])}
    return layer;
  }
  function cell(value){return String(value).replace(/[\t\r\n|]+/g,' ')}
  function inspect(){
    var effects=app.effects,lines=[String(app.version)],i,e;
    for(i=0;i<effects.length;i++){
      e=effects[i];
      lines.push([cell(e.displayName),cell(e.matchName),cell(e.category),cell(e.version)].join('\t'));
    }
    write('effects.txt',lines.join('\n'));
    if(plan.match){
      var comp=app.project.items.addComp('Probe',640,360,1,2,25);
      var layer=comp.layers.addSolid([0.2,0.4,0.6],'Probe',640,360,1,2);
      try{
        write('phase.txt','loading '+plan.match);
        var fx=effect(layer,plan.match);
        write('phase.txt','loaded '+plan.match);
        lines=['loaded\t'+cell(fx.matchName)];
        for(i=1;i<=fx.numProperties;i++){
          var p=fx.property(i),min='',max='',v='',type='',anim=false;
          try{type=String(p.propertyValueType);anim=p.canVaryOverTime;
            var types=['OneD','TwoD','ThreeD','TwoD_SPATIAL','ThreeD_SPATIAL','COLOR','LAYER_INDEX','MASK_INDEX','CUSTOM_VALUE','NO_VALUE','SHAPE','TEXT_DOCUMENT'];
            for(var q=0;q<types.length;q++)if(p.propertyValueType===PropertyValueType[types[q]])type=types[q]}catch(_){}
          try{if(p.hasMin)min=p.minValue;if(p.hasMax)max=p.maxValue}catch(_){}
          try{if(p.propertyValueType!==PropertyValueType.CUSTOM_VALUE&&p.propertyValueType!==PropertyValueType.NO_VALUE)v=cell(p.value)}catch(_){}
          lines.push([i,cell(p.name),cell(p.matchName),type,min,max,v,anim].join('\t'));
        }
      }catch(err){lines=['unavailable\t'+cell(err)]}
      write('parameters.txt',lines.join('\n'));
    }
    write('done.txt','ok');
  }
  try{
    if($.getenv('LANGYE_AE_WORKER')!==plan.nonce)return;
    if(app.project&&(app.project.file||app.project.numItems||app.project.dirty))throw Error('AE instance already has work');
    own=true;app.beginSuppressDialogs();if(!app.project)app.newProject();
    if(plan.inspect){where='inspect';inspect();return}
    if(plan.renderOnly){
      var reopened=app.open(new File(root+'/Motion.aep')),main=null;
      for(var h=1;h<=reopened.numItems;h++){
        var it=reopened.item(h);
        if(it instanceof CompItem&&it.name==='LY_MASTER'){if(main)throw Error('Duplicate LY_MASTER');main=it;}
      }
      if(!main)throw Error('missing master');
      // The built-in high bitrate output avoids thousands of uncompressed
      // intermediate files for long game captures. The caller remuxes only
      // the rendered picture with the original, already verified mix.
      if(plan.deltaQueue&&app.project.renderQueue.numItems===0){
        var q=app.project.renderQueue,job=q.items.add(main),mod=job.outputModule(1);
        var templates=mod.templates,chosen=null;
        for(var ti=0;ti<templates.length;ti++){
          if(/^H\.?264\b.*\b40\s*Mbps\b/i.test(templates[ti])){chosen=templates[ti];break;}
        }
        if(chosen){
          try{
            var dst=new File(root+'/native.mp4');
            mod.applyTemplate(chosen);
            job.outputModule(1).file=dst;
            job.timeSpanStart=0;job.timeSpanDuration=main.duration;
            where='local render queue';write('phase.txt',where);
            q.render();
            if(job.status===RQItemStatus.DONE&&dst.exists&&dst.length>0){
              write('queue.txt','ok');write('rendered.txt',String(plan.count));return;
            }
          }catch(unavailable){write('phase.txt','frame fallback');}
        }
        try{job.remove();}catch(ignoredJob){}
      }
      var framesFolder=new Folder(root+'/frames');if(!framesFolder.exists)framesFolder.create();
      for(var idx=0;idx<plan.count;idx++){
        if(new File(root+'/cancel.txt').exists)throw Error('cancelled');
        where='render frame '+idx;
        sample(main,idx,'frames/f'+idx);
        if(idx%15===0)write('progress.txt',String(idx+1));
      }
      write('rendered.txt',String(idx));
      return;
    }
    var lyids=[],keyCount=0,fxCount=0,file=new File(root+'/Motion.aep');
    if(!plan.verifyOnly){
    app.project.bitsPerChannel=16;
    var master=app.project.items.addComp('LY_MASTER',plan.width,plan.height,1,plan.duration,fps);
    master.motionBlur=true;master.shutterAngle=150;
    var masterId=master.id,bin={},i,j,k,layer,s,group,offset,bands={};
    var folder=app.project.items.addFolder('Sources');
    for(i=0;i<plan.sources.length;i++){
      var src=plan.sources[i];where='import '+src.id;
      var io=new ImportOptions(new File(root+'/'+src.path));io.sequence=false;
      var footage=app.project.importFile(io);footage.parentFolder=folder;bin[src.id]=footage;
    }
    for(i=0;i<plan.layers.length;i++){
      s=plan.layers[i];where=s.name;
      group=master;offset=0;
      if(s.band){
        var key='B'+s.band.join('_');
        if(!bands[key]){
          var band=app.project.items.addComp(key,plan.width,s.band[1],1,plan.duration,fps);
          band.motionBlur=true;band.shutterAngle=150;
          var ref=master.layers.add(band);
          ref.property('ADBE Transform Group').property('ADBE Position').setValue([plan.width/2,s.band[0]+s.band[1]/2]);
          bands[key]=band;
        }
        group=bands[key];offset=s.band[0];
      }
      layer=createLayer(group,s,bin,offset);
    }
    if(plan.jsx!=null){
      where='Artwork.jsx';
      notes.push('jsx|native');
      var build=new Function('master','comp','bin','W','H','D','fps','File','Folder','system','Socket','ExternalObject','BridgeTalk','$',plan.jsx);
      var result=build.call({},master,master,bin,plan.width,plan.height,plan.duration,fps);
      if(result instanceof CompItem&&result.id!==master.id){
        master.name='Scene';master=result;masterId=result.id;
      }
      master.name='LY_MASTER';
      if(!master.numLayers)throw Error('Add layers to master, or return your CompItem.');
      if(master.width!==plan.width||master.height!==plan.height||Math.abs(master.duration-plan.duration)>1/fps||Math.abs(master.frameRate-fps)>0.01)
        throw Error('Use the requested W, H, D and fps for master.');
    }
    if(plan.audio&&bin[plan.audio]&&bin[plan.audio].hasAudio){
      layer=master.layers.add(bin[plan.audio]);layer.enabled=false;layer.audioEnabled=true;
      layer.startTime=-plan.audioOffset;layer.name='Audio';layer.moveToEnd();
    }
    where='save';
    app.project.save(file);app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    if(plan.buildOnly){write('built.txt',String(masterId));return;}
    }else{
      masterId=plan.verifyOnly;
      if(plan.jsx!=null)notes.push('jsx|native');
    }
    where='reopen';app.open(file);
    master=app.project.itemByID(masterId);
    if(!master||master.name!=='LY_MASTER')throw Error('missing master');
    var proof=null,plug=null;
    for(i=1;i<=app.project.numItems;i++){
      var source=app.project.item(i);
      if(source instanceof FootageItem&&source.footageMissing)throw Error('missing source '+source.name);
    }
    var expressionProof=null,seen={};
    function framesAt(t,shift,stretch){
      return Math.max(0,Math.min(Math.round(plan.duration*fps)-1,Math.round((shift+t*stretch)*fps)));
    }
    function visitProps(l,group,shift,stretch){
      for(var n=1;n<=group.numProperties;n++){
        var p=group.property(n);
        if(!p)continue;
        if(p.propertyType!==PropertyType.PROPERTY){
          visitProps(l,p,shift,stretch);
          continue;
        }
        if(p.canSetExpression&&p.expressionError)throw Error(l.name+' '+p.name+' '+p.expressionError);
        var count=p.numKeys;
        keyCount+=count;
        if(!l.enabled||l.guideLayer||p.propertyValueType===PropertyValueType.CUSTOM_VALUE||
           p.propertyValueType===PropertyValueType.NO_VALUE)continue;
        if(!expressionProof&&p.canSetExpression&&p.expressionEnabled){
          expressionProof={layer:l,prop:p,frame:framesAt(l.inPoint+(l.outPoint-l.inPoint)*0.57,shift,stretch),expression:true};
        }
        if(proof||count<2)continue;
        for(var z=2;z<=count;z++){
          var t=p.keyTime(z);
          if(t<=l.inPoint||p.keyTime(1)>=l.outPoint)continue;
          if(String(p.keyValue(1))===String(p.keyValue(z))&&p.propertyValueType!==PropertyValueType.SHAPE&&p.propertyValueType!==PropertyValueType.TEXT_DOCUMENT)continue;
          proof={layer:l,prop:p,frame:framesAt(Math.min(t,l.outPoint-1/fps),shift,stretch)};
          break;
        }
      }
    }
    function scan(comp,shift,stretch){
      if(seen[comp.id])return;
      seen[comp.id]=true;
      var nested=[];
      for(var n=1;n<=comp.numLayers;n++){
        var l=comp.layer(n);
        lyids.push(l.id);
        where='verify '+l.name;
        var groups=['ADBE Transform Group','ADBE Root Vectors Group','ADBE Text Properties','ADBE Effect Parade','ADBE Mask Parade','ADBE Camera Options Group','ADBE Light Options Group'];
        for(var g=0;g<groups.length;g++){var grp=l.property(groups[g]);if(grp)visitProps(l,grp,shift,stretch)}
        var es=l.property('ADBE Effect Parade');
        if(es)for(var x=1;x<=es.numProperties;x++){
          var fx=es.property(x);
          if(!fx.enabled||!l.enabled)continue;
          fxCount++;
          notes.push('reopened|'+cell(l.name)+'|'+cell(fx.matchName));
          if(!plug||(/^ADBE |^CC /.test(plug.fx.matchName)&&!/^ADBE |^CC /.test(fx.matchName)))
            plug={layer:l,fx:fx,time:framesAt((l.inPoint+l.outPoint)/2,shift,stretch)};
        }
        if(l.enabled&&l instanceof AVLayer&&l.source instanceof CompItem)nested.push(l);
      }
      for(var u=0;u<nested.length;u++){
        var sub=nested[u];
        scan(sub.source,shift+stretch*sub.startTime,stretch*sub.stretch/100);
      }
    }
    scan(master,0,1);
    if(!proof&&plan.verifyOnly){
      for(var m=1;m<=master.numLayers;m++){
        var item=master.layer(m);
        if(item.enabled&&item.timeRemapEnabled){
          var remap=item.property('ADBE Time Remapping');
          if(remap&&remap.numKeys>1){
            proof={layer:item,prop:remap,frame:framesAt(master.duration*.57,0,1)};
            keyCount+=remap.numKeys;break;
          }
        }
      }
    }
    if(!proof&&plan.jsx!=null)proof=expressionProof;
    if(!proof)throw Error('请为画面添加可见的关键帧或动画表达式。');
    where='sample';
    for(i=0;i<plan.indices.length;i++)sample(master,plan.indices[i],'frame-'+i);
    if(plug){
      var when=plan.pluginFrame;
      if(when==null||when<plug.layer.inPoint*fps||when>=plug.layer.outPoint*fps)
        when=plug.time;
      sample(master,when,'plugin-on');
      plug.layer.locked=false;plug.fx.enabled=false;sample(master,when,'plugin-off');plug.fx.enabled=true;
      notes.push('pluginFrame|'+when+'|'+cell(plug.layer.name)+'|'+plug.fx.matchName);
    }
    where='proof';
    var prop=proof.prop,data=[cell(proof.layer.containingComp.name),cell(proof.layer.name),cell(prop.matchName),String(proof.frame)];
    proof.layer.locked=false;
    if(proof.expression)notes.push('expression|'+cell(prop.matchName));
    else for(i=1;i<=prop.numKeys;i++){
      var val=prop.keyValue(i);
      if(prop.propertyValueType===PropertyValueType.SHAPE)val=val.vertices.concat(val.inTangents,val.outTangents);
      if(prop.propertyValueType===PropertyValueType.TEXT_DOCUMENT)val=cell(val.text);
      data.push(prop.keyTime(i)+'|'+String(val));
    }
    write('keyframes.txt',data.join('\n'));
    sample(master,proof.frame,'after');
    var initial=proof.expression?prop.valueAtTime(proof.layer.inPoint,false):prop.keyValue(1);
    if(proof.expression)prop.expressionEnabled=false;
    if(prop.matchName==='ADBE Time Remapping'&&prop.numKeys){
      // In the disposable proof copy, hold the source at the first value.
      // Removing the last remap key disables the property in After Effects.
      for(i=1;i<=prop.numKeys;i++)prop.setValueAtKey(i,initial);
    }else{
      for(i=prop.numKeys;i>=1;i--)prop.removeKey(i);
      prop.setValue(initial);
    }
    sample(master,proof.frame,'before');
    notes.push('verified|'+app.version+'|'+lyids.length+'|'+keyCount+'|'+fxCount);
    write('evidence.txt',notes.join('\n'));write('done.txt','ok');
  }catch(err){try{write('error.txt',where+' : '+String(err)+' line '+err.line)}catch(ignored){}}
  finally{if(own){app.endSuppressDialogs(false);if(app.project)app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);app.exitAfterLaunchAndEval=true;app.quit()}}
})(__LANGYE_DATA__);
