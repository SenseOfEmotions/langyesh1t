(function(){
    var recognized=[],trajectories=[];
    function center(title,box,c,source){
        var zoom=Math.min(c.width*c.pixelAspect/(source.width*source.pixelAspect),c.height/source.height);
        var w=source.width*source.pixelAspect*zoom/c.pixelAspect,h=source.height*zoom;
        var prop=title.text.sourceText,doc=prop.value;
        doc.fontSize=Math.max(1,Math.min(1296,Math.round(box.h*h*.83)));
        doc.fillColor=box.fg;doc.applyFill=true;doc.applyStroke=false;
        prop.setValue(doc);
        var rect=title.sourceRectAtTime(title.inPoint,false);
        var scale=100*Math.min(1.2,box.w*w/Math.max(1,rect.width),box.h*h/Math.max(1,rect.height));
        title.anchorPoint.expression="var b=sourceRectAtTime(time,false);[b.left+b.width/2,b.top+b.height/2]";
        title.scale.setValue([scale,scale]);
        var pos=[(c.width-w)*.5+box.x*w,(c.height-h)*.5+box.y*h];
        title.position.setValue(pos);
        return {position:pos,size:[box.w*w+box.h*h*.28,box.h*h*1.24]};
    }
    function caption(c,title,box,source,shot,tag){
        var rect=center(title,box,c,source);
        var matte=c.layers.addShape();
        matte.name="遮字底板 · "+(box.flat?"估计底色":"复杂背景请校对");
        var root=matte.property("ADBE Root Vectors Group");
        root.addProperty("ADBE Vector Shape - Rect").property("ADBE Vector Rect Size").setValue(rect.size);
        root.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color").setValue(box.bg);
        matte.position.setValue(rect.position);
        matte.inPoint=title.inPoint;matte.outPoint=title.outPoint;
        matte.moveAfter(title);
        title.name="识别 · "+tag+" · "+box.text.slice(0,35);
        title.comment="请先在改字与署名中校对，再用修改台的 F3 开启。底板是估计颜色，复杂背景请单独处理。";
        recognized.push([shot,c,title.name]);
    }
    function track(c,layer,axes,shot,M,center){
        layer.position.dimensionsSeparated=true;
        var defs=[];
        for(var j=0;j<2;j++){
            var keys=axes[j],values=[],tag="原片参考 "+(j?"Y":"X");
            var slider=layer.property("ADBE Effect Parade").addProperty("ADBE Slider Control");
            slider.name=tag;
            M.curve(c,slider.property(1),keys);
            for(var k=0;k<keys.length;k++)values.push([keys[k][0],keys[k][1]+center[j],keys[k][2],keys[k][3]]);
            var q=layer.position.getSeparationFollower(j);
            M.curve(c,q,values);
            defs.push([q,tag,center[j]]);
        }
        layer.comment="P / U 调路径。原片参考记录画面跟踪结果，保留这些参考值，调节位置关键帧或 F3 轨迹强度。";
        trajectories.push([shot,defs]);
    }
    function bind(d,D,expression){
        var enabled={},i,j;
        for(i=0;i<recognized.length;i++){
            var pair=recognized[i],clip=d.clips[pair[0]];
            if(!enabled[pair[0]]){
                D.control(clip,"ADBE Checkbox Control","启用识别文字",0);
                enabled[pair[0]]=true;
            }
            var link='value*comp("02  自我创作修改台").layer("'+clip.name+'").effect("启用识别文字")(1)';
            var title=pair[1].layer(pair[2]),matte=title&&title.index<pair[1].numLayers?pair[1].layer(title.index+1):null;
            if(!(title instanceof TextLayer)||!matte||matte.name.indexOf("遮字底板 · ")!==0)throw Error("识别文字与底板配对错误");
            expression(title.opacity,link);expression(matte.opacity,link);
        }
        for(i=0;i<trajectories.length;i++){
            var info=trajectories[i],clip=d.clips[info[0]];
            D.control(clip,"ADBE Slider Control","轨迹强度（%）",100);
            for(j=0;j<info[1].length;j++){
                var a=info[1][j];
                expression(a[0],'var r=comp("02  自我创作修改台").layer("'+clip.name+'").effect("轨迹强度（%）")(1)/100;var o='+a[2]+';o+(value-o)*r-effect("'+a[1]+'")(1)');
            }
        }
        return [recognized.length,trajectories.length];
    }
    return {center:center,caption:caption,track:track,bind:bind};
}())
