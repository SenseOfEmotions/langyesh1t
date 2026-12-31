"""Normalize highlight drafts before snapshotting. Never treat a style example as gameplay."""
from pathlib import Path

import body_reference
import highlight_fx

DIRECTION = (
    '制作独立的游戏高光集锦，先读 highlightEffects.productionStandard。'
    '只用本轮 sourceVideos 中的游戏录像呈现实际操作，图片可作辅助。逐条看正片并听原声，先选能读懂起因、动作和结果的片段。'
    '区分游戏画面给出的击倒、击败和助攻，不编造战果、比分或人名。没有依据的文字不写。'
    '逐条看 videoReferences 选段，按 note 指定的重点提取节奏、动作衔接、声画落点、色彩或排版。'
    '把不同参考中适合本片的做法组合起来。可以舍弃冲突的手法并解释原因，禁止把参考的画面、配乐、人物和数字直接拼进正片。'
    '先检查本次手选效果 mix、highlightEffects.byReference 和配乐 music。手选效果按标注的来源和时间重新设计。'
    '按本次配乐找重拍，保留原声中有意义的反馈。未指定音乐时以原声和可用的自有音效组织节奏。'
    '优先靠取舍镜头和移动入点卡拍，保持关键过程的原速和可读性。选择前后动作能够自然衔接的切点。'
    '先裸切，再给值得强调的动作独立设计转场、动效与声音。不要机械重复同一效果，不受预设限制。'
    '按用户指定的画幅检查主体与界面信息是否完整，按 script 使用字幕，没提供文字时避免多余口号。'
    '需要修改就继续制作，保留改善过的版本。分段复看每个切点前后一秒、音乐和原声是否同步、最后的结果是否读得完。'
)


def _ids(value, title):
    if not isinstance(value, list) or any(not isinstance(k, str) or not k or len(k)>128 for k in value):
        raise ValueError('请重新选择'+title+'。')
    return list(dict.fromkeys(value))


def choices(form, media):
    """Resolve only explicitly selected references and effects, in the order shown."""
    saved = form.get('refs') or {}
    if not isinstance(saved, dict):
        raise ValueError('请重新选择击杀秀参考。')
    old = saved.get('击杀秀')
    keys = _ids(form.get('bodyReferences', [old] if old else []), '击杀秀参考')
    cuts = form.get('bodyReferenceCuts') or {}
    keep = form.get('referenceChoices', {})
    if not isinstance(cuts, dict) or not isinstance(keep, dict):
        raise ValueError('请重新选择参考片段和效果。')
    for k in keys:
        item = media.get(k, {})
        if (item.get('kind')!='参考' or item.get('role')!='击杀秀' or not item.get('seconds')
                or not Path(item.get('path', '')).is_file()):
            raise ValueError('所选击杀秀参考已移除或文件不可用，请重新选择。')
    ranges = body_reference.cuts(dict(bodyReferences=keys, bodyReferenceCuts=cuts), media)
    selected, details, saved_cuts = {}, {}, {}
    for k in keys:
        row = media[k]
        window = ranges.get(Path(row['path']))
        if window:
            if window['end']-window['start'] < .04:
                raise ValueError('参考片段太短，请扩大范围。')
            saved_cuts[k] = window
        ids = keep.get(k, form.get('referenceEffects', []) if k==old else [])
        ids = [] if ids=='auto' else _ids(ids, '参考片效果')
        if not ids:
            continue
        cues = {c['id']: c for c in highlight_fx.reference_effects(row)}
        if any(i not in cues for i in ids):
            raise ValueError('「'+row['name']+'」的效果已变化，请重新选择。')
        if window and any(cues[i]['end']<=window['start'] or cues[i]['begin']>=window['end'] for i in ids):
            raise ValueError('「'+row['name']+'」有手选效果在指定片段外，请调整片段或取消该效果。')
        selected[k] = ids
        details[k] = dict(name=row['name'], effects=[cues[i] for i in ids])
    mix = form.get('mix', {})
    if not isinstance(mix, dict):
        raise ValueError('请重新选择转场与效果。')
    effects = {}
    for role, ids in mix.items():
        items = _ids(ids, '转场与效果')
        if role not in highlight_fx.SHARED or any(
            media.get(k, {}).get('kind')!='参考' or media[k].get('role')!=role for k in items
        ):
            raise ValueError('部分手选效果已移除，请重新选择。')
        if items:
            effects[role] = items
    return dict(bodyReferences=keys, bodyReferenceCuts=saved_cuts, referenceChoices=selected, mix=effects), details


def prepare(form, media, mode):
    if mode=='copy':
        raise ValueError('请从剪辑台选择已连接的创作助手来制作击杀秀。')
    ids = _ids(form.get('media', []), '游戏录像')
    if not ids or not any(media.get(k,{}).get('kind')=='素材' and media[k].get('seconds') for k in ids):
        raise ValueError('先添加至少一条自己的游戏录像。参考视频只用于学习剪法。')
    for k in ids:
        item = media.get(k, {})
        if item.get('kind')!='素材' or not Path(item.get('path', '')).is_file():
            raise ValueError('部分正片素材已移除或找不到，请重新选择。')
    params, details = choices(form, media)
    music = form.get('highlightMusic') or ''
    if music:
        item = media.get(music, {}) if isinstance(music, str) else {}
        if (item.get('kind')!='参考' or item.get('role')!='音效' or not Path(item.get('path', '')).is_file()):
            raise ValueError('所选配乐已移除，请重新选择。')
    # Recover pre-upgrade drafts, but never route a new highlight to the old renderer.
    raw = dict(form, **params, media=ids, engine='ai', personal=False, refs={}, highlightMusic=music,
               creative=dict(enabled=True, prompt=(form.get('creative') or {}).get('prompt','')))
    for name in ('highlightPresets','highlightFilmPresets','highlightAuto','referenceEffects','selectedSections',
                 'bodyReference','packagingSkill','profileId','outputScope','sampleWindow','arrangement'):
        raw.pop(name, None)
    chapters = raw.get('chapters') or [{}]
    if not isinstance(chapters,list) or len(chapters)!=1 or not isinstance(chapters[0],dict):
        raise ValueError('请重新打开击杀秀专区。')
    brief = chapters[0].get('brief','')
    if not isinstance(brief, str):
        raise ValueError('本片要求应为文字。')
    raw['chapters'] = [dict(type='击杀秀', name='击杀秀', weight=1, refs={}, brief=brief)]
    # This is an upper bound, not a quota. The agent chooses a complete ending from the footage.
    if raw.get('durationSource')=='highlights':
        total = sum(float(media[k].get('seconds') or 0) for k in ids)
        target = total
        raw.update(durationSource='media', seconds=target, highlightLength='highlights')
    else:
        raw.pop('highlightLength',None)
    context = highlight_fx.snapshot(raw, media)
    context.update(byReference=details, music=music)
    return raw, context
