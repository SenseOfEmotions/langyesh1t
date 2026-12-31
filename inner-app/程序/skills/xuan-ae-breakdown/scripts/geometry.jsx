// Load with eval(file.read()) from a trusted job. ES3, no project IDs or frame-rate assumptions.
(function () {
    function check(ok, msg) { if (!ok) throw Error(msg); }
    function visual(l) { return l instanceof AVLayer || l instanceof ShapeLayer || l instanceof TextLayer; }
    function quote(s) { return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n") + '"'; }
    function header(c) {
        return [c.width, c.height, c.pixelAspect, c.frameDuration, c.duration, c.displayStartTime];
    }
    function unique(c) {
        var n = 0;
        for (var i = 1; i <= app.project.numItems; i++) {
            var x = app.project.item(i);
            if (x instanceof CompItem && x.name == c.name) n++;
        }
        check(n == 1, "Ambiguous nested comp: " + c.name);
    }
    function frames(c, cuts) {
        var n = Math.round(c.duration / c.frameDuration), a = [0, Math.floor((n-1)/2), n-1];
        for (var i = 0; i < cuts.length; i++) {
            for (var j = -1; j <= 1; j++) {
                var f = cuts[i] + j;
                if (isFinite(f) && f >= 0 && f < n) a.push(f);
            }
        }
        a.sort(function(a,b){return a-b;});
        var r = [];
        for (var k = 0; k < a.length; k++) if (k == 0 || a[k] != a[k-1]) r.push(a[k]);
        return r;
    }
    // leaf first, final composition layer last. Frame numbers start at the output's local zero.
    function capture(path, times, additional) {
        check(path && path.length && times && times.length, "Missing path or output frames");
        var last = path.length - 1, out = path[last].containingComp, f = out.frameDuration;
        var data = {format:header(out), samples:[], name:path[0].name};
        var pts = ["L0.transform.anchorPoint.valueAtTime(t0)", "[b.left,b.top,0]", "[b.left+b.width,b.top,0]",
                   "[b.left+b.width,b.top+b.height,0]", "[b.left,b.top+b.height,0]"];
        var i, j, k, layer, extra = additional || [];
        for (j=0; j<extra.length; j++) {
            var xy = extra[j];
            check(xy.length>=2 && isFinite(Number(xy[0])) && isFinite(Number(xy[1])), "Invalid local landmark");
            pts.push("["+Number(xy[0])+","+Number(xy[1])+",0]");
        }
        for (i = 0; i <= last; i++) {
            layer = path[i];
            check(visual(layer), "Expected visual layer at "+i);
            if (i > 0) {
                check(layer.source && layer.source.id == path[i-1].containingComp.id, "Broken path at "+layer.name);
                check(!layer.collapseTransformation, "Collapsed 3D/vector boundary: inspect in the actual parent comp");
            }
            if (i < last) unique(layer.containingComp);
        }
        for (i=0; i<times.length; i++) {
            check(isFinite(times[i]) && times[i]>=0 && times[i]*f < out.duration-1e-8, "Out of range frame "+times[i]);
            data.samples.push({frame:times[i], points:[]});
        }
        // A temporary shape avoids orphan solids. Move to bottom to preserve existing layer indices.
        var gauge = out.layers.addShape();
        try {
            gauge.moveToEnd();
            gauge.name = "__测量_" + (new Date()).getTime();
            gauge.guideLayer = true;
            var point = gauge.property("ADBE Effect Parade").addProperty("ADBE Point3D Control").property(1);
            var init = "", project = "";
            for (i = last; i >= 0; i--) {
                layer=path[i];
                var root = i==last ? "thisComp" : "comp("+quote(layer.containingComp.name)+")";
                init += "var L"+i+"="+root+".layer("+layer.index+");";
                init += "var t"+i+"="+(i==last ? "time" : "L"+(i+1)+".sourceTime(t"+(i+1)+")")+";";
            }
            init += "var b=L0.sourceRectAtTime(t0,false);";
            for (i = 0; i <= last; i++) project += "v=L"+i+".toComp([v[0],v[1],"+(i===0?"v.length>2?v[2]:0":"0")+"],t"+i+");";
            for (j = 0; j < pts.length; j++) {
                point.expression = init + "var v="+pts[j]+";" + project + "[v[0],v[1],v.length>2?v[2]:0];";
                for (k = 0; k < data.samples.length; k++) {
                    var v = point.valueAtTime(times[k]*f, false);
                    check(point.expressionEnabled && !point.expressionError, "Probe expression: "+point.expressionError);
                    check(isFinite(v[0]) && isFinite(v[1]), "Invalid projection at "+times[k]);
                    data.samples[k].points.push([v[0],v[1],v[2]]);
                }
            }
        } finally { gauge.remove(); }
        return data;
    }
    function dist(a,b,par) {
        var x=(a[0]-b[0])*par, y=a[1]-b[1];
        return Math.sqrt(x*x+y*y);
    }
    function stats(p,par) {
        var ax=(p[2][0]-p[1][0])*par, ay=p[2][1]-p[1][1];
        var bx=(p[4][0]-p[1][0])*par, by=p[4][1]-p[1][1];
        return {w:dist(p[1],p[2],par), h:dist(p[1],p[4],par), cross:ax*by-bx*ay};
    }
    function compare(a,b,pxTol,ratioTol) {
        check(pxTol >= 0 && ratioTol >= 0, "Supply a pixel and relative aspect tolerance");
        var r = {ok:true, formatChanged:false, worstPx:0, worstAspect:0, mirrored:false,
                 worstFrame:null, aspectFrame:null, degenerate:[], count:a.samples.length};
        for (var z=0; z<a.format.length; z++) if (Math.abs(a.format[z]-b.format[z]) > 1e-7) r.formatChanged=true;
        check(a.samples.length==b.samples.length && a.samples.length>0, "Sample frame count changed");
        for (var i=0; i<a.samples.length; i++) {
            var x=a.samples[i], y=b.samples[i];
            check(x.frame==y.frame && x.points.length==y.points.length, "Different frame or landmark list");
            for (var j=0; j<x.points.length; j++) {
                var d=dist(x.points[j],y.points[j],a.format[2]);
                check(isFinite(d), "Bad sample at "+x.frame);
                if (d>r.worstPx) {r.worstPx=d; r.worstFrame=x.frame;}
            }
            var s=stats(x.points,a.format[2]), t=stats(y.points,b.format[2]);
            if (Math.min(s.w,s.h,t.w,t.h)>.001) {
                var diff=Math.abs(t.w*s.h/(t.h*s.w)-1);
                if (diff>r.worstAspect) {r.worstAspect=diff; r.aspectFrame=x.frame;}
            } else r.degenerate.push(x.frame);
            if (s.cross*t.cross<0 && Math.min(Math.abs(s.cross),Math.abs(t.cross))>.01) r.mirrored=true;
        }
        r.ok=!r.formatChanged && !r.mirrored && r.worstPx<=pxTol && r.worstAspect<=ratioTol;
        return r;
    }
    // Insert neutral nodes in the original parent's coordinate space. No change to leaf transforms.
    function chain(layers, names, pivot, solids) {
        check(layers.length && names.length, "Nothing to parent");
        var first=layers[0], c=first.containingComp, p=first.parent, d=first.threeDLayer, nodes=[], i,j;
        check(pivot.length==(d ? 3 : 2), "Pivot dimensionality");
        for(i=0;i<pivot.length;i++) check(isFinite(pivot[i]), "Invalid pivot");
        for(i=0;i<layers.length;i++) {
            var l=layers[i];
            check(visual(l) && !l.locked && l.containingComp.id==c.id &&
                  l.threeDLayer==d && (l.parent ? l.parent.index : 0)==(p ? p.index : 0), "Parent, dimension or lock mismatch");
            for (j=0; j<i; j++) check(layers[j].index!=l.index,"Repeated subject");
        }
        check(!p || p.threeDLayer==d, "Mixed 2D and 3D parent: verify separately");
        for (i=0; i<names.length; i++) {
            check(names[i] && c.layer(names[i])==null, "Existing control: "+names[i]);
            for (j=0; j<i; j++) check(names[i]!=names[j], "Duplicate control");
        }
        var parent=p;
        for (i=0; i<names.length; i++) {
            var n=c.layers.addNull(c.duration);
            n.threeDLayer=d;
            n.name=names[i]; n.source.name=names[i];
            if (solids) n.source.parentFolder=solids;
            n.shy=false; n.label=i==0 ? 1 : 11;
            n.startTime=0; n.inPoint=0; n.outPoint=c.duration;
            if (parent) n.setParentWithJump(parent);
            n.anchorPoint.setValue(pivot); n.position.setValue(pivot);
            n.scale.setValue(d ? [100,100,100] : [100,100]);
            n.moveToEnd();
            nodes.push(n); parent=n;
        }
        for(i=0;i<layers.length;i++) layers[i].setParentWithJump(parent);
        return nodes;
    }
    // In AE a scale percentage has to account for the displayed pixel aspect of source and box.
    function uniform(sw,sh,sp,bw,bh,bp,mode) {
        check(Math.min(sw,sh,sp,bw,bh,bp)>0 && (mode=="cover" || mode=="contain"), "Bad source, box, PAR or fill mode");
        var x=bw*bp/(sw*sp), y=bh/sh;
        return 100*(mode=="cover" ? Math.max(x,y) : Math.min(x,y));
    }
    return {capture:capture, compare:compare, frames:frames, chain:chain, uniform:uniform};
}())
