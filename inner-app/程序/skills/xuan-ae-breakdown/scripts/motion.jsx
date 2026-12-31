// Sparse keys for new properties only. Units for tangents: scalar property units per frame.
(function () {
    function need(ok, msg) { if (!ok) throw Error(msg); }
    function speed(x, j, d, fd) {
        var v = x instanceof Array ? x[j] : x;
        if (x instanceof Array) need(x.length==d, "Wrong ease dimension");
        if (typeof v=="undefined") v=0;
        need(isFinite(v), "Invalid speed");
        return new KeyframeEase(v/fd,100/3);
    }
    function validate(knots) {
        need(knots.length>=2, "Use at least two poses");
        for (var i=0; i<knots.length; i++) {
            var k=knots[i];
            need(isFinite(k[0]) && (i==0 || k[0]>knots[i-1][0]),"Keys must be sorted and unique");
            need(k.length>=2 && (!k[4] || k[4]=="hold" || k[4]=="linear"),"Unknown outgoing segment");
        }
    }
    function write(c,q,k) {
        validate(k);
        need(q && q.canVaryOverTime && !q.numKeys && !(q.canSetExpression && q.expression), "Write only to a new unlinked property");
        var fd=c.frameDuration, ts=[], vs=[], i,j;
        for(i=0;i<k.length;i++) { ts.push(k[i][0]*fd);vs.push(k[i][1]); }
        try {
            q.setValuesAtTimes(ts,vs);
            need(q.numKeys==k.length,"AE coalesced knots");
            var bz=KeyframeInterpolationType.BEZIER, hold=KeyframeInterpolationType.HOLD, line=KeyframeInterpolationType.LINEAR;
            var d=q.keyInTemporalEase(1).length;
            for(i=1;i<=k.length;i++) {
                var row=k[i-1], prev=i>1 ? k[i-2][4] : null, a=[], b=[];
                for (j=0;j<d;j++) {
                    a.push(speed(row[2],j,d,fd));
                    b.push(speed(typeof row[3]=="undefined" ? row[2] : row[3],j,d,fd));
                }
                q.setInterpolationTypeAtKey(i,bz,bz);
                q.setTemporalAutoBezierAtKey(i,false);
                q.setTemporalContinuousAtKey(i,false);
                q.setTemporalEaseAtKey(i,a,b);
                q.setInterpolationTypeAtKey(i, prev=="linear"?line:bz, row[4]=="hold"?hold:row[4]=="linear"?line:bz);
            }
        } catch(e) {
            for(i=q.numKeys;i>0;i--) q.removeKey(i);
            throw e;
        }
        return q;
    }
    // The caller supplies one NEW clean AV layer. Existing original source layers stay in the comparison copy.
    function retime(l, pairs, start, end) {
        var c=l.containingComp, fd=c.frameDuration, s=l.source, i;
        need(l.canSetTimeRemapEnabled && !l.timeRemapEnabled && !l.locked && l.stretch==100 && l.startTime==0,
             "Use a new, unlocked, unit-speed layer starting at zero");
        need(start>=0 && end>start && end*fd<=c.duration+1e-6 && pairs.length>=2 && pairs[0][0]==start &&
             pairs[pairs.length-1][0]==end-1,"Supply first and final displayed frames; end is exclusive");
        var keys=[];
        for(i=0;i<pairs.length;i++){
            var k=pairs[i];
            need(k[1]>=0 && k[1]*s.frameDuration<s.duration-1e-7, "Source frame outside clip");
            need(k.length<=3 && (!k[2] || k[2]=="hold" || k[2]=="linear"), "Use hold at a jump and linear for exact constant speed");
            keys.push([k[0],k[1]*s.frameDuration,0,0,k[2] || "linear"]);
        }
        validate(keys);
        l.timeRemapEnabled=true;
        var q=l.property("ADBE Time Remapping");
        while(q.numKeys>1)q.removeKey(q.numKeys);
        if(q.numKeys==1 && Math.abs(q.keyTime(1)-start*fd)>1e-8) {
            q.setValueAtTime(start*fd,keys[0][1]);q.removeKey(1);
        }
        for(i=0;i<keys.length;i++)q.setValueAtTime(keys[i][0]*fd,keys[i][1]);
        need(q.numKeys==keys.length,"Unexpected default time-remapping key");
        var line=KeyframeInterpolationType.LINEAR, hold=KeyframeInterpolationType.HOLD;
        for(i=1;i<=keys.length;i++)q.setInterpolationTypeAtKey(i,line,keys[i-1][4]=="hold"?hold:line);
        l.inPoint=start*fd;l.outPoint=end*fd;
        return q;
    }
    return {curve:write, retime:retime};
}())
