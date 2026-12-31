"""Keep finished Agent videos with reusable notes in the creator preference library."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

import library

_locks = [Lock() for _ in range(32)]


def save(item):
    item['pickToApply'] = True
    with library.db() as db:
        db.execute('UPDATE media SET info=? WHERE id=?', (json.dumps(item, ensure_ascii=False), item['id']))
        db.execute('INSERT OR IGNORE INTO likes VALUES(?)', (item['id'],))
    return {'item': library.public(item), 'likes': library.liked()}


def agent_summary(item):
    """Use one reference review for the reusable treatment, with local measurements as fallback."""
    import av
    import body_reference

    movie = Path(item['path'])
    with TemporaryDirectory(prefix='langye-preference-') as temp:
        work = Path(temp)
        try:
            images = body_reference.sheets(movie, work)
            observations = body_reference.review(work, images, item['name'], dict(
                start=0, end=item['seconds'],
                note='优先提炼最有代表性的包装做法，例如主次构图、动效触发和进退场。写成下一支片能直接采用的办法，避免复述原片剧情。'))
            notes = [f"{row['at']:.2f} 秒 · {row['motion'].strip()[:120].rstrip('。.!！')}。可借用 {row['use'].strip()[:120]}"
                     for row in observations[:4] if row['at'] < item['seconds']]
        except (OSError, ValueError, RuntimeError, av.FFmpegError):
            notes = []
    stats = library.public_traits(item.get('stats')) or {}
    if not notes:
        measures = [('light', '明暗'), ('contrast', '对比'), ('saturation', '饱和度'), ('motion', '画面变化')]
        values = [f'{label} {round(stats[key] * 100)}' for key, label in measures if key in stats]
        if values:
            notes.append('本机画面测量 · ' + '、'.join(values) + '（0–100）')
    if stats.get('rgb'):
        color = '#' + ''.join(f'{n:02X}' for n in stats['rgb'])
        notes.append('代表片段的平均画面色 · ' + color)
    notes.append(f"参考片段取自成片 0.00–{item['seconds']:.2f} 秒，可播放核对色调和进退场。")
    return notes


def add_agent(movie, name, digest, role):
    if role not in ('片头', '正文动效', '片尾', '整体风格'):
        raise ValueError('请选择视频效果的存放分类。')
    with _locks[int(digest[:2], 16) % len(_locks)]:
        with library.db() as db:
            row = db.execute('''SELECT info FROM media WHERE json_extract(info,'$.fromReference.agentDigest')=?
                                AND json_extract(info,'$.role')=? AND coalesce(json_extract(info,'$.shelved'),0)=0''',
                             (digest, role)).fetchone()
        item = json.loads(row['info']) if row else None
        if item is None or not Path(item['path']).is_file():
            end = library.duration(movie)
            title = Path(name).stem[:78]
            source = dict(agentDigest=digest, name=title, start=0, end=end)
            imported = library.add_upload(movie, name, '参考', role, 0, end, title + ' · Agent 偏好', from_reference=source)
            item = library.load_media()[imported['id']]
        if not item.get('preferenceSummary'):
            item['preferenceSummary'] = agent_summary(item)
        return save(item)
