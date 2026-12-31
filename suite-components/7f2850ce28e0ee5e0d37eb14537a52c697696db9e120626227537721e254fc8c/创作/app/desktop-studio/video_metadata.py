from fractions import Fraction
import av


def metadata(path):
    with av.open(str(path)) as movie:
        if not movie.streams.video:raise ValueError('所选文件没有视频。')
        track=movie.streams.video[0]
        rate=track.average_rate or track.guessed_rate
        seconds=float(track.duration*track.time_base) if track.duration is not None else float(movie.duration or 0)/1e6
        if not rate or seconds<=0:raise ValueError('无法确定视频帧率或时长。')
        return dict(width=track.width,height=track.height,rate=Fraction(rate),seconds=seconds,
                    frames=track.frames,hasAudio=bool(movie.streams.audio))
