"""Small, user-curated visual decisions. This is project data, never model training."""
import io
import json
import math
from pathlib import Path
import re
import time
import uuid

import library as lib

TOPICS=('通用','游戏教学','击杀秀','电竞宣传','创意动效','口播讲解')
USES=('整体','开场','推演','对比','转场','高光','收尾','文字')
KINDS=('keep','avoid','off')
CUES={
    '开场':'开场|加载|国服|国标|分段|身份|阵容|片头|亮相|荣誉|人物介绍|入场|徽章',
    '推演':'野区|刷野|打野|路线|地图|沙盘|视野|改道|反蓝|蓝区|支援|转线|绕行|撤回|行程|路径|顺序',
    '对比':'变化|比例|经济|收益|数据|价格|对比|前后|数字|差距|增长|下降|[0-9]+%',
    '高光':'击杀|高光|团战|反打|时机|技能|交战|进球|冲刺|撞击|卡点',
    '转场':'转场|过渡|连贯|接力|切换|章节|连招',
    '收尾':'片尾|收束|结束|收尾|总结|回顾|落版',
    '文字':'标题|字幕|文案|动字|排版|字体|说明|口播'
}
SECTION={'开场':'片头','收尾':'片尾'}
GAME=r'王者荣耀|王者教学|峡谷地图|国服|反蓝|团战|打野|野区|中野|上单|拆塔|辅助位|对线|游戏教学|MOBA'


def initialize():
    with lib.db() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS motion_notes(
                   id TEXT PRIMARY KEY, updated INTEGER NOT NULL, note TEXT NOT NULL)""")


def _text(value,limit,required=False):
    if not isinstance(value,str) or len(value)>limit:
        raise ValueError(f'请把这一项控制在 {limit} 字以内。')
    text=' '.join(value.split())
    if required and not text:raise ValueError('请写下值得沿用或需要避开的做法。')
    return text


def _uid(value):
    if not isinstance(value,str) or not re.fullmatch('[0-9a-f]{32}',value):
        raise ValueError('经验编号无效。')
    return value


def _rows(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='motion_notes'").fetchone():
        return []
    rows=[]
    for ident,stamp,doc in db.execute("SELECT id,updated,note FROM motion_notes ORDER BY updated DESC,id"):
        try:
            obj=json.loads(doc)
            if obj['state'] in KINDS and obj['topic'] in TOPICS and obj['use'] in USES:
                rows.append(dict(obj,id=ident,revision=stamp))
        except (TypeError,KeyError,ValueError):
            continue
    return rows


def catalog():
    with lib.db() as db:rows=_rows(db)
    return dict(items=rows,topics=TOPICS,uses=USES)


def _checked(form,db,old=None):
    state=form.get('state','keep')
    topic=form.get('topic','通用');purpose=form.get('use','整体')
    if state not in KINDS or topic not in TOPICS or purpose not in USES:
        raise ValueError('请核对经验的用途、题材和状态。')
    note=_text(form.get('note',''),170,True)
    name=_text(form.get('name',''),36) or note[:22]
    adapt=_text(form.get('adapt',''),100)
    tags=list(dict.fromkeys(x for x in re.split(r'[，,、\s；;]+',_text(form.get('tags',''),110)) if x))
    if len(tags)>12 or any(len(k)>22 for k in tags):raise ValueError('最多 12 个关键词，每个不超过 22 字。')
    row=dict(name=name,state=state,topic=topic,use=purpose,note=note,adapt=adapt,tags='、'.join(tags))
    if old:
        for k in ('source','sourceName','stills','sourceAt'):
            if k in old:row[k]=old[k]
    elif form.get('source'):
        key=_uid(form['source'])
        r=db.execute("SELECT req,result FROM jobs WHERE id=? AND status='已完成' AND result IS NOT NULL "
                     "AND coalesce(json_extract(req,'$.shelved'),0)=0",(key,)).fetchone()
        if not r:raise ValueError('原作品已移除，请改用手写经验。')
        data=json.loads(r[1]);film=data.get('director') or {}
        when=form.get('at')
        if when is not None:
            if type(when) not in (int,float) or not math.isfinite(when) or not 0<=when<float(data.get('seconds',0)):
                raise ValueError('请在已完成的作品范围内选时间。')
            row['sourceAt']=round(when,3)
        row.update(source=key,sourceName=(film.get('topic') or json.loads(r[0]).get('name','已完成作品'))[:72])
    return row


def handle(form):
    if not isinstance(form,dict):raise ValueError('请重新打开动效经验。')
    action=form.get('action')
    if action=='list':return catalog()
    if action not in ('save','state','remove'):raise ValueError('不支持的经验操作。')
    ident=_uid(form['id']) if form.get('id') else None
    initialize()
    with lib.db() as db:
        db.execute('BEGIN IMMEDIATE')
        old=None
        if ident:
            old=next((r for r in _rows(db) if r['id']==ident),None)
            if old is None or form.get('revision')!=old['revision']:
                raise ValueError('这条经验刚有变动，重新打开后再改。')
        elif action!='save':raise ValueError('请选择一条经验。')
        if action=='remove':
            db.execute('DELETE FROM motion_notes WHERE id=?',(ident,))
        else:
            if action=='state':
                form={**old,'state':form.get('state')}
            row=_checked(form,db,old)
            still_data=None
            if not old and row.get('source') and form.get('includeFrame') is True:
                if row.get('sourceAt') is None:raise ValueError('请选择作品里的一个画面。')
                still_data=_sample(row['source'],row['sourceAt'])
                row['stills']=True
            stamp=max(time.time_ns()//1000,((old or {}).get('revision') or 0)+1)
            doc=json.dumps(row,ensure_ascii=False)
            if old:
                db.execute('UPDATE motion_notes SET note=?,updated=? WHERE id=?',(doc,stamp,ident))
            else:
                same=db.execute('SELECT id FROM motion_notes WHERE note=?',(doc,)).fetchone()
                if same:ident=same[0]
                else:
                    ident=uuid.uuid4().hex
                    if still_data:
                        dest=lib.DATA/'动效经验'
                        dest.mkdir(exist_ok=True)
                        (dest/(ident+'.jpg')).write_bytes(still_data)
                    db.execute('INSERT INTO motion_notes VALUES(?,?,?)',(ident,stamp,doc))
    if action=='remove' and old.get('stills'):
        # This directory contains only the copies made for notes. The exported work is never removed.
        path=lib.DATA/'动效经验'/(ident+'.jpg')
        if not path.is_symlink() and path.resolve().parent==(lib.DATA.resolve()/'动效经验'):
            try:path.unlink(missing_ok=True)
            except OSError:pass
    return dict(catalog(),selected=ident)


def _sample(key,at):
    import av
    from video_cover import read_frame
    movie=lib.DATA/'exports'/(_uid(key)+'.mp4')
    if not movie.is_file() or movie.is_symlink():raise ValueError('作品原片不可用，请取消附图。')
    with av.open(str(movie)) as video:
        im,_=read_frame(video,video.streams.video[0],at)
    im.thumbnail((960,540))
    data=io.BytesIO()
    im.convert('RGB').save(data,'JPEG',quality=90)
    return data.getvalue()


def import_local(row,ident,source_name='',stills=None,at=None):
    """One-time local onboarding. Never replace user edits or reinsert a deleted preference."""
    initialize()
    ident=_uid(ident)
    with lib.db() as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS motion_imports(id TEXT PRIMARY KEY)')
        if db.execute('SELECT 1 FROM motion_imports WHERE id=?',(ident,)).fetchone():return False
        item=_checked(row,db)
        if source_name:item['sourceName']=_text(source_name,72)
        if stills:
            root=lib.DATA/'动效经验'
            root.mkdir(exist_ok=True)
            filename=root/(ident+'.jpg')
            if not filename.exists():filename.write_bytes(stills)
            item['stills']=True
        if at is not None:item['sourceAt']=round(float(at),3)
        db.execute('INSERT OR IGNORE INTO motion_notes VALUES(?,?,?)',
                   (ident,time.time_ns()//1000,json.dumps(item,ensure_ascii=False)))
        db.execute('INSERT INTO motion_imports VALUES(?)',(ident,))
    return True


def still(ident):
    ident=_uid(ident)
    row=next((r for r in catalog()['items'] if r['id']==ident),None)
    if not row or not row.get('stills'):raise ValueError('没有示意图。')
    path=lib.DATA/'动效经验'/(ident+'.jpg')
    if path.is_symlink() or not path.is_file() or path.stat().st_size>2_500_000:
        raise ValueError('找不到该示意图。')
    return path


def enabled(req):
    return (req.get('personal',True) and req.get('referencePolicy','smart') in ('smart','explore')
            and req.get('useMotionNotes',True))


def illustration(rows,folder,*,include_examples=True):
    """One small visual example at most. It never becomes footage or an animation source."""
    for row in rows:
        if row['state']!='keep' or not row.get('stills') or row.get('recentImage'):continue
        if row.get('useLocalGameExample') and not include_examples:continue
        try:
            source=still(row['id'])
            dest=folder/('做法示意-'+row['id']+'.jpg')
            if dest.is_symlink():continue
            from PIL import Image
            with Image.open(source,formats=('JPEG',)) as im:
                im.thumbnail((1300,620))
                im.convert('RGB').save(dest,'JPEG',quality=90)
            return dict(path=str(dest),name=row['name'],id=row['id'])
        except (OSError,ValueError):
            continue
    return None


def recent_examples(workspace):
    """Rotate images separately. A useful method never becomes a negative example."""
    with lib.db() as db:
        rows=db.execute("""SELECT json_extract(result,'$.director.visualGuideId') FROM jobs
            WHERE status='已完成' AND result IS NOT NULL AND json_valid(result)
            AND coalesce(json_extract(req,'$.workspace'),'studio')=?
            AND coalesce(json_extract(req,'$.shelved'),0)=0
            ORDER BY created DESC LIMIT 2""",(workspace,)).fetchall()
    return {r[0] for r in rows if r[0]}


def select(task,screen=''):
    """Send only the lesson, never a previous script, coordinates, names of source files or timings."""
    req=task['request']
    if not enabled(req):return []
    from film_supply import _terms,_normal
    terms=_normal(_terms(task))
    context=terms+'\n'+_normal(screen)
    high=task.get('workspace')=='highlights' or req.get('workspace')=='highlights'
    topic='击杀秀' if high else req.get('filmType','自动识别')
    if topic=='自动识别':
        if re.search('击杀秀|高光集锦',context):topic='击杀秀'
        elif re.search('电竞宣传|官宣|俱乐部',context):topic='电竞宣传'
        elif re.search(GAME,context,re.I):topic='游戏教学'
        elif re.search('口播|讲解|解说|教程',context):topic='口播讲解'
    scope=req.get('selectedSections') or []
    # A hand-selected example, preset or explicit arrangement takes precedence.
    if req.get('presetPolicy')=='strict' and (req.get('refs') or req.get('bodyReferences') or
            req.get('packagingSkill') or (req.get('creative') or {}).get('examples')):return []
    ranked=[]
    prior=recent_examples('highlights' if high else 'studio')
    for row in catalog()['items']:
        if row['state']=='off' or row['topic'] not in ('通用',topic):continue
        use=row['use']
        if scope and use in SECTION and SECTION[use] not in scope:continue
        if scope and use in ('推演','对比','高光') and '正文动效' not in scope:continue
        tags=[_normal(t) for t in row['tags'].split('、') if t]
        matches=[t for t in tags if t in context]
        if tags and not matches:continue
        event=use in CUES and bool(re.search(CUES[use],context,re.I))
        if not tags and use not in ('整体','开场','收尾') and not event and not (high and use=='高光'):continue
        score=1+3*(topic==row['topic'])+3*event+min(6,2*len(matches))+4*any(t in terms for t in matches)
        ranked.append((score,row))
    selected=[];counts={'avoid':0,'keep':0};purposes=set();phrases=set()
    for score,row in sorted(ranked,key=lambda kv:(kv[0],kv[1]['revision']),reverse=True):
        kind=row['state'];identity=(kind,row['use'])
        if counts[kind]>=(3 if kind=='keep' else 1) or identity in purposes:continue
        phrase=_normal(row['note'])
        if phrase in phrases:continue
        phrases.add(phrase);purposes.add(identity);counts[kind]+=1
        item={k:row[k] for k in ('id','name','state','use','note','adapt','stills') if k in row}
        if row.get('stills') and row['topic']=='游戏教学' and not row.get('source'):
            item['useLocalGameExample']=True
        if row['id'] in prior:item['recentImage']=True
        selected.append(item)
    return sorted(selected,key=lambda row:row['state']!='keep')
