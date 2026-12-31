"""Keep scores, dimensions and Latin names together when fitting a cover title."""
import re


def director_cover(req,result,seconds):
    """Keep the title and moment tied to this film, never to an arbitrary ASR fragment."""
    director=result.get('director') or {}
    if not director:return '',None
    poster=director.get('poster') or {}
    at=poster.get('at')
    if type(at) not in (float,int) or not 0<=at<seconds:at=None
    for raw in [(req.get('textCopy') or {}).get('主标题'), req.get('name'),poster.get('title'),director.get('topic')]:
        if not isinstance(raw,str):continue
        title=' '.join(raw.split()).strip(' ，。')
        if not title or re.match(r'^(未命名|新建作品|自动搭配|一键组片|素材原色|击杀秀\s*·\s*\d)',title):continue
        if title.endswith(' · 高光') and not req.get('nameWasTyped'):continue
        if len(title)>26:
            title=next((part for part in re.split('[，。！？,!?]',title) if 4<=len(part)<=22),'')
        if title:return title,at
    return '',at


def wrap_title(text, font, width):
    parts=re.findall(r'[A-Za-z0-9]+(?:[.:%×/-][A-Za-z0-9]+)*[%％]?|.', text.strip())
    tokens=[]
    for part in parts:
        if tokens and part in '，。、！？：；,.!?）》」】':
            tokens[-1]+=part
        elif font.getlength(part)>width:
            tokens.extend(part)
        else:
            tokens.append(part)
    lines=[]
    start=0
    for i in range(len(tokens)):
        if i>start and font.getlength(''.join(tokens[start:i+1]).strip())>width:
            lines.append(tokens[start:i])
            start=i
    if start<len(tokens):
        lines.append(tokens[start:])
    # Rebalance short last lines without introducing another line or clipping the glyphs.
    for i in range(len(lines)-1,0,-1):
        left,right=lines[i-1],lines[i]
        def score(k):
            a=''.join(left[:k]).strip()
            b=''.join(left[k:]+right).strip()
            if not a or not b or font.getlength(b)>width:
                return float('inf')
            penalty=width if b[0] in '·•，。？！、' or a[-1] in '·•（《「【' else 0
            return abs(font.getlength(a)-font.getlength(b))+penalty
        split=min(range(1,len(left)+1),key=score)
        lines[i-1],lines[i]=left[:split],left[split:]+right
    return [''.join(row).strip() for row in lines if ''.join(row).strip()]
