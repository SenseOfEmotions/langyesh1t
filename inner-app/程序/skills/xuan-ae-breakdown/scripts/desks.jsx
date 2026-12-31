// Builds new delivery compositions from prepared shots. Does not disassemble an unknown timeline.
(function () {
    var one="01  总控制台", two="02  自我创作修改台";
    function ok(b,m){if(!b)throw Error(m);}
    function folder(name, parent){var f=app.project.items.addFolder(name);if(parent)f.parentFolder=parent;return f;}
    function fx(l,m,n,v){
        var g=l.property("ADBE Effect Parade");
        ok(g.canAddProperty(m) && !g.property(n),"Missing or duplicate control "+n);
        var e=g.addProperty(m);e.name=n;e.property(1).setValue(v);return e.property(1);
    }
    function expr(q,s) {
        ok(!q.expression,"Linked property: "+q.name);
        q.expression=s;
        ok(q.expressionEnabled && !q.expressionError, "Broken expression: "+q.expressionError);
    }
    function numbered(i){return (i<10 ? "0" : "")+i;}
    function rigShot(clip,n) {
        ok(n && n.nullLayer && !n.locked && n.containingComp.id==clip.source.id,"Expected one prepared control inside this shot");
        ok(!n.position.dimensionsSeparated && !n.position.expression && !n.scale.expression && !n.rotation.expression,"Add a fresh neutral outer control");
        fx(clip,"ADBE Point Control","位置偏移",[0,0]);
        fx(clip,"ADBE Slider Control","大小（%）",100);
        fx(clip,"ADBE Angle Control","角度偏移",0);
        var prefix='var L=comp("'+two+'").layer("'+clip.name+'");var t=L.startTime+time;';
        expr(n.position,prefix+'var a=L.effect("位置偏移")(1).valueAtTime(t);value+'+(n.threeDLayer?'[a[0],a[1],0]':'a'));
        expr(n.scale,prefix+'value*(L.effect("大小（%）")(1).valueAtTime(t)/100)');
        expr(n.rotation,prefix+'value+L.effect("角度偏移")(1).valueAtTime(t)');
        clip.comment="F3 快调镜头主体。双击进入合成，选中空对象按 U 调整运动。";
    }
    // spec.format is a reference CompItem. Shot fields: comp, name, start, end, optional src, optional control.
    function build(spec) {
        var p=app.project, ref=spec.format, rows=spec.shots;
        ok(ref instanceof CompItem && rows && rows.length,"Expected reference comp and prepared shots");
        var fd=ref.frameDuration, frames=Math.round(ref.duration/fd), a,b,j,k,i;
        for(i=1;i<=p.numItems;i++){var it=p.item(i);ok(it.name!=one && it.name!=two,"Two-desk entries already exist");}
        for(i=0;i<rows.length;i++){
            a=rows[i];b=a.comp;
            ok(b instanceof CompItem && a.name && !/["\\\r\n]/.test(a.name),"Invalid shot");
            ok(b.width==ref.width && b.height==ref.height && Math.abs(b.pixelAspect-ref.pixelAspect)<.00001 && Math.abs(b.frameDuration-fd)<1e-7,
               "Stage shot in the intended output format first: "+a.name);
            ok(a.start>=0 && a.end>a.start && a.end<=frames && a.start%1==0 && a.end%1==0 && (i==0 || a.start>rows[i-1].start),"Unsorted or invalid timing");
            ok((a.src||0)>=0 && (a.end-a.start+(a.src||0))*fd<=b.duration+1e-6,"Source too short: "+a.name);
            for(j=0;j<i;j++)ok(b.id!=rows[j].comp.id || (!a.control && !rows[j].control),"Separate independently controlled shot sources");
        }
        function same(n,par) {
            var c=p.items.addComp(n,ref.width,ref.height,ref.pixelAspect,ref.duration,ref.frameRate);
            c.parentFolder=par;c.bgColor=ref.bgColor;c.displayStartTime=ref.displayStartTime;
            c.motionBlur=ref.motionBlur;c.shutterAngle=ref.shutterAngle;c.shutterPhase=ref.shutterPhase;
            return c;
        }
        var mainFolder=folder(one), editFolder=folder(two);
        var stage=[folder("1  合成",editFolder),folder("2  运动",editFolder),folder("3  震动效果",editFolder),folder("4  整合",editFolder)];
        var stock=folder("素材与空对象",stage[0]);
        var edit=same(two,stage[3]),main=same(one,mainFolder), clips=[];
        for(i=0;i<rows.length;i++) {
            a=rows[i];var layer=edit.layers.add(a.comp);
            layer.name=numbered(i+1)+"  "+a.name;
            layer.startTime=(a.start-(a.src||0))*fd;
            layer.inPoint=a.start*fd;layer.outPoint=a.end*fd;layer.shy=false;
            layer.label=[11,9,14,10,13,8][i%6];
            if(a.control)rigShot(layer,a.control);
            for(j=0;j<2;j++)(j===0?edit:main).markerProperty.setValueAtTime(a.start*fd,new MarkerValue(layer.name));
            clips.push(layer);
        }
        var mix=main.layers.add(edit);mix.name="自我创作修改台 · 双击";
        mix.startTime=0;mix.inPoint=0;mix.outPoint=ref.duration;
        var helpers=spec.guides||[];
        for(i=helpers.length-1;i>=0;i--){
            a=helpers[i];ok(a instanceof CompItem,"Guide must be a comp");
            var h=main.layers.add(a);h.guideLayer=true;h.enabled=false;if(h.hasAudio)h.audioEnabled=false;
            h.name=a.name+" · 双击";h.comment="仅编辑入口，保持关闭。";h.label=14;
        }
        var ctrl=main.layers.addNull(ref.duration);ctrl.name="总控  |  F3 整体构图";ctrl.source.parentFolder=stock;
        ctrl.startTime=0;ctrl.inPoint=0;ctrl.outPoint=ref.duration;ctrl.label=1;ctrl.shy=false;
        fx(ctrl,"ADBE Slider Control","全片等比缩放（%）",100);
        expr(mix.scale,'value*thisComp.layer("'+ctrl.name+'").effect("全片等比缩放（%）")(1)/100');
        return {main:main,edit:edit,ctrl:ctrl,clips:clips,screen:mix,stages:stage,masterFolder:mainFolder,editFolder:editFolder,stock:stock};
    }
    function open(d){
        d.edit.openInViewer();
        var v=d.main.openInViewer();v.setActive();
        for(var j=1;j<=d.main.numLayers;j++)d.main.layer(j).selected=false;
        d.ctrl.selected=true;
    }
    return {build:build,open:open,control:fx};
}())
