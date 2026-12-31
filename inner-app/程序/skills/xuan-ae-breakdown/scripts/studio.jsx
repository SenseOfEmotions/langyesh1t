function createStudioDesks(ctx,plan,base,map) {
    function ok(cond,why){if(!cond)throw Error(why);}
    function module(name){
        var file=new File(ctx.scripts+"/"+name+".jsx");
        file.encoding="UTF-8";ok(file.open("r"),"缺少拆解脚本 "+name);
        var body=file.read();file.close();return eval(body);
    }
    var D=module("desks"),G=module("geometry"),M=module("motion"),A=module("audit"),F=module("film");
    var p=app.project,i,j,x,original=!!plan.original,ref=base,originalState=null;
    var controls=[],guides=[],gallery=[],entries=[],visuals=[],sounds=[],slots=[],titles=[],samples=[],motion=[],notes=[],limits=[],trials=[];
    var stageFolders=[],merges=0,positions=0,sourceItems={},captionRows=[],captionLinks=[];
    var fmt=function(n){return String(Math.round(n*1000)/1000);};
    function row(key,arr){
        var a=[key];for(var j=0;j<arr.length;j++)a.push(encodeURIComponent(String(arr[j])));
        entries.push(a.join("|"));
    }
    function number(n){return (n<10?"0":"")+n;}
    function same(a,b,eps){return Math.abs(a-b)<(eps||.00001);}
    function unique(name){
        var title=name,suffix=1;
        while(true){
            var exists=false;
            for(var k=1;k<=p.numItems;k++)if(p.item(k) instanceof CompItem&&p.item(k).name===title){exists=true;break;}
            if(!exists)return title;
            title=name+" "+(++suffix);
        }
    }
    function expression(q,s){
        q.expression=s;
        ok(q.expressionEnabled&&!q.expressionError,"不能联动 "+q.name+" "+q.expressionError);
    }
    function slider(layer,name){return layer.property("ADBE Effect Parade").property(name).property(1);}
    function find(id){
        if(typeof p.itemByID==="function")return p.itemByID(id);
        for(var k=1;k<=p.numItems;k++)if(p.item(k).id===id)return p.item(k);
        throw Error("无法定位工程项目 "+id);
    }
    function checkFile(file,action){
        ok(p&&p.file&&p.file.fsName===file.fsName,action+"路径核对失败");
    }
    function mute(l){if(l.hasAudio)l.audioEnabled=false;}
    var copySerial=0;
    function copyTimelineLayer(layer,destination){
        // A previous paste or a selected shape can change where AE inserts the
        // next layer. Tag only the throwaway timeline and resolve the new copy.
        var before=destination.numLayers,name=layer.name,tag="LY_copy_"+(++copySerial)+"_"+plan.nonce;
        layer.name=tag;
        try{layer.copyToComp(destination);}finally{layer.name=name;}
        var copy=destination.layer(tag);
        ok(copy&&destination.numLayers===before+1,"图层复制或定位失败 "+name);
        if(copy.index!==1)copy.moveToBeginning();
        ok(copy.index===1&&same(copy.startTime,layer.startTime,.0001),"图层复制后时序或叠放位置不同 "+name);
        copy.name=name;
        return copy;
    }
    function fit(l,c){
        var s=l.source,z=G.uniform(s.width,s.height,s.pixelAspect,c.width,c.height,c.pixelAspect,"contain");
        l.anchorPoint.setValue([s.width/2,s.height/2]);l.position.setValue([c.width/2,c.height/2]);
        l.scale.setValue([z,z]);
    }
    function bindContain(l,c){
        fit(l,c);
        expression(l.anchorPoint,"[thisLayer.width/2,thisLayer.height/2]");
        expression(l.scale,"var z=100*Math.min(thisComp.width*thisComp.pixelAspect/(thisLayer.width*thisLayer.source.pixelAspect),thisComp.height/thisLayer.height);[z,z]");
        mute(l);
    }
    function originalAudio(c){
        if(!c.hasAudio)return;
        var independent=[],simple=true;
        for(var k=1;k<=c.numLayers;k++){
            var l=c.layer(k);
            if(l.solo){simple=false;break;}
            if(!l.hasAudio||!l.audioEnabled)continue;
            var level=l.property("ADBE Audio Group").property("ADBE Audio Levels");
            if(!(l.source instanceof FootageItem)||l.guideLayer||l.timeRemapEnabled||l.stretch!==100||
               l.property("ADBE Effect Parade").numProperties||level.expressionEnabled||level.numKeys){
                simple=false;break;
            }
            independent.push({original:l,name:l.name,levels:level.value});
        }
        if(simple){
            for(k=0;k<independent.length;k++)sounds.push(independent[k]);
            if(independent.length)notes.push("原工程的 "+independent.length+" 条有效声音已按源时间、音量和入出点分开。请在总控制台调整各轨。");
        }else{
            sounds.push({source:c,name:"原工程声音 · 双击进入原轨道"});
            limits.push("原工程包含嵌套、变速、效果或音量自动化，保留原混音关系。请双击声音入口调整内部的独立轨道。");
        }
    }
    function preview(c){c.resolutionFactor=[1,1];}
    function make(name,section){
        var c=p.items.addComp(name,ref.width,ref.height,ref.pixelAspect,ref.duration,ref.frameRate);
        c.displayStartTime=ref.displayStartTime;c.bgColor=ref.bgColor;
        c.motionBlur=ref.motionBlur;c.shutterAngle=ref.shutterAngle;c.shutterPhase=ref.shutterPhase;
        preview(c);stageFolders.push([c,section]);return c;
    }
    function outline(item){
        return [item.width,item.height,item.pixelAspect,item.frameRate,item.duration,item.hasAudio,item.hasVideo];
    }
    function stamp(comp){
        var a=[comp.id,comp.numLayers,comp.width,comp.height,comp.pixelAspect,comp.duration,comp.frameDuration];
        for(var k=1;k<=comp.numLayers;k++){
            var l=comp.layer(k);
            a.push(l.name,l.source?l.source.id:0,l.parent?l.parent.index:0,l.inPoint,l.outPoint,l.startTime,l.stretch,
                   l.enabled,l.hasAudio&&l.audioEnabled,l.position?l.position.numKeys:0,l.rotation?l.rotation.numKeys:0,
                   l.scale?l.scale.numKeys:0,l.timeRemapEnabled?l.timeRemap.numKeys:0);
        }
        return a.join("|");
    }
    if(original){
        var file=new File(plan.original);
        ok(file.exists&&!p.numItems&&!p.dirty&&!p.file&&!p.activeItem,"原工程工作副本或会话不符。");
        p=readWorkingAep(ctx,plan.original);
        var candidates=[],all=[],active=p.activeItem,srcState=[],byName={},knownPaths={};
        for(i=0;i<plan.media.length;i++){
            var filename="@"+plan.media[i].originalName.toLowerCase();
            ok(!byName[filename],"有同名素材，无法唯一重链 "+plan.media[i].originalName);
            byName[filename]=plan.media[i];
        }
        for(i=1;i<=p.numItems;i++){
            x=p.item(i);
            if(x instanceof CompItem){
                if(x.name==="01  总控制台"||x.name==="02  自我创作修改台")throw Error("源工程已有双台，请从原始合成工程开始，避免覆盖现有控制。");
                all.push(x);srcState.push([x.id,stamp(x)]);
                if(plan.comp||plan.compId){
                    if((!plan.comp||x.name===plan.comp)&&(!plan.compId||x.id===plan.compId))candidates.push(x);
                }else if(x.usedIn.length===0)candidates.push(x);
                if(x.proxySource)throw Error("原工程使用了代理，请先确认并随附完整代理。");
            }else if(x instanceof FootageItem){
                if(x.proxySource)throw Error("素材使用了代理，无法安全归集 "+x.name);
                if(!x.file){ok(!x.footageMissing,"缺少外部素材 "+x.name);continue;}
                var old=x.file,leaf=old.fsName.split(/[\\\/]/).pop(),id="@"+leaf.toLowerCase(),match=byName[id];
                ok(match,"缺少同名配套素材，请附加 "+leaf);
                ok(!knownPaths[id]||knownPaths[id]===old.fsName,"原工程有不同路径的同名素材，请先区分 "+leaf);
                knownPaths[id]=old.fsName;
                var copy=new File(match.path),before=outline(x),name=x.name;
                ok(copy.exists&&(!old.exists||copy.length===old.length),"同名素材大小不同 "+leaf);
                ok(!(/\.(png|jpe?g|webp)$/i.test(leaf)&&!x.mainSource.isStill),"请先确认原工程的图片序列 "+leaf);
                x.replace(copy);x.name=name;
                var after=outline(x);
                for(j=0;j<before.length;j++)ok(before[j]===after[j]||typeof before[j]==="number"&&same(before[j],after[j],.0001),"重链后素材解释或时长发生变化 "+leaf);
                ok(x.file.fsName===copy.fsName&&!x.footageMissing,"素材重链失败 "+leaf);
            }
        }
        if(!plan.compId&&!plan.comp&&candidates.length!==1&&active instanceof CompItem)candidates=[active];
        ok(candidates.length===1,"请选择唯一的原工程主合成。");
        base=candidates[0];
        if(plan.originalFormat){
            var expected=plan.originalFormat;
            ok(base.width===expected.width&&base.height===expected.height&&same(base.frameRate,expected.fps,.0001)&&
               same(base.duration,expected.duration,.0001),"主合成与预读信息不符，请重新选择。");
        }
        ok(base.numLayers&&base.duration>0,"原主合成没有图层。");
        originalState=srcState;
        var width=plan.width||base.width,height=plan.height||base.height,fps=plan.fps||base.frameRate;
        ok(width>=4&&width<=30000&&height>=4&&height<=30000&&fps>=1&&fps<=(plan.major>=18?240:99)+.00001,"原工程的合成参数超过所选 AE 版本范围。");
        var frameCount=Math.max(1,Math.round(base.duration*fps));
        ref=p.items.addComp(unique("交接画幅"),width,height,plan.width?1:base.pixelAspect,frameCount/fps,fps);
        ref.displayStartTime=base.displayStartTime;ref.bgColor=base.bgColor;
        ref.motionBlur=base.motionBlur;ref.shutterAngle=base.shutterAngle;ref.shutterPhase=base.shutterPhase;
        var cuts=[0],starts=[],ends={},marker=base.markerProperty;
        for(i=1;i<=base.numLayers;i++){
            var l=base.layer(i);
            if(l.enabled&&l.hasVideo&&!l.nullLayer&&!l.guideLayer&&!l.adjustmentLayer&&l.source){
                var s=Math.round(l.inPoint*fps),e=Math.round(l.outPoint*fps);
                if(e>s){starts.push(s);ends["f"+e]=true;}
            }
        }
        for(i=0;i<starts.length;i++)if(ends["f"+starts[i]])cuts.push(starts[i]);
        if(marker)for(i=1;i<=marker.numKeys;i++)cuts.push(Math.round(marker.keyTime(i)*fps));
        cuts.sort(function(a,b){return a-b;});
        plan.shots=[];
        for(i=0;i<cuts.length;i++)if(cuts[i]>=0&&cuts[i]<frameCount&&(i===0||cuts[i]!==cuts[i-1])){
            if(plan.shots.length)plan.shots[plan.shots.length-1].end=cuts[i];
            plan.shots.push({start:cuts[i],end:frameCount});
        }
        limits.push("保留原工程「"+base.name+"」的图层、父子关系、效果、动画和素材解释。原合成的修改作用于所有引用，单镜构图和运动请在修改台调整。");
        if(plan.width||plan.fps)limits.push("原合成保持原始参数，输出双台按目标画幅等比适配，目标帧率按时间采样。");
        originalAudio(base);
        for(i=0;i<all.length;i++){
            var hasText=false;
            for(j=1;j<=all[i].numLayers;j++)if(all[i].layer(j) instanceof TextLayer){
                titles.push([all[i].id,j]);hasText=true;
            }
            if(hasText)captionRows.push(all[i]);
        }
    }

    var fd=ref.frameDuration,center=[ref.width/2,ref.height/2],last=Math.round(ref.duration/fd);
    if(plan.maskEngine)limits.push("本次新建工程使用 ExtendScript 表达式引擎。可选中蒙版所在层按 U 编辑参数曲线。添加仅适用于新版 JavaScript 的表达式前，请先另存副本并复查。");
    var runByIndex={},byComp={},textGuide=null,sourceGroups={},remapped=[];
    function linkMotion(slot,l){
        bindContain(l,slot);
        l.comment="按住 Alt 将新素材拖到这一层。保持构图框不变，横竖画面等比居中。";
        ok(same(l.scale.value[0],100,.01)&&same(l.scale.value[1],100,.01),"初始替换框比例错误");
    }
    function replacement(src,tag,duration,run){
        var slot=p.items.addComp("替换 "+number(slots.length+1)+"  "+tag,src.width,src.height,src.pixelAspect,duration,ref.frameRate);
        var pic=slot.layers.add(src);pic.name="可替换原片 · "+src.name;
        pic.startTime=0;pic.inPoint=0;pic.outPoint=duration;
        linkMotion(slot,pic);
        if(run&&run.end-run.start>1){
            var pairs=[],size=run.end-run.start,max=Math.max(0,Math.round(src.duration/src.frameDuration)-1);
            function add(f,t){
                var sf=Math.min(max,Math.max(0,t/src.frameDuration));
                if(!pairs.length||pairs[pairs.length-1][0]<f)pairs.push([f,sf,"linear"]);
            }
            for(var j=0;j<run.segments.length;j++){
                var a=run.segments[j],unit=(a[3]-a[2])/(a[1]-a[0]),offset=unit<0?-src.frameDuration:0;
                add(a[0]-run.start,a[2]+offset);
                if(j===run.segments.length-1)add(size-1,a[3]-unit+offset);
            }
            if(pairs[pairs.length-1][0]!==size-1)add(size-1,a[3]-unit+offset);
            var timing=M.retime(pic,pairs,0,size);
            ok(timing.numKeys===pairs.length,"时间重映射关键点数量不符");
            remapped.push([slot.id,pairs,src.frameDuration]);
            if(run.members.length>1)merges++;
        }
        slots.push(slot.id);stageFolders.push([slot,0]);gallery.push([slot,tag]);
        return slot;
    }
    function addGuide(c){
        guides.push(c);
    }
    function groupIndex(comp){
        var list=byComp["c"+comp.id];
        if(!list){list=[];byComp["c"+comp.id]=list;}
        return list;
    }
    function addLayer(l,kind,n){
        groupIndex(l.containingComp).push({layer:l,kind:kind,index:n,order:l.index});
    }
    function prepareTimeline(){
        var i,j,k,r,clip,layer;
        for(i=0;i<map.sources.length;i++)sourceItems[i]=find(map.sources[i]);
        for(i=0;i<plan.runs.length;i++){
            r=plan.runs[i];
            if(r.end-r.start<2)continue;
            for(j=0;j<r.members.length;j++)runByIndex["k"+r.members[j]]=r;
        }
        if(map.captions.length){
            textGuide=make(unique("改字与署名"),0);addGuide(textGuide);
            for(i=0;i<map.captions.length;i++){
                layer=map.captions[i];
                var t=copyTimelineLayer(layer,textGuide);
                t.name="文案 "+number(i+1);t.enabled=true;t.comment="双击文字内容直接修改。";
                var box=plan.recovery&&plan.recovery[plan.captions[i].id];
                if(box)F.center(t,box,textGuide,sourceItems[0]);
                captionRows.push(t.name);
                addLayer(layer,"text",i);
            }
            for(i=0;i<captionRows.length;i++)titles.push([textGuide.id,textGuide.layer(captionRows[i]).index]);
        }
        for(i=0;i<map.clips.length;i++){
            layer=map.clips[i];clip=plan.clips[i];
            if(layer.hasAudio&&(layer.audioEnabled||!clip.visible)){
                sounds.push({layer:layer,name:clip.lane+" · "+plan.media[clip.source].name,clip:clip});
            }
            if(clip.visible)addLayer(layer,"picture",i);
        }
        for(i=0;i<map.transitions.length;i++)addLayer(map.transitions[i],"effect",i);
        for(i=1;i<=p.numItems;i++){
            var comp=p.item(i);
            if(!(comp instanceof CompItem)||comp===textGuide)continue;
            for(j=1;j<=comp.numLayers;j++){
                layer=comp.layer(j);
                if(layer.source instanceof CompItem){
                    addLayer(layer,"group",0);sourceGroups["c"+layer.source.id]=layer.source;
                }
            }
        }
        for(var id in byComp)if(byComp.hasOwnProperty(id))byComp[id].sort(function(a,b){return b.order-a.order;});
    }
    function fillShot(source,target,shot,n){
        var active=groupIndex(source),count=0,lo=shot.start*fd,hi=shot.end*fd;
        for(var k=0;k<active.length;k++){
            var entry=active[k],l=entry.layer,index=entry.index,c=plan.clips[index],run,slot;
            var from=l.inPoint,to=l.outPoint;
            if(entry.kind==="picture"){
                run=runByIndex["k"+c.index];
                if(run){
                    if(run.members[0]!==c.index)continue;
                    from=run.start*fd;to=run.end*fd;
                }
            }
            if(from>=hi-.000001||to<=lo+.000001)continue;
            var nested=null;
            if(entry.kind==="group"){
                nested=make("镜头 "+number(n+1)+" · "+l.source.name,0);
                if(!fillShot(l.source,nested,shot,n)){nested.comment="本段无可见内容";continue;}
            }
            var v=copyTimelineLayer(l,target);mute(v);
            if(entry.kind==="picture"){
                var orig=sourceItems[run?run.source:c.source],tag=number(n+1)+" · "+l.name;
                var duration=orig.mainSource.isStill?Math.max(ref.duration,to-l.startTime):Math.max(fd,orig.duration);
                if(run)duration=(run.end-run.start)*fd;
                slot=replacement(orig,tag,Math.min(10800,duration),run);
                v.replaceSource(slot,false);v.name=l.name;
                if(run){v.startTime=from;v.inPoint=from;v.outPoint=to;}
                mute(v);
                if(!run)ok(same(v.startTime,l.startTime,fd+.00001),"图层源时间发生了偏移");
                ok(v.property("ADBE Mask Parade").numProperties===l.property("ADBE Mask Parade").numProperties,"蒙版未保留");
                ok(v.scale.numKeys===l.scale.numKeys&&v.rotation.numKeys===l.rotation.numKeys&&v.opacity.numKeys===l.opacity.numKeys,"原有运动关键帧丢失");
                ok(v.enabled===l.enabled&&v.blendingMode===l.blendingMode,"原有轨道或混合模式发生变化");
            }else if(entry.kind==="text"){
                var box=plan.recovery&&plan.recovery[plan.captions[index].id];
                if(box)F.caption(target,v,box,sourceItems[0],n,captionRows[index]);
                else v.name=captionRows[index]+" · "+v.name;
                captionLinks.push([target.id,v.name,captionRows[index],l.text.sourceText.value.text]);
            }else if(entry.kind==="group"){
                v.replaceSource(nested,false);v.name=l.name;mute(v);
            }else if(entry.kind==="effect"){
                ok(v.opacity.numKeys===3,"转场强度曲线丢失");
            }
            v.inPoint=Math.max(from,lo);v.outPoint=Math.min(to,hi);
            ok(v.outPoint>v.inPoint,"镜头区间为空");
            count++;
        }
        return count;
    }
    if(!original)prepareTimeline();
    function timeSamples(a,b){
        var frames=[a];if(b-a>=3)frames.push(Math.floor((a+b-1)/2));if(b-a>=2)frames.push(b-1);
        return frames;
    }
    function takeShot(shot,n){
        var c=make("镜头 "+number(n+1)+"  画面与路径",1),subjects=[],j;
        c.workAreaStart=0;c.workAreaDuration=(shot.end-shot.start)*fd;c.workAreaStart=shot.start*fd;
        c.time=shot.start*fd;
        if(original){
            var nativeLayer=c.layers.add(base);nativeLayer.name="原始层级 · "+base.name;
            nativeLayer.startTime=0;nativeLayer.inPoint=shot.start*fd;nativeLayer.outPoint=shot.end*fd;
            bindContain(nativeLayer,c);
        }else fillShot(base,c,shot,n);
        for(j=1;j<=c.numLayers;j++)subjects.push(c.layer(j));
        if(!subjects.length){
            var empty=c.layers.addShape();empty.name="透明区间 · 可放入新画面";subjects.push(empty);
        }
        var check=n===0||n===plan.shots.length-1||n===Math.floor(plan.shots.length/2);
        var frames=timeSamples(shot.start,shot.end);
        var before=check?G.capture([subjects[0]],frames):null;
        var nodes=G.chain(subjects,["构图 · F3 联动","运动 · 可调路径","效果 · 局部微震"],center);
        if(shot.end-shot.start>=2){
            if(!plan.tracks||!plan.tracks[n])M.curve(c,nodes[1].position,[[shot.start,center],[shot.end-1,center]]);
            M.curve(c,nodes[1].rotation,[[shot.start,0],[shot.end-1,0]]);
            motion.push([c.id,shot.start,shot.end]);
        }
        if(check){
            var diff=G.compare(before,G.capture([subjects[0]],frames),.1,.001);
            ok(diff.ok,"镜头 "+(n+1)+" 构图偏移 "+diff.worstPx);
            positions+=diff.count;
            samples.push([c.id,subjects[0].index,frames,before]);
        }
        controls.push({comp:c,name:"镜头 "+number(n+1),start:shot.start,end:shot.end,src:shot.start,control:nodes[0]});
        visuals.push([nodes[2],shot.start]);
        if(plan.tracks&&plan.tracks[n])F.track(c,nodes[1],plan.tracks[n],n,M,center);
    }
    for(i=0;i<plan.shots.length;i++)takeShot(plan.shots[i],i);

    if(original){
        function nativeGuide(name,comps){
            var g=make(unique(name),0);
            for(var k=0;k<comps.length;k++){
                var layer=g.layers.add(comps[k]);mute(layer);fit(layer,g);
                layer.name=comps[k].name+" · 双击修改原图层";layer.enabled=k===0;
            }
            addGuide(g);
        }
        if(captionRows.length)nativeGuide("改字与署名",captionRows);
        nativeGuide("原合成与素材", [base]);
        notes.push("双击「原合成与素材」，再双击原合成进入原始图层。按 Alt 拖入新素材可保留既有的动画，请沿用原尺寸和像素比例。");
    }else{
        for(i=0;i<plan.media.length;i++){
            if(plan.source==="video"&&i>0){
                var alt=sourceItems[i];
                if(alt.hasVideo)replacement(alt,"配套素材 · "+alt.name,alt.mainSource.isStill?ref.duration:Math.max(fd,alt.duration),null);
                else if(alt.hasAudio)sounds.push({source:alt,name:"配套音轨 · "+alt.name,off:true});
            }
        }
        if(gallery.length){
            for(i=0;i<gallery.length;i+=12){
                var g=make(unique("换图与视频"+(gallery.length>12?" "+number(i/12+1):"")),0);
                var count=Math.min(gallery.length-i,12),cols=Math.min(4,Math.max(1,Math.ceil(Math.sqrt(count*ref.width/ref.height)))),rows=Math.ceil(count/cols);
                var bw=ref.width/cols,bh=ref.height/rows;
                for(j=0;j<count;j++){
                    var tile=gallery[i+j],src=tile[0],image=g.layers.add(src);
                    image.name=tile[1]+" · 双击";mute(image);
                    var z=G.uniform(src.width,src.height,src.pixelAspect,bw*.95,bh*.95,ref.pixelAspect,"contain");
                    image.scale.setValue([z,z]);image.position.setValue([(j%cols+.5)*bw,(Math.floor(j/cols)+.5)*bh]);
                }
                addGuide(g);
            }
            notes.push("双击「换图与视频」，再双击对应镜头。按住 Alt 把新素材拖到可替换原片层，横竖图会自动等比居中。替换视频请覆盖原使用时段。");
        }
        if(plan.source==="video"&&plan.media.length>1)limits.push("随附素材已放入替换入口或默认关闭的音轨。未确认用途的内容没有叠加到原画面或混音。");
        if(plan.source==="timeline")limits.push("保留当前剪辑中的图层时序和源片。原视频内已经合成的表演、文字与光效仍在视频中。");
    }
    var d=D.build({format:ref,shots:controls,guides:guides}),main=d.main,edit=d.edit,masterID=main.id,editID=edit.id;
    var names=[],audioState=[],deskState=[],root=p.rootFolder;
    function shake(prop,prefix,frequency){
        expression(prop,prefix+";value+[a*Math.sin(time*"+frequency+"+0.73),a*0.65*Math.cos(time*"+(frequency+17)+"+0.21)]");
    }
    preview(main);preview(edit);mute(d.screen);
    D.control(d.ctrl,"ADBE Point Control","全片位置偏移",[0,0]);
    D.control(d.ctrl,"ADBE Slider Control","全局冲击（像素）",0);
    var prefix='var h=thisComp.layer("'+d.ctrl.name+'"); var a=h.effect("全局冲击（像素）")(1);';
    expression(d.screen.position,prefix+'value+h.effect("全片位置偏移")(1)+[a*Math.sin(time*53+0.73),a*0.65*Math.cos(time*70+0.21)]');
    for(i=0;i<d.clips.length;i++){
        var clip=d.clips[i],node=visuals[i][0];
        D.control(clip,"ADBE Slider Control","微震（像素）",0);
        shake(node.position,'var a=comp("02  自我创作修改台").layer("'+clip.name+'").effect("微震（像素）")(1)',83);
        names.push(clip.name+"    "+fmt(clip.inPoint)+" – "+fmt(clip.outPoint)+" 秒");
        deskState.push([clip.source.id,clip.index,clip.inPoint,clip.outPoint,clip.startTime]);
    }
    var measured=F.bind(d,D,expression);
    if(measured[0])notes.push("识别出 "+measured[0]+" 处压片文字。默认关闭覆盖，在改字入口校对后，到修改台按 F3 勾选「启用识别文字」。底板只估计背景颜色，复杂背景需要修补。");
    if(measured[1])limits.push("有 "+measured[1]+" 镜从画面跟踪得到平移参考。F3 轨迹强度默认 100%，修改运动路径关键帧可叠加偏移。片内运动没有单独剥离，降低强度时请检查边缘。");
    for(i=0;i<sounds.length;i++){
        var a=sounds[i],voice;
        if(a.original){
            var srcVoice=a.original;
            voice=main.layers.add(srcVoice.source);
            voice.startTime=srcVoice.startTime;voice.inPoint=srcVoice.inPoint;voice.outPoint=srcVoice.outPoint;
            voice.audioEnabled=true;
            voice.property("ADBE Audio Group").property("ADBE Audio Levels").setValue(a.levels);
            ok(same(voice.inPoint,srcVoice.inPoint,fd)&&same(voice.outPoint,srcVoice.outPoint,fd)&&same(voice.startTime,srcVoice.startTime,fd),"原声音时间未保持");
        }else if(a.layer){
            voice=copyTimelineLayer(a.layer,main);
            voice.audioEnabled=a.layer.audioEnabled;
            ok(same(voice.inPoint,a.layer.inPoint,fd)&&same(voice.outPoint,a.layer.outPoint,fd)&&same(voice.startTime,a.layer.startTime,fd),"声音时间点未保持");
        }else{
            voice=main.layers.add(a.source);
            voice.startTime=0;voice.inPoint=0;voice.outPoint=Math.min(ref.duration,a.source.duration);voice.audioEnabled=!a.off;
        }
        voice.moveToEnd();voice.enabled=false;voice.label=14;voice.name="声音 "+number(i+1)+"  "+a.name;
        var volume=voice.property("ADBE Audio Group").property("ADBE Audio Levels");
        audioState.push([voice.index,voice.source.id,voice.startTime,voice.inPoint,voice.outPoint,voice.audioEnabled,volume.numKeys,volume.valueAtTime(voice.inPoint,false)[0]]);
    }
    if(!original){
        // The intermediate timeline has served its purpose. Only the actual new
        // picture, voice and caption layers remain in the delivery project.
        base.remove();
        for(var sg in sourceGroups)if(sourceGroups.hasOwnProperty(sg))sourceGroups[sg].remove();
    }else ref.remove();
    for(i=0;i<stageFolders.length;i++)stageFolders[i][0].parentFolder=d.stages[stageFolders[i][1]];
    for(i=0;i<guides.length;i++)guides[i].parentFolder=d.masterFolder;
    for(i=root.numItems;i>=1;i--){
        x=root.item(i);
        if(x.id!==d.masterFolder.id&&x.id!==d.editFolder.id)x.parentFolder=d.stock;
    }
    for(i=p.numItems;i>=1;i--){
        x=p.item(i);
        if(!original&&x instanceof FootageItem&&x.file&&x.usedIn.length===0)x.remove();
    }
    // Resolve unique caption names in the completed stack before recording indices.
    for(i=0;i<captionLinks.length;i++){
        var link=captionLinks[i],targetText=find(link[0]).layer(link[1]),textName=link[2];
        ok(targetText instanceof TextLayer,"镜头文字编号丢失 "+textName);
        expression(targetText.text.sourceText,'comp("'+textGuide.name+'").layer("'+textName+'").text.sourceText.valueAtTime(time).toString()');
        ok(targetText.text.sourceText.valueAtTime(targetText.inPoint,false).text===link[3],"文字联动未保留原文 "+textName);
        link[1]=targetText.index;
    }
    main.time=0;edit.time=0;
    D.open(d);
    var deliveryFile=new File(plan.deliveryFile);
    ok(!deliveryFile.exists,"交付路径已经存在");
    p.save(deliveryFile);checkFile(deliveryFile,"保存交付");
    ok(deliveryFile.exists,"AE 没有写入工程");
    p.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    p=app.open(deliveryFile);checkFile(deliveryFile,"重新打开");
    main=find(masterID);edit=find(editID);
    for(i=0;i<captionLinks.length;i++){
        var link=captionLinks[i],targetText=find(link[0]).layer(link[1]),sourceProp=targetText.text.sourceText;
        ok(sourceProp.expressionEnabled&&sourceProp.expression.indexOf('layer("'+link[2]+'")')>=0&&
           sourceProp.valueAtTime(targetText.inPoint,false).text===link[3],"重开后文字联动或内容有误 "+link[2]);
    }
    var audit=A.inspect(p,true);
    A.write(audit,new File(ctx.dir+"/audit.txt"));
    ok(!audit.errors.length,"重开审核失败 "+audit.errors.slice(0,3).join(" / "));
    ok(!audit.queue||original,"拆解意外创建了渲染队列。");
    ok(main.width===plan.width||!plan.width,"交付宽度错误");
    ok(main.height===plan.height||!plan.height,"交付高度错误");
    ok(!plan.fps||same(main.frameRate,plan.fps,.001),"交付帧率错误");
    ok(same(main.duration,fd*last,fd*.51)&&same(main.frameDuration,fd,.0000001),"交付时长或帧率不同");
    if(originalState)for(i=0;i<originalState.length;i++){
        var state=originalState[i];
        ok(stamp(find(state[0]))===state[1],"原合成的源层、父级、时序或关键帧有变动。");
    }
    function verifyAudio(){
        for(var i=0;i<audioState.length;i++){
            var a=audioState[i],l=main.layer(a[0]),q=l.property("ADBE Audio Group").property("ADBE Audio Levels");
            ok(!l.enabled&&l.source.id===a[1]&&same(l.startTime,a[2],fd)&&same(l.inPoint,a[3],fd)&&same(l.outPoint,a[4],fd)&&
               l.audioEnabled===a[5]&&q.numKeys===a[6]&&same(q.valueAtTime(l.inPoint,false)[0],a[7],.02),"独立音轨时序或音量不符");
        }
        for(var j=1;j<=main.numLayers;j++){
            var l=main.layer(j);
            if(l.enabled&&l.hasVideo&&l.hasAudio)ok(!l.audioEnabled,"嵌套音轨重复输出");
        }
    }
    verifyAudio();
    for(i=0;i<deskState.length;i++){
        var st=deskState[i],restored=edit.layer(st[1]);
        ok(restored.source.id===st[0]&&same(restored.inPoint,st[2],.0005)&&same(restored.outPoint,st[3],.0005)&&same(restored.startTime,st[4],.0005),"镜头重开后时间边界不同");
    }
    for(i=0;i<remapped.length;i++){
        var data=remapped[i],q=find(data[0]).layer(1).timeRemap;
        ok(q.numKeys===data[1].length,"重映射关键点数量变化");
        for(j=0;j<data[1].length;j++){
            var pair=data[1][j];
            ok(same(q.keyTime(j+1),pair[0]*fd,.0005)&&same(q.keyValue(j+1),pair[1]*data[2],.0005),"变速源帧错误");
        }
    }
    for(i=0;i<samples.length;i++){
        var sample=samples[i],actual=G.capture([find(sample[0]).layer(sample[1])],sample[2]);
        var delta=G.compare(sample[3],actual,.15,.001);
        ok(delta.ok,"重开后投影偏差 "+delta.worstPx);
        positions+=delta.count;
    }

    var test=new File(ctx.dir+"/trial.aep");
    p.save(test);checkFile(test,"试改隔离");
    ok(test.fsName!==deliveryFile.fsName,"试改目标必须是独立副本");
    var ctrl=main.layer("总控  |  F3 整体构图"),mix=main.layer("自我创作修改台 · 双击");
    var first=edit.layer(deskState[0][1]),subject=first.source.layer("构图 · F3 联动"),micro=first.source.layer("效果 · 局部微震");
    var at=first.inPoint,baseline=subject.position.valueAtTime(at,false),other=edit.numLayers>1?edit.layer(1).source.layer("构图 · F3 联动"):null;
    slider(first,"位置偏移").setValue([18,-11]);
    var moved=subject.position.valueAtTime(at,false);
    ok(same(moved[0]-baseline[0],18,.05)&&same(moved[1]-baseline[1],-11,.05),"F3 位置联动失效");
    if(other)ok(same(other.position.value[0],center[0],.05),"试改影响邻镜");
    slider(first,"位置偏移").setValue([0,0]);
    slider(first,"大小（%）").setValue(118);
    ok(same(subject.scale.valueAtTime(at,false)[0],118,.05),"镜头大小联动失效");
    slider(first,"大小（%）").setValue(100);
    slider(first,"角度偏移").setValue(7);
    ok(same(subject.rotation.valueAtTime(at,false),7,.05),"镜头角度联动失效");
    slider(first,"角度偏移").setValue(0);
    trials.push("F3 构图和独立镜头");
    var impact=slider(ctrl,"全局冲击（像素）"),local=slider(first,"微震（像素）");
    impact.setValue(12);
    ok(!same(mix.position.valueAtTime(0,false)[0],center[0],.1),"全局冲击无效");
    impact.setValue(0);local.setValue(8);
    ok(!same(micro.position.valueAtTime(0,false)[0],center[0],.1)&&same(mix.position.valueAtTime(0,false)[0],center[0],.05),"微震没有独立联动");
    local.setValue(0);
    ok(same(micro.position.valueAtTime(at,false)[0],center[0],.05),"震幅归零后位置未恢复");
    trials.push("冲击和微震单独归零");
    var checkedText=false,checkedTrack=false;
    for(i=0;i<deskState.length;i++){
        var entry=edit.layer(deskState[i][1]),fx=entry.property("ADBE Effect Parade");
        if(!checkedText&&fx.property("启用识别文字")){
            var toggle=slider(entry,"启用识别文字"),caption=null,matte=null;
            for(j=1;j<=entry.source.numLayers;j++){
                var content=entry.source.layer(j);
                if(content instanceof TextLayer&&content.name.indexOf("识别 · ")===0)caption=content;
                if(content.name.indexOf("遮字底板 · ")===0)matte=content;
            }
            ok(caption&&matte&&caption.opacity.valueAtTime(caption.inPoint,false)===0&&matte.opacity.valueAtTime(matte.inPoint,false)===0,"压片识别结果意外覆盖底片");
            toggle.setValue(1);
            ok(caption.opacity.valueAtTime(caption.inPoint,false)>99&&matte.opacity.valueAtTime(matte.inPoint,false)>99,"压片文字开关联动失效");
            toggle.setValue(0);checkedText=true;trials.push("识别文字和遮字底板开关");
        }
        if(!checkedTrack&&fx.property("轨迹强度（%）")){
            var control=slider(entry,"轨迹强度（%）"),pathNode=entry.source.layer("运动 · 可调路径");
            for(j=0;j<2&&!checkedTrack;j++){
                var axis=pathNode.position.getSeparationFollower(j);
                for(var k=1;k<=axis.numKeys&&!checkedTrack;k++){
                    var atKey=axis.keyTime(k),travel=axis.keyValue(k)-center[j];
                    if(Math.abs(travel)<1)continue;
                    ok(same(axis.valueAtTime(atKey,false),center[j],.1),"参考轨迹重复施加了原片位移");
                    control.setValue(50);
                    ok(same(axis.valueAtTime(atKey,false),center[j]-travel/2,.15),"轨迹强度调节未生效");
                    control.setValue(100);checkedTrack=true;trials.push("平移参考轨迹的默认值和半强度");
                }
            }
        }
    }
    ok((!measured[0]||checkedText)&&(!measured[1]||checkedTrack),"分镜分析的控制项未通过副本试调");
    if(motion.length){
        var m=motion[0],curve=find(m[0]).layer("运动 · 可调路径").rotation,mid=(m[1]+m[2]-1)*fd/2;
        ok(curve.numKeys===2&&curve.keyOutInterpolationType(1)===KeyframeInterpolationType.BEZIER,"路径曲线无法编辑");
        curve.setValueAtKey(2,12);
        ok(curve.valueAtTime(mid,false)>0,"角度曲线中点未响应");
        curve.setValueAtKey(2,0);trials.push("贝塞尔曲线");
    }
    if(titles.length){
        var changed=false;
        for(i=0;i<titles.length&&!changed;i++){
            var t=find(titles[i][0]).layer(titles[i][1]),prop=t.text.sourceText;
            if(t.locked||prop.expressionEnabled)continue;
            var was=prop.value,doc=prop.value,example="试改 · 横竖画面 123";
            doc.text=example;
            if(prop.numKeys)prop.setValueAtKey(1,doc);else prop.setValue(doc);
            ok((prop.numKeys?prop.keyValue(1):prop.value).text===example,"文字编辑未生效");
            if(!original){
                var linked=0;
                for(j=0;j<captionLinks.length;j++){
                    var link=captionLinks[j];
                    if(link[2]!==t.name)continue;
                    var text=find(link[0]).layer(link[1]);
                    ok(text.text.sourceText.valueAtTime(text.inPoint,false).text===example,"源文本试改未传到镜头 "+t.name);
                    linked++;
                }
                ok(linked>0,"找不到文案引用 "+t.name);
            }
            if(!prop.numKeys)prop.setValue(was);
            changed=true;trials.push("中文文案修改");
        }
        if(!changed)limits.push("原有文字全部锁定或受表达式控制，需在原控制源操作，未覆盖文字表达式。");
    }
    var replaced=false,speed=false;
    function testSpeed(layer){
        if(!layer.canSetTimeRemapEnabled||layer.source.duration<=fd*2||layer.outPoint-layer.inPoint<=fd*2)return false;
        var end=layer.outPoint,srcEnd=layer.source.duration;
        if(!layer.timeRemapEnabled)layer.timeRemapEnabled=true;
        var remap=layer.timeRemap,time=layer.inPoint+(end-layer.inPoint)*.45;
        var srcTime=remap.valueAtTime(time,false),newTime=srcTime>fd?srcTime*.62:srcEnd*.5;
        remap.setValueAtTime(time,newTime);
        ok(same(remap.valueAtTime(time,false),newTime,.001)&&same(layer.outPoint,end,fd+.00001),"变速编辑改变了片段长度");
        return true;
    }
    for(i=0;i<slots.length&&!speed;i++)speed=testSpeed(find(slots[i]).layer(1));
    if(!speed&&original)speed=testSpeed(first.source.layer(1));
    if(speed)trials.push("变速与镜头时长");
    function substitute(layer,w,h){
        var c=layer.containingComp,solid=c.layers.addSolid([.2,.6,.6],"试改替换",w,h,1,c.duration);
        var src=solid.source;solid.remove();
        layer.replaceSource(src,false);
        var z=layer.scale.value,anchor=layer.anchorPoint.value,pos=layer.position.value;
        ok(same(z[0],z[1],.01)&&same(z[0],G.uniform(w,h,1,c.width,c.height,c.pixelAspect,"contain"),.02)&&
           same(anchor[0],w/2,.05)&&same(anchor[1],h/2,.05)&&same(pos[0],c.width/2,.05)&&same(pos[1],c.height/2,.05),"替换画面发生拉伸或偏移");
    }
    if(slots.length){
        var trial=find(slots[0]).layer(1);
        if(trial.timeRemapEnabled)trial.timeRemapEnabled=false;
        substitute(trial,800,450);substitute(trial,450,800);
        trials.push("横竖素材等比替换");
    }else if(original){
        var trial=first.source.layer(1);
        if(trial.timeRemapEnabled)trial.timeRemapEnabled=false;
        substitute(trial,800,450);substitute(trial,450,800);
        trials.push("原合成外框横竖适配");
    }
    verifyAudio();
    if(audioState.length)trials.push("音轨开关、音量和时间位置");
    ok(main.duration===edit.duration&&same(main.duration,fd*last,fd*.51),"编辑后工程时长错误");
    row("audit",["ok"]);row("format",[main.width,main.height,main.frameRate,main.duration]);
    row("counts",[audit.comps,audit.layers,titles.length,sounds.length,merges,positions,measured[0],measured[1]]);
    row("shots",names);row("media",audit.media);row("effects",audit.effects);row("fonts",audit.fonts);
    row("warnings",audit.warnings);row("limits",limits);row("change",notes);row("trials",trials);
    return entries.join("\n");
}
