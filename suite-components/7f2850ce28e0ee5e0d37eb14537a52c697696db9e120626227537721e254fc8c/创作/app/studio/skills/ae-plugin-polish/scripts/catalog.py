"""Local recipes. No plug-ins are invoked by listing, resolving or validating an event."""
from __future__ import annotations
import math,json,re
from pathlib import Path
LIB=json.loads(Path(__file__).with_name('catalog.json').read_text(encoding='utf-8-sig'))
EDITION=LIB['edition']
ROWS=LIB['recipes']+LIB.get('compatibility',[])
INDEX={v['key']:v for v in ROWS}
IDS={v['id'].lower():v['key'] for v in ROWS}
LIGHT={k for k,v in INDEX.items() if v['kind']=='light'}
DETAIL=set(INDEX)-LIGHT

def check(condition,msg):
    if not condition:raise ValueError(msg)
def rgb(value):
    return [round(int(value[k:k+2],16)/255.,6)for k in (0,2,4)]
def convert(spec,a,w,h,fps):
    u=min(w,h)/1080.
    fg=a['tint']+[1.];bg=a['ink']+[1.]
    mid=[v*.47+b*.53 for v,b in zip(fg,bg)]
    src=[a['from'][0]*w,a['from'][1]*h];tip=[a['to'][0]*w,a['to'][1]*h]
    cen=[(x+y)*.5 for x,y in zip(src,tip)]
    if isinstance(spec,list):return [convert(v,a,w,h,fps) for v in spec]
    if not isinstance(spec,str):return spec
    lookup={'@tint':fg,'@ink':bg,'@mid':mid,'@a':src,'@b':tip,'@c':cen,'@angle':a['angle'],'@focus':[w*.5,h*.5]}
    if spec in lookup:return lookup[spec]
    if spec.startswith('#'):return rgb(spec[1:])+[1.]
    if re.fullmatch(r'-?(?:[0-9.]+)[uwhf]',spec):
        n=float(spec[:-1]);return n*{'u':u,'w':w,'h':h,'f':1/fps}[spec[-1]]
    raise ValueError('Unexpected recipe parameter '+spec)

def path(a):
    lo,pk,hi=a['frames'];end=hi-1
    src=a['from'];tip=a['to']
    curve=a.get('orbit')
    if not curve:return [[lo]+src,[end]+tip]
    check(isinstance(curve,list) and len(curve)==6 and all(type(i) in (int,float) and math.isfinite(i) for i in curve),'orbit needs 6 numbers')
    x,y,rx,ry,deg,turn=curve
    check(0<=x<=1 and 0<=y<=1 and 0<rx<=1 and 0<ry<=1 and abs(turn)<=720,'invalid orbit')
    n=min(72,end-lo)
    out=[]
    for j in range(n+1):
        phase=j/n;angle=math.radians(deg+turn*phase)
        out.append([lo+phase*(end-lo),x+rx*math.cos(angle),y+ry*math.sin(angle)])
    return out

def set_defaults(a):
    fx=a.get('effects')
    check(isinstance(fx,list) and fx and all(isinstance(k,str)for k in fx),'Include one or more effect keys')
    keys=[IDS.get(k.lower(),k) for k in fx]
    for k in keys:check(k in INDEX,'Unknown or wrong edition: '+k)
    a['effects']=keys
    default=INDEX[keys[0]]['defaults']
    for field in ('from','radius','shape','feather','tilt','angle','strength','protect'):
        if field in default:a.setdefault(field,default[field])
    if 'to' not in a:a['to']=default.get('to',a['from']) if a.get('from')==default.get('from')else a['from']
    for k in ('tint','ink'):a.setdefault(k,rgb(default[k]))
    if 'orbit' not in a and 'orbit' in default:a['orbit']=default['orbit']
    a.setdefault('name',INDEX[keys[0]]['name'])
    path(a)
def build(e,w,h,fps):
    layers=[];codes=[]
    for k in e['effects']:
        definition=INDEX[k];codes.append(definition['id'])
        for layer in definition['layers']:
            v=layer.copy()
            chain=[]
            for plugin,params in layer['chain']:
                check(EDITION!='native' or plugin.startswith('ADBE '),'Not a native effect: '+plugin)
                chain.append([plugin,[[p[0]]+[convert(t,e,w,h,fps) for t in p[1:]] for p in params]])
            v['chain']=chain;layers.append(v)
    row=INDEX[e['effects'][0]]
    return dict(e,kind=row['kind'],layers=layers,code=' + '.join(codes),level=row['level'],path=path(e),note=row['purpose'])
