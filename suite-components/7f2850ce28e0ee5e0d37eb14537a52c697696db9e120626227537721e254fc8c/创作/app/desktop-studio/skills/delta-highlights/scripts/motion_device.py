"""Run the same DIS displacement maps on CPU or the fastest validated OpenCL backend."""
import os
from statistics import median
from time import perf_counter
import cv2 as cv
import numpy as np
from render_device import notify


class Motion:
    def __init__(self, width, height):
        self.size = (width,height)
        self.grid = np.indices((height,width),dtype='f')[::-1].transpose(1,2,0).copy()
        self.gpu_grid = None
        self.use_gpu = None

    def _apply(self, x, flow, a, second, gpu):
        w,h = self.size
        grid = self.gpu_grid if gpu else self.grid
        def upload(v):
            return cv.UMat(v) if gpu else v
        def resize(v):
            return cv.resize(upload(v), self.size)
        def warp(src, field, offset):
            pos = cv.addWeighted(grid,1.,field,float(offset),0.)
            return cv.remap(src,pos,None,cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT_101)
        image = upload(x)
        field = resize(flow)
        if second is None:
            k = a*w/flow.shape[1]
            # Both directions share the same resized motion field.
            blurred = cv.addWeighted(warp(image,field,k),.5,warp(image,field,-k),.5,0)
            out = cv.addWeighted(image,.54,blurred,.46,0)
        else:
            y,reverse = second
            left = warp(image,field,-a*w/flow.shape[1])
            right = warp(upload(y),resize(reverse),-(1-a)*w/reverse.shape[1])
            out = cv.addWeighted(left,1-a,right,a,0)
        return out.get() if gpu else out

    def choose(self, *inputs):
        self.use_gpu = False
        w,h = self.size
        if os.environ.get('LANGYE_RENDER_DEVICE')=='cpu' or w*h < 640*360:
            return
        try:
            if not cv.ocl.useOpenCL() or not cv.ocl.Device_getDefault().type() & 4:
                return
            self.gpu_grid = cv.UMat(self.grid)
            reference = self._apply(*inputs,False)
            actual = self._apply(*inputs,True)
            # Include both host transfers. Some integrated GPUs lose to CPU
            # even when the kernels themselves are faster.
            diff = cv.absdiff(reference,actual)
            if float(diff.mean()) > .15 or cv.PSNR(reference,actual) < 48:
                return
            times = {True:[],False:[]}
            for gpu in (False,True,True,False,False,True):
                t = perf_counter()
                self._apply(*inputs,gpu)
                times[gpu].append(perf_counter()-t)
            self.use_gpu = median(times[True]) < median(times[False])*.92
        except (cv.error,AttributeError,RuntimeError,MemoryError):
            self.use_gpu = False
        finally:
            if not self.use_gpu:
                self.gpu_grid = None

    def apply(self, image, flow, amount, second=None):
        args = image,flow,amount,second
        if self.use_gpu is None:
            self.choose(*args)
            notify('运动画面合成 · '+('OpenCL '+cv.ocl.Device_getDefault().name() if self.use_gpu else 'CPU'))
        if self.use_gpu:
            try:
                return self._apply(*args,True)
            except (cv.error,RuntimeError,MemoryError):
                self.use_gpu = False
                self.gpu_grid = None
                notify('显卡运动合成不可用，当前帧改用 CPU')
        return self._apply(*args,False)
