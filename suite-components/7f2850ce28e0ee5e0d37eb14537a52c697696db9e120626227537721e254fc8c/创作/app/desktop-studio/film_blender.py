"""Run inside Blender in background mode. Build editable, timed, extruded typography."""
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def color(s,default='#F3EEE6'):
    try:return tuple((int(s[i:i+2],16)/255.)**2.2 for i in (1,3,5))+(1.,)
    except (ValueError,TypeError):return color(default)


def material(name,c,metallic):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    shader=next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value=c
    shader.inputs['Metallic'].default_value=metallic
    shader.inputs['Roughness'].default_value=.27
    m.diffuse_color=c
    return m


def lamp(name,position,energy,col,size):
    data=bpy.data.lights.new(name,'AREA')
    data.energy=energy;data.shape='DISK';data.size=size;data.color=col
    light=bpy.data.objects.new(name,data);scene.collection.objects.link(light)
    light.location=position
    light.rotation_euler=(Vector((0,0,0))-Vector(position)).to_track_quat('-Z','Y').to_euler()


def pose(obj,frame,position,s,angle):
    obj.location=position;obj.scale=(s,)*3;obj.rotation_euler=(angle*.18,angle,-.05*angle)
    for name in ('location','scale','rotation_euler'):obj.keyframe_insert(data_path=name,frame=frame)


def title(row,i,line,caption=False):
    if not line:return
    name=f'{i:02} '+line[:28]
    data=bpy.data.curves.new(name,'FONT')
    data.body=line[:128]
    data.align_x='CENTER';data.align_y='CENTER'
    data.size=1.;data.extrude=.056;data.bevel_depth=.009;data.bevel_resolution=3;data.resolution_u=10
    if font:data.font=font
    data.materials.append(ink if caption else bright if row.get('kind') in ('compare','tag') else snow)
    obj=bpy.data.objects.new(name,data)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.update()
    w=max(.1,float(obj.dimensions.x));h=max(.1,float(obj.dimensions.y))
    side=row.get('position')
    if row['kind']=='subtitle':side='bottom'
    small=caption or row['kind']=='subtitle'
    ratio=min(width*(.68 if side in ('left','right') else .85)/w,height*(.054 if small else .17)/h)
    x=(-.1 if side=='left' else .1 if side=='right' else 0)*width
    y=(.27 if side=='top' else -.34 if side=='bottom' else 0)*height
    if caption:y-=height*.14
    a=1+round(row['start']*fps);b=max(a+1,1+round(row['end']*fps))
    ease=max(1,min(round(fps*.25),(b-a)//3))
    slope=(-1 if i%2 else 1)
    pose(obj,a-1,(x,y,-.7),0,0)
    pose(obj,a,(x+slope*.15*width,y,-1.2),.04*ratio,.78*slope)
    pose(obj,a+ease,(x,y,.1),1.03*ratio,-.04*slope)
    pose(obj,min(b-1,a+ease+max(1,ease//2)),(x,y,0),ratio,0)
    pose(obj,max(a+ease,b-ease),(x,y,0),ratio,0)
    pose(obj,b,(x-slope*.03*width,y,-.25),0,-.15*slope)
    for f,vis in [(max(0,a-1),True),(a,False),(b,True)]:
        obj.hide_render=vis;obj.hide_viewport=vis
        obj.keyframe_insert(data_path='hide_render',frame=f)
        obj.keyframe_insert(data_path='hide_viewport',frame=f)


args=sys.argv[sys.argv.index('--')+1:]
source,out=map(Path,args[:2])
project=json.loads(source.read_text('utf8'))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=10
scene.cycles.use_denoising=True
scene.render.resolution_x=project['w'];scene.render.resolution_y=project['h'];scene.render.resolution_percentage=100
scene.render.film_transparent=True;scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA'
scene.render.filepath='//透明动字/字-'
scene.frame_start=1
fps=project['fps'];scene.render.fps=round(fps);scene.render.fps_base=round(fps)/fps
scene.frame_end=max(2,project['frames'])
height=8.;width=height*project['w']/project['h']
cam_data=bpy.data.cameras.new('正面机位')
cam_data.type='ORTHO';cam_data.ortho_scale=max(width,height)
cam=bpy.data.objects.new('正面机位',cam_data);cam.location=(0,0,14)
scene.collection.objects.link(cam);scene.camera=cam
lamp('柔光',(-4,4,7),1100,(1.,.97,.91),6.)
lamp('边光',(6,0,2),950,(.50,.75,1.),3.5)
lamp('反光',(0,-4,4),460,(.95,.84,.68),5.)
font_path=Path(project['font'])
font=bpy.data.fonts.load(str(font_path)) if font_path.is_file() else None
snow=material('银白',(.89,.90,.95,1.),.24)
bright=material('主题色',color(project['color']),.28)
ink=material('小字',(.85,.94,1.,1.),.02)
for i,row in enumerate(project['layers'],1):
    if row.get('kind')=='compare' and row.get('sub'):
        split=row['start']+.47*(row['end']-row['start'])
        title(dict(row,end=split),i,row['text']);title(dict(row,start=split),i,row['sub'])
    else:
        title(row,i,row['text']);title(row,i,row['sub'],True)
for i,s in enumerate(project['shots'],1):
    scene.timeline_markers.new('镜头 '+str(i),frame=1+round(fps*s['at']))
first=next((v for v in project['layers'] if v.get('text')),None)
scene.frame_set(round((first['start']+first['end'])*.5*fps)+1 if first else 1)
bpy.ops.wm.save_as_mainfile(filepath=str(out),check_existing=False,compress=True)
print('LY_TYPE_READY',len(scene.objects),scene.frame_end)
