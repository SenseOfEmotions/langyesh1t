"""Fit an editable scalar AE curve to one continuous event. No AE connection or source edits."""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path


def interpolate(x, y, m, a, b, t):
    h = x[b]-x[a]
    u = (t-x[a])/h
    return (y[a]+(y[b]-y[a])*(3-2*u)*u*u
            + h*u*(1-u)*((1-u)*m[a]-u*m[b]))


def slopes(x, y):
    h=[b-a for a,b in zip(x,x[1:])]
    d=[(b-a)/step for a,b,step in zip(y,y[1:],h)]
    if len(d)==1:
        return [d[0],d[0]]
    def edge(h0,h1,v0,v1):
        val=((2*h0+h1)*v0-h0*v1)/(h0+h1)
        if val*v0<=0:
            return 0.
        if v0*v1<0 and abs(val)>3*abs(v0):
            return 3*v0
        return val
    m=[edge(h[0],h[1],d[0],d[1])]
    for i in range(1,len(d)):
        if d[i-1]*d[i]<=0:
            m.append(0.)
        else:
            u=2*h[i]+h[i-1]
            v=h[i]+2*h[i-1]
            m.append((u+v)/(u/d[i-1]+v/d[i]))
    return m+[edge(h[-1],h[-2],d[-1],d[-2])]


def fit(samples, tolerance, pins=(), limit=24):
    if not math.isfinite(tolerance) or tolerance<=0 or limit<2:
        raise ValueError("Positive tolerance and a key budget of at least two required")
    if not isinstance(samples,list) or len(samples)<2 or any(not isinstance(v,(list,tuple)) or len(v)!=2 for v in samples):
        raise ValueError("Use [[frame,value], ...] with at least two samples")
    x=[float(a) for a,_ in samples]
    y=[float(b) for _,b in samples]
    if not all(map(math.isfinite,x+y)) or any(b<=a for a,b in zip(x,x[1:])):
        raise ValueError("Frames must be strictly increasing. Values must be finite.")
    m=slopes(x,y)
    chosen={0,len(x)-1}
    for f in pins:
        if f not in x:
            raise ValueError(f"Pinned frame {f} is absent")
        chosen.add(x.index(f))
    while True:
        ix=sorted(chosen)
        err,at=0.,0
        for a,b in zip(ix,ix[1:]):
            for i in range(a+1,b):
                delta=abs(interpolate(x,y,m,a,b,x[i])-y[i])
                if delta>err:
                    err,at=delta,i
        if len(ix)>limit or (err>tolerance and len(ix)>=limit):
            raise ValueError("Key budget exceeded. Separate cuts or identify an angle, radius or shake channel.")
        if err<=tolerance:
            break
        chosen.add(at)
    streak=1
    for a,b in zip(ix,ix[1:]):
        streak=streak+1 if x[b]-x[a]<=1.00001 else 1
        if streak>=5:
            raise ValueError("Dense run detected. Rework this event into editable motion controls.")
    if len(x)>=8 and len(ix)*2>len(x):
        raise ValueError("Too many sampled values became keys. Rework the motion or split distinct events.")
    return {"keys":[[x[i],y[i],m[i],m[i]] for i in ix],"samples":len(x),"maxError":err,"worstFrame":x[at] if err else None}


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("samples",type=Path,help="JSON array of [local_frame, scalar_value]")
    ap.add_argument("--tolerance",type=float,required=True)
    ap.add_argument("--pin",type=float,action="append",default=[])
    ap.add_argument("--limit",type=int,default=24)
    args=ap.parse_args()
    try:
        data=fit(json.loads(args.samples.read_text(encoding="utf-8-sig")),args.tolerance,args.pin,args.limit)
    except (ValueError,OSError,TypeError) as exc:
        ap.error(str(exc))
    print(json.dumps(data,allow_nan=False,separators=(",",":")))
