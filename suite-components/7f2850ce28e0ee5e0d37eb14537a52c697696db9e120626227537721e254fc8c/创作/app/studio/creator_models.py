"""Read-only model discovery and immutable per-task selections for the creator."""
import re
import threading
import time

DEFAULT={'provider':'codex','model':'gpt-6.3-astra','effort':'persistent'}
LEVELS=('none','minimal','low','medium','high','xhigh','max','ultra','persistent')
_MODEL=re.compile(r'[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,160}')
_lock=threading.Lock()
_catalog=None

def normalize(rows):
    result={}
    for row in rows:
        if not isinstance(row,dict) or row.get('hidden'):continue
        key=row.get('id') or row.get('model')
        if not isinstance(key,str) or not _MODEL.fullmatch(key):continue
        levels=[]
        for level in row.get('supportedReasoningEfforts') or []:
            if isinstance(level,dict):level=level.get('reasoningEffort') or level.get('effort')
            if level in LEVELS and level not in levels:levels.append(level)
        default=row.get('defaultReasoningEffort')
        tiers=row.get('serviceTiers')
        fast=(any(isinstance(t,dict) and t.get('id')=='priority' for t in tiers)
              if isinstance(tiers,list) and tiers else 'fast' in (row.get('additionalSpeedTiers') or []))
        result[key]=dict(id=key,fast=fast,default=row.get('isDefault') is True,name=str(row.get('displayName') or key)[:120],efforts=levels,
                         defaultEffort=default if default in levels else '')
    return list(result.values())

def catalogue(force=False):
    global _catalog
    with _lock:
        if not force and _catalog and _catalog[0]>time.monotonic():return _catalog[1]
        from dedicated_chat import AppSession
        end=time.monotonic()+12
        session=AppSession(cancelled=lambda:time.monotonic()>end)
        try:
            session.initialize()
            rows=[];cursor=None
            for _ in range(10):
                args=dict(limit=100,includeHidden=False)
                if cursor:args['cursor']=cursor
                page=session.call('model/list',args)
                rows.extend(page.get('data') or [])
                cursor=page.get('nextCursor')
                if not cursor:break
            models=normalize(rows)
            if not models:raise ValueError('本机 Codex 未返回可用模型。请检查登录状态后刷新。')
            _catalog=(time.monotonic()+60,models)
            return models
        finally:session.close()

def checked(value,provider='codex',verify=False):
    if not isinstance(value,dict) or value.get('provider')!=provider or provider not in ('codex','claude','antigravity'):
        raise ValueError('模型与本次创作助手不匹配，请重新选择。')
    model=value.get('model','')
    effort=value.get('effort','')
    if not isinstance(model,str) or (not model and provider=='codex') or (model and not _MODEL.fullmatch(model)):
        raise ValueError('请重新选择可用模型。')
    if not isinstance(effort,str) or (effort and (effort not in LEVELS or not model)):
        raise ValueError('请重新选择思考强度。')
    if provider!='codex' and effort not in ('','low','medium','high','xhigh','max'):
        raise ValueError('该助手不支持这个思考强度。')
    if verify and provider=='codex':
        row=next((m for m in catalogue() if m['id']==model),None)
        if not row:raise ValueError('当前账号没有这个模型，请刷新模型列表后再选。')
        if effort and effort not in row['efforts']:raise ValueError('当前模型不支持这个思考强度，请重新选择。')
    return dict(provider=provider,model=model,effort=effort)
