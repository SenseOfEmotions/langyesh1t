// Read-only structure and editability audit. Dense segments and possible plug-ins need human review.
(function(){
    function inspect(p, dual) {
        var r={errors:[], warnings:[], effects:[], fonts:[], media:[], comps:0,layers:0,nulls:0,shapes:0,
               keys:0,bezier:0,expr:0,parented:0,root:[],motion:[],timeline:[],queue:p.renderQueue.numItems};
        var effects={}, fonts={}, main=null,edit=null, a="01  总控制台",b="02  自我创作修改台";
        function issue(s){r.errors.push(s);}
        function warn(s){r.warnings.push(s);}
        function walk(g, label, fd, shape) {
            if(!g)return;
            if(g.propertyType!=PropertyType.PROPERTY) {
                for(var i=1;i<=g.numProperties;i++) {
                    try{walk(g.property(i),label,fd,shape);}catch(e){warn("unreadable "+label+" / "+i+" "+e);}
                }
                return;
            }
            var path=label+" / "+g.name+" ("+g.matchName+")";
            if(g.canSetExpression){
                if(g.expressionError)issue(path+" : "+g.expressionError);
                if(g.expressionEnabled)r.expr++;
                else if(g.expression)warn("disabled expression "+path);
            }
            if(!g.numKeys || g.matchName=="ADBE Marker") return;
            var n=g.numKeys,bez=0,fast=0,run=0;
            r.keys+=n;
            for(var j=1;j<=n;j++){
                if(g.keyOutInterpolationType(j)==KeyframeInterpolationType.BEZIER)bez++;
                if(j>1 && (g.keyTime(j)-g.keyTime(j-1))<=fd*1.001)run++;else run=0;
                fast=Math.max(run,fast);
            }
            r.bezier+=bez;
            if(fast>=4)warn("review consecutive keys "+(fast+1)+" / "+path);
            if(shape && n>1 && !bez)warn("review shape timing "+path);
            if(n>=2)r.motion.push(path+" keys="+n+" bezier="+bez+" adjacent="+fast);
        }
        for(var i=1;i<=p.rootFolder.numItems;i++)r.root.push(p.rootFolder.item(i).name);
        if(r.queue)warn("existing render queue items "+r.queue);
        for(i=1;i<=p.numItems;i++) {
            var c=p.item(i);
            if(c instanceof FootageItem) {
                if(c.footageMissing)issue("missing "+c.name);
                if(c.file) {
                    if(!c.file.exists)issue("path "+c.file.fsName);
                    r.media.push(c.file.fsName);
                }
                continue;
            }
            if(!(c instanceof CompItem))continue;
            r.comps++;
            if(c.name==a){if(main && dual)issue("duplicate main");main=c;}
            if(c.name==b){if(edit && dual)issue("duplicate edit");edit=c;}
            for(var j=1;j<=c.numLayers;j++){
                var l=c.layer(j), nm=c.name+" / "+j+" "+l.name, sh=l instanceof ShapeLayer;
                r.layers++;if(l.nullLayer)r.nulls++;if(l.parent)r.parented++;if(sh)r.shapes++;
                if(l instanceof TextLayer){try{var face=l.text.sourceText.value.font;fonts[face]=true;}catch(e){warn("font "+nm)}}
                r.timeline.push(nm+" / "+(l.parent?l.parent.name:"-")+" / "+(l.source?l.source.name:"-")+" / "+
                    [l.startTime,l.inPoint,l.outPoint,l.stretch].join(" ")+" / "+(l.enabled?"on":"off"));
                var g=l.property("ADBE Effect Parade");
                if(g)for(var k=1;k<=g.numProperties;k++){
                    var e=g.property(k), id=e.matchName || e.name;
                    effects[id]=true;
                    if(/^Pseudo\//.test(id))warn("pseudo effect "+nm+" / "+id);
                }
                for(k=1;k<=l.numProperties;k++){
                    try{walk(l.property(k),nm,c.frameDuration,sh);}catch(ex){warn("review "+nm+" / "+k+" "+ex)}
                }
            }
        }
        for(var id in effects)if(effects.hasOwnProperty(id))r.effects.push(id);
        for(var face in fonts)if(fonts.hasOwnProperty(face))r.fonts.push(face);
        if(dual){
            if(r.root.length!=2 || r.root.slice(0).sort().join("/")!=[a,b].join("/"))issue("expected exactly two named root groups");
            if(!main || !edit)issue("missing desk composition");
            if(main && edit){
                var linked=0, staircase=0, prev=9999999;
                if(main.width!=edit.width || main.height!=edit.height || Math.abs(main.pixelAspect-edit.pixelAspect)>1e-6 ||
                   Math.abs(main.frameDuration-edit.frameDuration)>1e-7 || Math.abs(main.duration-edit.duration)>1e-6 ||
                   Math.abs(main.displayStartTime-edit.displayStartTime)>1e-6)issue("desk format mismatch");
                for(i=1;i<=main.numLayers;i++){
                    l=main.layer(i);
                    if(l.source && l.source.id==edit.id && l.enabled && !l.guideLayer)linked++;
                }
                if(linked!==1)issue("expected one enabled editing desk in master");
                for(i=1;i<=edit.numLayers;i++){
                    l=edit.layer(i);
                    if(!l.enabled || l.guideLayer || l.nullLayer || l.adjustmentLayer || !l.hasVideo)continue;
                    if(l.inPoint>prev+1e-6 || l.inPoint>=l.outPoint)issue("staircase order "+l.name);
                    if(l.shy && edit.hideShyLayers)warn("hidden visual "+l.name);
                    prev=l.inPoint;staircase++;
                }
                if(!staircase)issue("no visible shots");
            }
        }
        return r;
    }
    function write(r, file){
        if(file.exists)throw Error("Report already exists");
        file.encoding="UTF-8";
        if(!file.open("w"))throw Error("Cannot write report");
        try {
            for(var key in r)if(r.hasOwnProperty(key)) {
                var value=r[key];
                if(value instanceof Array)file.writeln("["+key+"] "+value.length+"\n"+value.join("\n"));
                else file.writeln(key+" "+value);
            }
        }finally{file.close();}
    }
    return {inspect:inspect,write:write};
}())
