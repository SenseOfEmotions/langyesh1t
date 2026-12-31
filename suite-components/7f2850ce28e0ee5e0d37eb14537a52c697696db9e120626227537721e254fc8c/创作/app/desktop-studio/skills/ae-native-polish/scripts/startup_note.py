"""Optional legacy setup. Match one already inspected, informational Twixtor duplicate warning.
Never send global keystrokes, change plug-in state, accept new messages or monitor another app.
"""
import ctypes as ct
from ctypes import wintypes as wt
import hashlib
TWIXTOR_NOTE='e5efdc168e270d0300cd9abf98f3403c1d35dcbe608b4f23138577dd7042ac9f'
def dismiss_duplicate(proc):
    if proc.poll() is not None:return False
    u=ct.windll.user32;g=ct.windll.gdi32
    u.SetProcessDPIAware()
    u.GetWindowDC.restype=ct.c_void_p
    for k in ('CreateCompatibleDC','CreateCompatibleBitmap','SelectObject'):getattr(g,k).restype=ct.c_void_p
    done=[]
    def visit(raw,_):
        h=wt.HWND(raw);pid=ct.c_ulong()
        u.GetWindowThreadProcessId(h,ct.byref(pid))
        if pid.value!=proc.pid or not u.IsWindowVisible(h):return True
        title=ct.create_unicode_buffer(128);rect=wt.RECT()
        u.GetClassNameW(h,title,len(title));u.GetWindowRect(h,ct.byref(rect))
        if title.value!='#32770' or u.GetWindowTextLengthW(h):return True
        w,v=rect.right-rect.left,rect.bottom-rect.top
        if (w,v)!=(851,972):return True
        screen=ct.c_void_p(u.GetWindowDC(h));mem=ct.c_void_p(g.CreateCompatibleDC(screen))
        bitmap=ct.c_void_p(g.CreateCompatibleBitmap(screen,w,v));old=ct.c_void_p(g.SelectObject(mem,bitmap))
        data=ct.create_string_buffer(w*v*4)
        try:
            if not u.PrintWindow(h,mem,2):return True
            if g.GetBitmapBits(bitmap,len(data),data)!=len(data):return True
        finally:
            g.SelectObject(mem,old);g.DeleteObject(bitmap);g.DeleteDC(mem);u.ReleaseDC(h,screen)
        if hashlib.sha256(data.raw).hexdigest()!=TWIXTOR_NOTE:return True
        child=u.FindWindowExW(h,0,'DroverLord - Window Class','OS_ViewContainer')
        if not child or not u.IsWindowVisible(child) or not u.IsChild(h,child):return True
        u.GetWindowThreadProcessId(child,ct.byref(pid))
        if pid.value!=proc.pid or proc.poll() is not None:return True
        xy=wt.POINT(rect.left+767,rect.top+909)
        if not u.ScreenToClient(child,ct.byref(xy)) or (xy.x,xy.y)!=(758,871):return True
        lp=xy.x+(xy.y<<16)
        for msg,key in ((0x200,0),(0x201,1),(0x202,0)):
            u.PostMessageW(child,msg,key,lp)
        done.append(True)
        return False
    u.EnumWindows(ct.WINFUNCTYPE(wt.BOOL,wt.HWND,wt.LPARAM)(visit),0)
    return bool(done)
