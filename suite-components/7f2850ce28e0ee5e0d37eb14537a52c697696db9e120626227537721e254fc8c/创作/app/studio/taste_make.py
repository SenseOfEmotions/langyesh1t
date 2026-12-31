# ASS subtitle formatting.


def ass_time(sec):
    n=round(max(0,sec)*100);return f'{n//360000}:{n//6000%60:02}:{n//100%60:02}.{n%100:02}'


def esc(s):
    return s.replace('\\','＼').replace('{','｛').replace('}','｝').replace('\n',r'\N')
