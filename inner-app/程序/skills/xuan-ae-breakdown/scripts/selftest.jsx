// Copy under workspace/.code and run with connect.py --job. Synthetic content only.
function kit(name) {
    var file = new File(ctx.scripts + "/" + name + ".jsx");
    file.encoding = "UTF-8";
    if (!file.open("r")) throw Error("Cannot read " + name);
    var code = file.read();file.close();return eval(code);
}
var G=kit("geometry"), M=kit("motion"), D=kit("desks"), A=kit("audit");
var p=app.project, file=new File(ctx.dir+"/check.aep"), saved=false;
function expect(q,msg){if(!q)throw Error(msg);}
expect(!p.file && !p.numItems && !p.dirty && !p.renderQueue.numItems && !file.exists,"Fresh isolated worker only");
var home=null, owned=false;
try{
    var c=p.items.addComp("自检·原始形状",910,632,1,3,25);
    home=c;owned=true;
    var o=p.items.addComp("自检·第一镜",1080,1920,1,3,25), tail=p.items.addComp("自检·第二镜",1080,1920,1,3,25);
    var l=c.layers.addShape();l.name="形状";
    var g=l.property("ADBE Root Vectors Group");
    g.addProperty("ADBE Vector Shape - Rect").property("ADBE Vector Rect Size").setValue([216,140]);
    g.addProperty("ADBE Vector Graphic - Fill");
    var old=c.layers.addNull(3);old.name="原有父级";old.position.setValue([170,420]);old.scale.setValue([87,116]);old.rotation.setValue(14);
    l.setParentWithJump(old);l.anchorPoint.setValue([12,-8]);
    M.curve(c,l.rotation,[[0,-32],[11,0,1,1],[28,48]]);
    M.curve(c,l.position,[[0,[24,60]],[25,[138,-98]],[50,[270,45]]]);
    var refused=false;try{M.curve(c,l.rotation,[[0,1],[4,2]]);}catch(e){refused=true;}
    expect(refused && l.rotation.numKeys==3,"Would overwrite keys");
    var pre=o.layers.add(c);pre.position.setValue([422,805]);pre.scale.setValue([118,118]);pre.rotation.setValue(16);
    var time=M.retime(pre,[[0,0],[10,14],[20,24,"hold"],[21,30],[55,61],[74,74]],0,75);
    expect(time.numKeys==6 && Math.abs(time.valueAtTime(20.5/25,false)-24/25)<.00001,"jump");
    var seq=G.frames(o,[12,20,21,25,45,54]);
    function capture(){return G.capture([l,pre],seq,[[60,-30]]);}
    var a=capture(),nodes=G.chain([l],["01 位置","02 角度","03 缩放"],[77,-6]);
    var d=G.compare(a,capture(),.10,.001);
    expect(d.ok,"neutral "+d.worstPx);
    nodes[2].scale.setValue([118,100]);
    var wide=G.compare(a,capture(),.1,.001);
    expect(!wide.ok && wide.worstAspect>.03,"stretch undetected");
    nodes[2].scale.setValue([100,100]);nodes[0].position.setValue([94,-6]);
    var drift=G.compare(a,capture(),.1,.001);
    expect(!drift.ok && drift.worstPx>5,"translation undetected");
    nodes[0].position.setValue([77,-6]);nodes[1].scale.setValue([-100,100]);
    expect(G.compare(a,capture(),.1,.001).mirrored,"mirror undetected");
    nodes[1].scale.setValue([100,100]);
    expect(Math.abs(G.uniform(420,600,1,300,300,1,"cover")-71.428571)<.0001 && G.uniform(420,600,1,300,300,1,"contain")==50,"uniform");
    var v=tail.layers.addSolid([.9,0,0],"3D 色块",456,249,1,3);
    v.threeDLayer=true;v.orientation.setValue([13,-25,17]);v.position.setValue([300,600,60]);
    var ba=G.capture([v],[0,5]);G.chain([v],["3D 空对象"],[540,960,0]);
    expect(G.compare(ba,G.capture([v],[0,5]),.1,.001).ok,"3D");
    var txt=tail.layers.addText("Test");var ta=G.capture([txt],[1,2]);
    var tc=G.chain([txt],["文字空对象"],[130,280])[0];
    expect(G.compare(ta,G.capture([txt],[1,2]),.1,.001).ok,"text");
    var oc=G.chain([pre],["镜头构图"],[540,960])[0];
    var desk=D.build({format:o,shots:[{comp:o,name:"形状",start:0,end:41,control:oc},
                                    {comp:tail,name:"文字",start:39,end:75,src:3,control:tc}]});
    var root=p.rootFolder;
    c.parentFolder=desk.stages[0];o.parentFolder=desk.stages[1];tail.parentFolder=desk.stages[2];
    for(var i=root.numItems;i>=1;i--){
        var it=root.item(i);
        if(it.id!=desk.masterFolder.id && it.id!=desk.editFolder.id) it.parentFolder=desk.stock;
    }
    var ctrl=desk.clips[1].property("ADBE Effect Parade").property("位置偏移").property(1);
    var normal=tc.position.valueAtTime(.8,false);ctrl.setValue([32,-15]);
    var adjust=tc.position.valueAtTime(.8,false);
    expect(Math.abs(adjust[0]-normal[0]-32)<.01 && Math.abs(adjust[1]-normal[1]+15)<.01,"F3 binding");
    ctrl.setValue([0,0]);
    expect(Math.abs(desk.edit.layer(1).inPoint*25-39)<.001 && desk.edit.layer(2).inPoint==0,"staircase");
    D.open(desk);
    p.save(file);saved=true;
    expect(file.exists,"save failed");
    p.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    p=app.open(file);
    var result=A.inspect(p,true);
    A.write(result,new File(ctx.dir+"/audit.txt"));
    expect(!result.errors.length && !result.queue && result.shapes>=1 && result.bezier>=4 && result.expr>=7,"reopen "+result.errors.join(","));
    return "PASS frames="+d.count+" drift="+d.worstPx+"px. Stretch, mirror and offset rejected. Shapes, text, 3D, retiming, F3, staircase, reopen OK. Audit warnings="+result.warnings.length;
}finally{
    // This script owns only its nonce-bound disposable project, never the current user project.
    var q=app.project;
    if(owned && q && ((q.file && q.file.fsName==file.fsName) || (!saved && !q.file && home && home.name=="自检·原始形状"))) q.close(CloseOptions.DO_NOT_SAVE_CHANGES);
}
