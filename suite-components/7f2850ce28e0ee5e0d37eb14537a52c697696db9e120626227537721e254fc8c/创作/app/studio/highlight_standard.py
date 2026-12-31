"""The highlights workspace and its director share this editing standard and cut list."""
from pathlib import Path

DOCUMENT = Path(__file__).with_name('dist') / 'index.html'


def text():
    page = DOCUMENT.read_text(encoding='utf-8')
    _, marker, rest = page.partition('<script type="text/plain" id="highlight-standard-text">')
    content, end, _ = rest.partition('</script>')
    if not marker or not end or not content.strip():
        raise ValueError('击杀秀制作标准缺失，请检查创作台页面。')
    return content.strip()


def validate_takes(takes, options, total_frames, fps):
    if not isinstance(takes, list) or not takes:
        raise ValueError('请为击杀秀选择至少一段素材。')
    sources = {item['key']: item for item in options}
    planned = 0
    for index, take in enumerate(takes, 1):
        source = sources.get(take['sourceKey'])
        start, count, hold, result = (take[k] for k in ('inFrame', 'playFrames', 'holdFrames', 'resultFrame'))
        if source is None or any(type(n) is not int for n in (start, count, hold, result)):
            raise ValueError(f'第 {index} 段需要有效的素材编号和整数帧数。')
        if start < 0 or count < 1 or hold < 0:
            raise ValueError(f'第 {index} 段的入点、播放长度或定格长度无效。')
        if source['image']:
            if start or hold or result != -1:
                raise ValueError(f'第 {index} 段是图片，入点和定格长度填 0，结果帧填 -1。')
        elif start + count > max(1, round(source['length'] * fps)):
            raise ValueError(f'第 {index} 段的出点超出原录像。')
        if result != -1 and not start <= result < start + count:
            raise ValueError(f'第 {index} 段的结果帧必须出现在实际播放区间内。')
        if not take['evidence'].strip():
            raise ValueError(f'请说明第 {index} 段所依据的实际画面。')
        planned += count + hold
    if planned != total_frames:
        raise ValueError(f'选段和定格共 {planned} 帧，本章需要 {total_frames} 帧。请调整选段并保留交手结果。')
