// Run through polish.py. JOB is an inline JS literal emitted from validated parameters.
(function(J) {
    var root=Folder(J.dir),cache=Folder(J.cache),project=app.project, lines=[], ids={}, used={}, warned={};
    function log(t){lines.push(String(t));}
    function write(file,s){
        var fp=File(root.fsName+'/'+file);
        fp.encoding='UTF-8';
        if(!fp.open('w'))throw Error('Cannot write '+fp.fsName);
        fp.write(s);fp.close();
    }
    function report(state){write('AE.log',lines.join('\n')+'\n');write('state.txt',state);}
    if(!root.exists||!cache.exists||File(root.fsName+'/state.txt').exists)return;
    try{report('STARTED');}catch(e){return;}
    // Never import into a saved, dirty, occupied or queued project.
    if(!project||project.file||project.numItems!==0||project.dirty||project.renderQueue.numItems!==0||project.renderQueue.rendering){
        log('A busy session received the request. No edit made. Start a separate blank instance.');
        report('BUSY');return;
    }
    var W=J.width,H=J.height,N=J.frames,F=J.fps,T=N/F,U=Math.min(W,H)/1080;
    var stock,comps,black,source,plate,master,details;
    function comp(name,group) {
        var c=project.items.addComp(name,W,H,1,T,F);
        if(group)c.parentFolder=group;
        c.bgColor=[0,0,0];return c;
    }
    function addLayer(c,item,name){
        var l=c.layers.add(item);l.name=name;l.startTime=0;
        l.inPoint=0;l.outPoint=T;
        if(l.hasAudio)l.audioEnabled=false;
        return l;
    }
    function dark(c){var z=addLayer(c,black,'Black');z.moveToEnd();z.locked=true;}
    function rect(box){
        var s=new Shape(),x=box[0]*W,y=box[1]*H,ex=box[2]*W,ey=box[3]*H;
        s.vertices=[[x,y],[ex,y],[ex,ey],[x,ey]];
        s.closed=true;return s;
    }
    function oval(xy,r){
        var s=new Shape(),x=xy[0]*W,y=xy[1]*H,a=r[0]*W,b=r[1]*H,k=.55228475;
        s.vertices=[[x-a,y],[x,y-b],[x+a,y],[x,y+b]];
        s.inTangents=[[0,b*k],[-a*k,0],[0,-b*k],[a*k,0]];
        s.outTangents=[[0,-b*k],[a*k,0],[0,b*k],[-a*k,0]];s.closed=true;
        return s;
    }
    function shapeAt(a,xy){
        if(a.shape!=='band')return oval(xy,a.radius);
        var s=new Shape(),theta=a.tilt*Math.PI/180,u=Math.cos(theta),v=Math.sin(theta);
        var r=a.radius[0]*W,t=a.radius[1]*H;
        function pos(x,y){return [xy[0]*W+x*u-y*v,xy[1]*H+x*v+y*u];}
        s.vertices=[pos(-r,-t),pos(r,-t),pos(r,t),pos(-r,t)];s.closed=true;
        return s;
    }
    function cutouts(l,list){
        for(var j=0;j<list.length;j++){
            var m=l.property('ADBE Mask Parade').addProperty('ADBE Mask Atom');
            m.name='Protect '+(j+1);m.maskMode=MaskMode.SUBTRACT;
            m.property('ADBE Mask Shape').setValue(rect(list[j]));
            m.property('ADBE Mask Feather').setValue([7*U,7*U]);
            m.property('ADBE Mask Offset').setValue(12*U);
        }
    }
    function gate(l,a){
        if(a.shape==='frame'){cutouts(l,a.protect);return;}
        var m=l.property('ADBE Mask Parade').addProperty('ADBE Mask Atom');
        m.maskMode=MaskMode.ADD;m.inverted=(a.shape==='outside');m.name='Moving highlight';
        var path=m.property('ADBE Mask Shape');
        for(var i=0;i<a.path.length;i++)path.setValueAtTime(a.path[i][0]/F,shapeAt(a,[a.path[i][1],a.path[i][2]]));
        var f=Math.max(1,Math.min(a.radius[0]*W,a.radius[1]*H)*a.feather);
        m.property('ADBE Mask Feather').setValue([f,f]);
        cutouts(l,a.protect);
    }
    function fade(layer,a,amount){
        var k=a.frames,op=layer.property('ADBE Transform Group').property('ADBE Opacity');
        layer.inPoint=k[0]/F;layer.outPoint=k[2]/F;
        op.setValueAtTime(k[0]/F,0);
        op.setValueAtTime(k[1]/F,Math.min(100,amount*a.strength));
        op.setValueAtTime((k[2]-1)/F,0);
    }
    // Address effect parameters by match name, regardless of UI language.
    function set(fx,id,v,time){
        var key=fx.matchName+'-'+id,p=fx.property(key);
        if(!p||p.matchName!==key)throw Error('Parameter not supported '+key);
        if(time===undefined)p.setValue(v);else p.setValueAtTime(time/F,v);
    }
    function addFX(l,id,settings,a) {
        var rack=l.property('ADBE Effect Parade');
        if(J.edition==='native'&&id.indexOf('ADBE ')!==0)throw Error('Built-in only: '+id);
        if(!ids[id]||!rack.canAddProperty(id))throw Error('Missing '+id);
        var fx=rack.addProperty(id);
        if(!fx||fx.matchName!==id)throw Error('Match failed '+id);
        fx.enabled=true;
        for(var i=0;i<settings.length;i++){
            var p=settings[i];
            if(p.length===2)set(fx,p[0],p[1]);
            else if(p.length===3){
                set(fx,p[0],p[1],a.frames[0]);set(fx,p[0],p[2],a.frames[2]-1);
            }else{
                set(fx,p[0],p[1],a.frames[0]);set(fx,p[0],p[2],a.frames[1]);set(fx,p[0],p[3],a.frames[2]-1);
            }
        }
        if(!fx.enabled)throw Error('Disabled '+id);
        log('LIVE '+id+' '+a.name+' '+a.frames.join('/'));
    }
    function tone(l,v,k) {
        var t=l.property('ADBE Transform Group');
        if(v.offset){
            var pos=t.property('ADBE Position');
            for(var j=0;j<3;j++){
                var at=j===0?k[0]:(j===1?k[1]:k[2]-1);
                pos.setValueAtTime(at/F,[W*.5+U*v.offset[2*j],H*.5+U*v.offset[2*j+1]]);
            }
        }
        if(v.scale){
            var scale=t.property('ADBE Scale');
            scale.setValueAtTime(k[0]/F,[v.scale[0],v.scale[0]]);
            scale.setValueAtTime(k[1]/F,[v.scale[1],v.scale[1]]);
            scale.setValueAtTime((k[2]-1)/F,[v.scale[2],v.scale[2]]);
        }
    }
    function section(a,i){
        var title=('000'+(i+1)).slice(-3)+'  '+a.code+'  '+a.name;
        var screen=a.kind==='light';
        var c=comp('FX   '+title,comps);
        if(screen)dark(c);
        var matte=null;
        for(var h=0;h<a.layers.length;h++){
            var recipe=a.layers[h],ink=source;
            if(screen){
                if(recipe.solid)ink=black;
                else {
                    if(!matte){
                       matte=comp('Mask   '+title,comps);
                       var q=addLayer(matte,source,'Source / Mask');
                       gate(q,a);dark(matte);
                    }
                    ink=matte;
                }
            }
            var label=recipe.label||('Pass '+(h+1)+' / '+recipe.chain[0][0]);
            var pic=addLayer(c,ink,label);
            if(screen||recipe.blend==='screen')pic.blendingMode=BlendingMode.SCREEN;
            else if(recipe.blend==='multiply')pic.blendingMode=BlendingMode.MULTIPLY;
            else if(recipe.blend==='difference')pic.blendingMode=BlendingMode.DIFFERENCE;
            else if(recipe.blend==='overlay')pic.blendingMode=BlendingMode.OVERLAY;
            else if(recipe.blend==='add')pic.blendingMode=BlendingMode.ADD;
            if(recipe.solid&&screen)cutouts(pic,a.protect);
            for(var r=0;r<recipe.chain.length;r++)addFX(pic,recipe.chain[r][0],recipe.chain[r][1],a);
            pic.property('ADBE Transform Group').property('ADBE Opacity').setValue(recipe.alpha);
            tone(pic,recipe,a.frames);
        }
        var layer=addLayer(screen?plate:details,c,title);
        if(screen){layer.blendingMode=BlendingMode.SCREEN;cutouts(layer,a.protect);}
        else gate(layer,a);
        fade(layer,a,a.level);
        var key=new MarkerValue(title);
        layer.comment=a.note;
        master.markerProperty.setValueAtTime(a.frames[1]/F,key);
        log('CUE '+a.code+' '+a.name+' '+a.frames.join('/'));
    }


    function findSource(){
        var file=File(J.input);if(!file.exists)throw Error('Missing source');
        var clip=project.importFile(new ImportOptions(file));
        clip.parentFolder=stock;
        if(clip.width!==W||clip.height!==H||Math.abs(clip.duration*F-N)>.51||Math.abs(clip.frameRate-F)>.004)
            throw Error('AE interprets source dimensions or timing differently. Check source playback rate.');
        log('MEDIA '+clip.width+'x'+clip.height+' @ '+clip.frameRate+' / '+N);
        if(!J.aep)return clip;
        var input=File(J.aep);if(!input.exists)throw Error('Missing AEP');
        var imported=project.importFile(new ImportOptions(input));
        var hits=[];
        for(var i=1;i<=project.numItems;i++){
            var itm=project.item(i);
            if(itm instanceof CompItem && itm.name===J.comp)hits.push(itm);
            if(itm instanceof FootageItem && itm.footageMissing)throw Error('Missing asset in AEP: '+itm.name);
        }
        if(J.edition==='native'){
            for(var x=1;x<=project.numItems;x++){
                var scene=project.item(x);
                if(!(scene instanceof CompItem))continue;
                for(var u=1;u<=scene.numLayers;u++){
                    var rack=scene.layer(u).property('ADBE Effect Parade');
                    if(rack)for(var k=1;k<=rack.numProperties;k++){
                       var loadID=rack.property(k).matchName;
                       if(loadID.indexOf('ADBE ')!==0)throw Error('Source AEP has non-Adobe effects: '+loadID+'. Use the rendered base movie.');
                    }
                }
            }
        }
        if(hits.length!==1)throw Error('Comp name matched '+hits.length+' items');
        var c=hits[0];
        if(c.width!==W||c.height!==H||Math.abs(c.duration*F-N)>.05||Math.abs(c.frameRate-F)>.004||Math.abs(c.pixelAspect-1)>.001)
            throw Error('AEP comp must match the current edit.');
        log('IMPORTED '+c.name);
        return c;
    }
    function proof(){
        var check=J.checks;
        var sub=Folder(root.fsName+'/Proof');if(!sub.exists&&!sub.create())throw Error('Proof path');
        for(var k=0;k<check.length;k++){
            var n=check[k];
            render([n,n+1],k,master,'after');
            if(J.spans.length)render([n,n+1],k,plate,'fx');
            if(J.detailSpans.length)render([n,n+1],k,details,'detail');
        }
    }
    function render(span,index,sourceComp,proofName){
        if(index!==0&&index%5===0){try{app.purge(PurgeTarget.IMAGE_CACHES);}catch(skip){}}
        var start=span[0],size=span[1]-start,queue=project.renderQueue;
        if(queue.numItems!==0||queue.rendering)throw Error('Unexpected queue contents');
        var dirName=sourceComp===details?'/Detail_':'/Pass_';
        var dest=Folder(cache.fsName+(proofName?'/sample_'+proofName+'_'+start:dirName+index));
        if(dest.exists||!dest.create())throw Error('Reserved folder occupied');
        var job=queue.items.add(sourceComp||plate);
        try{
            var m=job.outputModule(1),tpl=m.templates,target='_HIDDEN X-Factor 16',found=false;
            for(var k=0;k<tpl.length;k++)if(tpl[k]===target)found=true;
            if(!found)throw Error('No 16bpc PNG output template. Available: '+tpl.join(' / '));
            m.applyTemplate(target);m=job.outputModule(1);
            m.file=File(dest.fsName+'/light_[######].png');
            var actual=sourceComp||plate;
            var step=actual.frameDuration;
            // AE validates against its own float frame duration. The epsilon is far below a frame.
            job.timeSpanDuration=Math.min(actual.duration,(size+(size===1?.0001:0))*step);
            job.timeSpanStart=start*step;job.render=true;
            report(proofName?('CHECK '+start+' '+proofName):'RENDER '+dirName.substring(1)+(index+1)+'/'+(sourceComp===details?J.detailSpans.length:J.spans.length)+' F'+start+' x '+size);
            queue.render();
            if(job.status!==RQItemStatus.DONE||dest.getFiles('*.png').length!==size)
                throw Error('Incomplete pass '+index+' status='+job.status);
            if(proofName){
                var shot=dest.getFiles('*.png')[0],targetFile=File(root.fsName+'/Proof/'+proofName+'_'+start+'.png');
                if(!shot||shot.length<60||!shot.copy(targetFile.fsName)||!targetFile.exists)throw Error('Preview was not written');
                if(shot.length===targetFile.length){shot.remove();dest.remove();}
            }else{
                if(root.fsName!==cache.fsName){
                    var output=Folder(root.fsName+dirName+index);
                    if(output.exists||!output.create())throw Error('Output collision');
                    var frames=dest.getFiles('light_*.png');
                    if(frames.length!==size)throw Error('Wrong number of frames in cache');
                    for(var p=0;p<frames.length;p++){
                        var f=frames[p],next=File(output.fsName+'/'+f.name);
                        if(next.exists||!f.copy(next.fsName)||!next.exists||next.length!==f.length||f.length<60)
                            throw Error('Copy failed: '+next.fsName);
                        f.remove();
                    }
                    dest.remove();
                }
                log(dirName.substring(1)+index+' '+start+' '+size);
            }
        }finally{if(!queue.rendering)job.remove();}
    }
    app.beginSuppressDialogs();
    try{
        log('AE '+app.version+' '+app.isoLanguage);
        var inventory=[],installed=app.effects;
        for(var i=0;i<installed.length;i++){
            var ef=installed[i];ids[ef.matchName]=1;
            inventory.push(ef.matchName+' | '+ef.displayName+' | '+ef.category);
        }
        write('inventory.txt',inventory.join('\n'));report('INVENTORY');
        var missed=[],seen={};
        for(var ii=0;ii<J.events.length;ii++){
            var layers=J.events[ii].layers;
            for(var jj=0;jj<layers.length;jj++)for(var kk=0;kk<layers[jj].chain.length;kk++){
                var fxid=layers[jj].chain[kk][0];
                if(!ids[fxid]&&!seen[fxid]){missed.push(fxid);seen[fxid]=true;}
            }
        }
        if(missed.length)throw Error('Unavailable effects: '+missed.join(', ')+'. See inventory.txt. Run only after choosing a compatible plan.');
        var saveAs=File(root.fsName+'/Finish.aep');
        if(saveAs.exists)throw Error('Existing destination');
        project.bitsPerChannel=16;
        stock=project.items.addFolder('04   Source');
        comps=project.items.addFolder('03   Treatments');
        source=findSource();
        plate=comp('02   ACCENTS',null);
        var back=plate.layers.addSolid([0,0,0],'Black',W,H,1,T);
        black=back.source;black.parentFolder=stock;back.locked=true;
        master=comp('01   FINISH',null);
        master.layers.add(source);
        details=comp('02   MATERIAL',null);
        if(J.detailSpans.length)addLayer(master,details,'AE material / Normal');
        if(J.spans.length){var all=addLayer(master,plate,'AE accents / Screen');all.blendingMode=BlendingMode.SCREEN;}
        for(var n=0;n<J.events.length;n++)section(J.events[n],n);
        // Sources in the precomps may acquire an audio stream after nesting.
        // Only the main source layer should carry sound.
        for(var k=1;k<master.numLayers;k++){
            var topLayer=master.layer(k);
            if(topLayer.hasAudio)topLayer.audioEnabled=false;
        }
        if(master.numLayers!==1+(J.detailSpans.length?1:0)+(J.spans.length?1:0)||plate.numLayers+details.numLayers!==J.events.length+1)throw Error('Layer count');
        if(!J.detailSpans.length){details.remove();details=null;}
        if(!J.spans.length){plate.remove();plate=null;}
        master.time=J.checks[0]/F;master.openInViewer();
        project.save(saveAs);
        if(!saveAs.exists)throw Error('Save unsuccessful');
        log('SAVED '+saveAs.fsName+' / '+project.bitsPerChannel+' bpc');
        if(J.mode==='preview'){report('PROOF');proof();}
        if(J.mode==='render'){
            for(var p=0;p<J.detailSpans.length;p++)render(J.detailSpans[p],p,details,null);
            for(var z=0;z<J.spans.length;z++)render(J.spans[z],z,plate,null);
            project.save();
            proof();
        }
        project.save();
        if(cache.fsName!==root.fsName&&cache.getFiles().length===0)cache.remove();
        log('PROOFS '+J.checks.length);
        report('DONE');
    }catch(e){
        log('ERROR '+e.toString()+' line '+e.line);
        try{
            if(!project.renderQueue.rendering && project.file && saveAs && project.file.fsName===saveAs.fsName)project.save();
        }catch(ignored){}
        report('ERROR');
    }finally{app.endSuppressDialogs(false);}
})(JOB);
