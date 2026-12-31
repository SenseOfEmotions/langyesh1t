import json, mimetypes, os, re, secrets, shutil, subprocess, threading, tempfile, time, traceback, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from library import ROOT,DATA,WORKSPACE_ROLES,VIDEO_EXT,IMAGE_EXT,AUDIO_EXT,db,ff,uid,liked,public,initialize,load_media,add_upload,profiles,save_profile,rename_profile,delete_profile,rename_media,delete_media,profile_likes,active_recipe,with_profile
from director import make,spec,audio_opening_request,segment_effects,preview_plan,output_dimensions
import timeline
import stylemix
import chat_task
import creator_original
import highlight_fx
import highlight_standard
import stage_assets
import body_reference
import map_library
import packaging_skill
from email.parser import BytesParser
from email.policy import default as email_policy
import video_cover
import film_cover
import cover_refs
import body_review
import io
import hashlib
import suite_imports

PORT=int(os.environ.get('LYF_WEB_PORT','8769'))
POOL=ThreadPoolExecutor(max_workers=2)
CANCELLED=set()
CANCEL_LOCK=threading.Lock()
COVER_LOCK=threading.Lock()

def estimate_progress(status,msg):
    if status in body_review.TERMINAL:return 100
    if '审片' in (msg or ''):return 96
    if status in ('失败','已中止'):return 0
    m=re.search(r'(\d{1,3})\s*%',msg or '')
    if m:return min(94,max(24,round(24+min(100,int(m.group(1)))*0.68)))
    text=msg or ''
    if '封面' in text:return 97
    if '合成' in text or '检查 MP4' in text:return 95
    if '选镜头' in text or '规划' in text or '风格安排' in text:return 32
    if '读取' in text or '提取' in text:return 18
    if status in ('等待','发送中','待核对'):return 10
    return 24

def history(workspace='studio'):
    if workspace=='studio':creator_original.receive_pending(POOL)
    with db() as c:
        out=[]
        for r in c.execute("""SELECT * FROM jobs WHERE coalesce(json_extract(req,'$.shelved'),0)=0
                AND coalesce(json_extract(req,'$.chatAction'),'video') NOT IN ('arrangement','segment-effects','cover')
                AND coalesce(json_extract(req,'$.workspace'),'studio')=? ORDER BY created DESC LIMIT 60""",(workspace,)):
            req=json.loads(r['req'])
            thread=None
            if req.get('dispatchMode')=='dedicated':
                row=c.execute('SELECT thread_id FROM chat_handoffs WHERE id=?',(r['id'],)).fetchone();thread=row[0] if row else None
            name=req.get('name') or '未命名作品'
            recipient=req.get('aiRecipient')
            if recipient in {**chat_task.PROVIDERS,'codex':'GPT（Codex）'}:
                name+=' · '+chat_task.PROVIDERS.get(recipient,'GPT（Codex）')
            out.append(dict(threadId=thread,id=r['id'],name=name,executor=req.get('executor','web'),dispatchMode=req.get('dispatchMode','current'),
                            coverReferences=req.get('coverReferences',[]),
                            aspect=req.get('aspect','16:9'),resolution=req.get('resolution','1080p'),
                            batchId=req.get('batchId') or '',takeIndex=req.get('takeIndex'),takeCount=req.get('takeCount'),
                            status=r['status'],msg=r['msg'],progress=estimate_progress(r['status'],r['msg']),
                            original=bool((req.get('creative') or {}).get('enabled') and req.get('chatAction')=='video'),
                            created=r['created'],result=json.loads(r['result']) if r['result'] else None))
        return out
def set_job(key,status,msg,result=None):
    with db() as c:c.execute('UPDATE jobs SET status=?,msg=?,result=? WHERE id=?',(status,msg,json.dumps(result,ensure_ascii=False) if result else None,key))
def run_job(req,key):
    try:
        def report(msg):
            with CANCEL_LOCK:
                if key in CANCELLED:raise InterruptedError('任务已由用户中止。')
            set_job(key,'制作中',msg)
        report('正在准备渲染环境')
        result=make(req,key,report,with_cover=False)
        with CANCEL_LOCK:
            if key in CANCELLED:raise InterruptedError('任务已由用户中止。')
        if req.get('arrangement'):
            with db() as c:c.execute('UPDATE jobs SET req=? WHERE id=?',(json.dumps(req,ensure_ascii=False),key))
        verdict=body_review.status(result)
        set_job(key,verdict,'可以播放或保存 MP4' if verdict=='已完成' else '查看审片时间点与处理建议',result)
        if verdict=='已完成' and req.get('generateCover'):
            try:film_cover.create_after_export(key,DATA/'jobs'/key,req.get('engine','ai')=='ai')
            except Exception as exc:
                with db() as c:c.execute("UPDATE jobs SET msg=? WHERE id=? AND status='已完成'",('成片可播放，封面需另做：'+str(exc)[:500],key))
    except InterruptedError:
        set_job(key,'已中止','已由用户中止。')
    except Exception as e:
        folder=DATA/'jobs'/key;folder.mkdir(exist_ok=True)
        (folder/'error.txt').write_text(traceback.format_exc(),'utf8')
        set_job(key,'失败',str(e)[:850])
    finally:
        with CANCEL_LOCK:CANCELLED.discard(key)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def json(self,p,status=200):
        raw=json.dumps(p,ensure_ascii=False).encode('utf8')
        self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(raw)
    def jpeg(self,raw,headers=()):
        self.send_response(200);self.send_header('Content-Type','image/jpeg');self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        for name,value in headers:self.send_header(name,str(value))
        self.end_headers();self.wfile.write(raw)
    def file(self,p,download=False,display_name=None):
        if not p.is_file():return self.send_error(404)
        total=p.stat().st_size;a,z=0,total-1;rangehead=self.headers.get('Range','')
        if rangehead:
            match=re.fullmatch(r'bytes=(\d*)-(\d*)',rangehead)
            if not match or not any(match.groups()):return self.send_error(416)
            a=int(match[1]) if match[1] else max(0,total-int(match[2]));z=min(total-1,int(match[2])) if match[1] and match[2] else total-1
            if not 0<=a<=z<total:return self.send_error(416)
        self.send_response(206 if rangehead else 200);self.send_header('Accept-Ranges','bytes')
        if rangehead:self.send_header('Content-Range',f'bytes {a}-{z}/{total}')
        self.send_header('Content-Length',str(z-a+1));self.send_header('Content-Type',mimetypes.guess_type(p.name)[0] or 'application/octet-stream')
        if p.suffix in ('.html','.js','.css'):self.send_header('Cache-Control','no-cache')
        if p.name=='打开封面.html':
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Security-Policy',"sandbox allow-scripts allow-downloads allow-modals; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'")
        if p.suffix=='.zip':self.send_header('Cache-Control','private, no-store')
        if download:
            filename=p.name if p.suffix=='.json' else ('Langye-Cover-' if p.suffix=='.jpg' else 'Langye-Frame-')+p.stem[:12]+p.suffix
            if p.suffix=='.zip':filename=p.name
            if p.suffix=='.html':filename='Langye-Cover.html'
            header='attachment; filename="'+filename+'"'
            if display_name:header+="; filename*=UTF-8''"+urllib.parse.quote(display_name,safe='')
            self.send_header('Content-Disposition',header)
        self.end_headers()
        with p.open('rb') as stream:
            stream.seek(a);left=z-a+1
            while left:
                b=stream.read(min(left,1024*512));self.wfile.write(b);left-=len(b)
    def do_GET(self):
        try:self.read_route()
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
    def read_route(self):
        u=urllib.parse.urlsplit(self.path);parts=u.path.strip('/').split('/')
        if u.path in ('/motion-notes.js','/motion-notes.css'):
            return self.file(ROOT/'dist'/parts[0])
        if len(parts)==3 and parts[:2]==['api','motion-still']:
            if self.headers.get('Host') not in (f'127.0.0.1:{PORT}',f'localhost:{PORT}') or self.headers.get('Sec-Fetch-Site','none') not in ('none','same-origin'):
                return self.send_error(403)
            import motion_notes
            try:return self.file(motion_notes.still(parts[2]))
            except (ValueError,OSError):return self.send_error(404)
        if len(parts)==3 and parts[:2]==['api','shared-preset-assets']:
            import cloud_presets
            try:return self.file(cloud_presets.media(parts[2]))
            except (OSError,ValueError):return self.send_error(404)
        if u.path in ('/previews/cinematic-match-replay.jpg','/previews/cinematic-match-replay.mp4'):
            return self.file(ROOT/'dist'/'previews'/parts[-1])
        if u.path in ('/previews/body-skill.jpg','/previews/body-skill.mp4'):
            return self.file(ROOT/'dist'/'previews'/parts[-1])
        if u.path=='/api/packaging-skill/download':return self.file(packaging_skill.archive(),download=True,display_name=packaging_skill.ID+'.zip')
        if len(parts)==3 and parts[:2]==['api','editor-preview']:
            import editor_media
            if self.headers.get('Host') not in (f'localhost:{PORT}',f'127.0.0.1:{PORT}') or self.headers.get('Sec-Fetch-Site','same-origin') not in ('same-origin','none'):
                return self.send_error(403)
            try:return self.file(editor_media.lookup(parts[2])[0])
            except (OSError,ValueError):return self.send_error(404)
        if u.path=='/api/maps':return self.json(stage_assets.map_options())
        if len(parts)==3 and parts[:2]==['api','map-picture']:
            cfg=stage_assets.catalog();p=cfg['terrain'].get(urllib.parse.unquote(parts[2]))
            return self.file(Path(p)) if p else self.send_error(404)
        if len(parts)==2 and parts[0]=='compare' and re.fullmatch('[0-9a-f]{32}',parts[1]):return self.file(ROOT/'dist'/'compare.html')
        if len(parts)==3 and parts[:2]==['api','sample-compare'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            key=parts[2];work=DATA/'jobs'/key;pointer=work/'舞台小样.json';manifest=work/'对话任务.json'
            if not pointer.is_file() or not manifest.is_file():return self.json({'error':'这条任务还没有代表段小样。'},404)
            task=chat_task.read(manifest);req=task['request'];media=task['media'];sample=chat_task.read(pointer);refs=[]
            cuts=body_reference.cuts(req,media)
            for ref in body_reference.selected_ids(req):
                item=media.get(ref)
                if item:refs.append(dict(id=ref,name=item['name'],**cuts.get(Path(item['path']),dict(start=0,end=item['seconds'],note=''))))
            return self.json(dict(refs=refs,sample=dict(start=sample['start'],seconds=sample['seconds'],url='/api/body-sample/'+key)))
        if len(parts)==2 and parts[0]=='watch' and re.fullmatch('[0-9a-f]{32}',parts[1]):
            if not (DATA/'exports'/(parts[1]+'.mp4')).is_file():return self.send_error(404)
            return self.file(ROOT/'dist'/'watch.html')
        if len(parts)==3 and parts[:2]==['api','body-sample'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            root=DATA/'jobs'/parts[2];pointer=root/'舞台小样.json'
            if not pointer.is_file():return self.send_error(404)
            sample=(root/json.loads(pointer.read_text('utf8'))['file']).resolve()
            if not sample.is_relative_to((root/'原帧率舞台').resolve()) or sample.suffix.lower()!='.mp4':return self.send_error(404)
            return self.file(sample)
        if u.path=='/api/creator-ready':
            import hashlib
            return self.json({'creator':hashlib.sha256(str(ROOT.resolve()).encode()).hexdigest()})
        if u.path in ('/cover-workshop.js','/cover-workshop.css','/cover-voice.js'):
            return self.file(ROOT/'dist'/parts[0])
        if u.path=='/director-panel.js':return self.file(ROOT/'dist'/'director-panel.js')
        if u.path=='/animation-standard':
            data=chat_task.original_animation.standard().encode('utf8')
            self.send_response(200);self.send_header('Content-Type','text/plain; charset=utf-8')
            self.send_header('Cache-Control','no-cache');self.send_header('Content-Length',str(len(data)))
            self.end_headers();self.wfile.write(data);return
        if len(parts)==4 and parts[:2]==['api','repair-proof'] and re.fullmatch('[0-9a-f]{32}',parts[2]) and re.fullmatch(r'R[0-9]{3,}-(OLD|NEW[1-3])\.jpg',parts[3]):
            with db() as c:visible=c.execute("SELECT 1 FROM jobs WHERE id=? AND coalesce(json_extract(req,'$.shelved'),0)=0",(parts[2],)).fetchone()
            if not visible:return self.send_error(404)
            return self.file(DATA/'jobs'/parts[2]/'返修复验'/'证据'/parts[3])
        if len(parts)==3 and parts[:2]==['api','creator-comparison'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            with db() as c:
                row=c.execute('''SELECT h.attempt FROM chat_handoffs h JOIN jobs j ON h.id=j.id
                    WHERE j.id=? AND coalesce(json_extract(j.req,'$.shelved'),0)=0
                    AND json_extract(j.result,'$.creativeComparison') IS NOT NULL''',(parts[2],)).fetchone()
            if not row or not re.fullmatch('suite-[0-9a-f]{32}',row[0] or ''):return self.send_error(404)
            return self.file(DATA/'jobs'/parts[2]/(row[0]+'.jpg'))
        if u.path=='/api/studio-fonts':
            return self.json(dict(installed=sorted(stage_assets.installed()),selected=stage_assets.font_choices()))
        if u.path=='/api/cover-references':return self.json(cover_refs.catalog())
        if len(parts)==4 and parts[:2]==['api','cover-references'] and parts[3] in ('image','thumb') and re.fullmatch('[0-9a-f]{40}',parts[2]):
            return self.file(cover_refs.image_path(parts[2],parts[3]=='thumb'))
        if len(parts)==3 and parts[:2]==['api','chat-tasks'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            creator_original.receive_pending(POOL,parts[2])
            try:return self.json(chat_task.state(parts[2]))
            except ValueError as ex:return self.json({'error':str(ex)},404)
        if u.path=='/api/spaceport':
            return self.json({'groups':{},'counts':{},'examples':[]})
        if len(parts)==4 and parts[:2]==['api','opening-plan'] and re.fullmatch('[0-9a-f]{32}',parts[2]) and re.fullmatch(r'opening-[0-9]{1,2}\.json',parts[3]):
            return self.file(DATA/'jobs'/parts[2]/parts[3],u.query=='download')
        if len(parts)==4 and parts[:2]==['api','highlight-presets'] and parts[3] in ('preview','poster'):
            preset=highlight_fx.catalog().get(parts[2],{})
            path=preset.get(parts[3])
            return self.file(Path(path)) if path else self.send_error(404)
        if len(parts)==3 and parts[:2]==['api','highlight-reference-effects']:
            ref=load_media('highlights').get(parts[2])
            if not ref or ref.get('role')!='击杀秀':return self.send_error(404)
            try:return self.json(highlight_fx.reference_effects(ref))
            except (OSError,ValueError) as exc:return self.json({'error':'参考效果读取失败：'+str(exc)},400)
        if len(parts)==4 and parts[:2]==['api','highlight-reference-poster']:
            ref=load_media('highlights').get(parts[2])
            if not ref or ref.get('role')!='击杀秀':return self.send_error(404)
            cue=next((c for c in highlight_fx.reference_effects(ref) if c['id']==parts[3]),None)
            if not cue:return self.send_error(404)
            return self.jpeg(highlight_fx.cue_poster(ref['path'],Path(ref['path']).stat().st_mtime_ns,cue['mode'],cue['begin'],cue['end']))
        if u.path=='/api/film-references':
            import director_index
            workspace=dict(urllib.parse.parse_qsl(u.query)).get('workspace','studio')
            if workspace not in WORKSPACE_ROLES:return self.send_error(400)
            return self.json(director_index.catalog(workspace))
        if u.path=='/api/film-resources':
            import director_index, director_brief
            return self.json(dict(roots=director_index.roots(),tools={k:bool(v) for k,v in director_brief.tools().items()}))
        if u.path=='/api/agent-catalog':
            rows=[dict(id=k,name=m['name'],role=m.get('role',''),kind=m['kind'],ext=Path(m['path']).suffix)
                  for k,m in load_media(None).items()]
            for workspace in ('studio','highlights'):
                rows.extend(dict(id=r['id'],name=r['name'],role='成片',kind='作品',ext='.mp4',finished=True)
                            for r in history(workspace) if r['status']=='已完成' and r.get('result'))
            return self.json(dict(items=rows))
        if u.path in ('/api/state','/api/jobs'):
            workspace=dict(urllib.parse.parse_qsl(u.query)).get('workspace','studio')
            if workspace not in WORKSPACE_ROLES:return self.json({'error':'工作区不存在。'},400)
            if workspace=='highlights':creator_original.receive_pending(POOL)
            if u.path=='/api/jobs':return self.json(history(workspace))
            return self.json(dict(roles=WORKSPACE_ROLES[workspace],
                                  videoPresets=creator_original.presets() if workspace=='studio' else [],
                                  directorPrompt=creator_original.DEFAULTS if workspace=='studio' else '',
                                  packagingSkills=creator_original.preset_cards() if workspace=='studio' else [],chatToken=chat_task.CHAT_TOKEN,techniques=stylemix.TECHNIQUES if workspace=='studio' else {},textUses=stylemix.TEXT_USES if workspace=='studio' else [],segmentOperations=timeline.SEGMENT_OPERATIONS if workspace=='studio' else {},items=[public(m) for m in load_media(workspace).values()],
                                  likes=liked() if workspace=='studio' else [],profiles=profiles() if workspace=='studio' else [],jobs=history(workspace),
                                  **({'highlightPresets':creator_original.presets('highlights'),'effectPresets':highlight_fx.public_catalog(),'productionStandard':highlight_standard.text()} if workspace=='highlights' else {})))
        if len(parts)==3 and parts[:2]==['api','recipe'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            with db() as c:row=c.execute('SELECT req,result FROM jobs WHERE id=?',(parts[2],)).fetchone()
            if not row:return self.send_error(404)
            req=json.loads(row[0])
            if req.get('shelved'):return self.json({'error':'这套演示搭配已收起。'},410)
            latest=(json.loads(row['result']).get('cover') or {}) if row['result'] else {}
            if 'coverReferences' in latest:req['coverReferences']=latest['coverReferences']
            req=active_recipe(req);return self.json({k:req[k] for k in ('workspace','outputScope','selectedSections','durationSource','manualSeconds','bodyAudio','bodyFollowAudio','filmType','productionStyle','presetPolicy','subtitleMode','reviewBudget','keepSource','keepAudio','allowFx','allowMusic','referencePolicy','creative','bodyDirection','fontChoices','bodyMap','bodyShots','packagingSkill','bodyReferenceCuts','bodyReferences','bodyReference','name','seconds','aspect','resolution','versions','script','personal','engine','media','refs','chapters','profileId','openingAudio','arrangement','editMode','textCopy','openingTypes','sfxVolume','referenceChoices','highlightMusic','highlightLength','highlightPresets','highlightFilmPresets','referenceEffects','highlightAuto','generateCover','coverReferences',*stylemix.STYLE_FIELDS) if k in req})
        if len(parts)==3 and parts[:2] in (['api','poster'],['api','clip']):
            m=load_media(None).get(parts[2])
            if not m:return self.send_error(404)
            return self.file(Path(m['poster' if parts[1]=='poster' else 'path']))
        if len(parts)==3 and parts[:2]==['api','job-still'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            movie=DATA/'exports'/(parts[2]+'.mp4')
            if not movie.is_file():return self.send_error(404)
            return self.jpeg(video_cover.thumbnail(movie,movie.stat().st_mtime_ns))
        if len(parts)==5 and parts[:2]==['api','code-cover']:
            import code_cover
            try:asset=code_cover.asset(*parts[2:])
            except (OSError,ValueError):return self.send_error(404)
            return self.file(asset,parts[-1] in ('download','project'),
                             '朗夜帧-封面工程.zip' if parts[-1]=='project' else '打开封面.html')
        if len(parts)==3 and parts[:2]==['api','job-cover'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            query=urllib.parse.parse_qs(u.query,keep_blank_values=True);download='download' in query;name=None
            variant=query.get('format',[''])[0].replace(':','x')
            if variant and variant not in video_cover.COVER_SIZES:return self.json({'error':'封面画幅无效。'},400)
            movie=DATA/'exports'/(parts[2]+'.mp4')
            path=video_cover.cover_path(movie,variant or '4x3')
            if not variant and not path.is_file():path=movie.with_name(movie.stem+'-cover.jpg')
            if download:
                with db() as c:row=c.execute('SELECT req FROM jobs WHERE id=?',(parts[2],)).fetchone()
                label=video_cover.COVER_NAMES[variant].replace(':','比') if variant else '封面'
                if row:name=re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',str(json.loads(row[0]).get('name') or '作品'))[:80]+'-'+label+'.jpg'
            return self.file(path,download,name)
        if len(parts)==3 and parts[:2]==['api','result'] and re.fullmatch('[0-9a-f]{32}',parts[2]):
            name=None
            if u.query=='download':
                with db() as c:row=c.execute('SELECT req FROM jobs WHERE id=?',(parts[2],)).fetchone()
                cfg=json.loads(row[0]) if row else {}
                sections=stylemix.selected_sections(cfg)
                if sections and len(sections)<3:
                    label=stylemix.section_label(sections)
                    base=re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',str(cfg.get('name') or label))[:90]
                    name=(base if label in base else base+'-'+label)+'.mp4'
            return self.file(DATA/'exports'/(parts[2]+'.mp4'),u.query=='download',name)
        if u.path in ('/creator-workspace.js','/creator-workspace.css','/creator-theme.css'):
            return self.file(ROOT/'dist'/parts[0])
        if u.path in ('/creator-video.js','/creator-video.css'):return self.file(ROOT/'dist'/parts[0])
        if u.path=='/moon.webp':return self.file(ROOT/'dist'/'moon.webp')
        if u.path in ('/delta-room.js','/delta-room.css'):return self.file(ROOT/'dist'/parts[0])
        if u.path in ('/montage-examples/clean.webp', '/montage-examples/pulse.webp', '/montage-examples/cinema.webp', '/montage-examples/clean-hok.webp', '/montage-examples/pulse-hok.webp', '/montage-examples/cinema-hok.webp', '/montage-examples/finish.webp', '/montage-examples/tempo.webp', '/montage-examples/slow.webp', '/montage-examples/shake.webp', '/montage-examples/blur.webp', '/montage-examples/reel-clean-hok.webp', '/montage-examples/reel-pulse-hok.webp', '/montage-examples/reel-cinema-hok.webp', '/montage-examples/slow-hok.webp', '/montage-examples/finish-hok.webp', '/montage-examples/tempo-hok.webp', '/montage-examples/blur-hok.webp', '/montage-examples/shake-hok.webp'):
            return self.file(ROOT/'dist'/'montage-examples'/u.path.rsplit('/',1)[-1])
        if u.path in ('/creator-models.js','/creator-models.css'):return self.file(ROOT/'dist'/parts[0])
        if u.path in ('/ae-polish.js','/ae-polish.css'):return self.file(ROOT/'dist'/parts[0])
        if len(parts)==4 and parts[:2]==['api','ae-polish']:
            if self.headers.get('Host') not in (f'127.0.0.1:{PORT}',f'localhost:{PORT}') or self.headers.get('Sec-Fetch-Site','none') not in ('none','same-origin'):
                return self.send_error(403)
            import ae_polish
            try:
                file=ae_polish.artifact(parts[2],parts[3])
                return self.file(file,u.query=='download',file.name)
            except (ValueError,OSError):return self.send_error(404)
        if u.path in ('/','/suite-glass.css','/suite-child.js','/studio.css','/studio.js','/storyboard.js','/highlights.js','/cover.js','/cover-refs.js','/body-scope.js','/send-mode.js','/highlight-effects.js','/timeline.js','/stylemix.js','/chat.js'):return self.file(ROOT/'dist'/(parts[0] or 'index.html'))
        self.send_error(404)
    def do_POST(self):
        try:
            host=self.headers.get('Host','');origin=self.headers.get('Origin')
            if host not in (f'localhost:{PORT}',f'127.0.0.1:{PORT}') or (origin and urllib.parse.urlsplit(origin).netloc!=host) or self.headers.get('Sec-Fetch-Site')=='cross-site':return self.json({'error':'请从本机创作台发起请求。'},403)
            u=urllib.parse.urlsplit(self.path);length=int(self.headers.get('Content-Length','0'))
            if length<0:raise ValueError('无效的文件长度。')
            if u.path.startswith('/api/code-cover/'):
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import code_cover
                segments=u.path.strip('/').split('/')
                if len(segments)!=8 or segments[4]!='export':return self.send_error(404)
                if not 0<length<=24*1024*1024:raise ValueError('封面导出大小无效。')
                raw=self.rfile.read(length)
                if len(raw)!=length:raise ValueError('未收到完整的导出文件。')
                return self.json(code_cover.save_export(*segments[2:4],*segments[5:],raw))
            if u.path=='/api/experience':
                import experience_library
                return self.json(experience_library.handle(self.rfile,length))
            if u.path=='/api/maps':
                if not 0<length<=32*1024*1024:raise ValueError('单组地图图片最多 32 MB。')
                ctype=self.headers.get('Content-Type','')
                if not ctype.startswith('multipart/form-data;'):raise ValueError('请选择地图文件。')
                raw=self.rfile.read(length)
                if len(raw)!=length:raise ValueError('地图上传中断。')
                msg=BytesParser(policy=email_policy).parsebytes(('Content-Type: '+ctype+'\r\n\r\n').encode('ascii')+raw)
                fields={part.get_param('name',header='Content-Disposition'):part.get_payload(decode=True) for part in msg.iter_parts()}
                key=map_library.add(fields.get('name',b'').decode('utf8'),fields.get('terrain'),fields.get('height'))
                return self.json(dict(id='map-'+key),201)
            if u.path=='/api/cover-references':
                if not 0<length<=48*1024*1024:raise ValueError('请选择 48 MB 以内的封面图片。')
                data=self.rfile.read(length)
                if len(data)!=length:raise ValueError('参考图上传中断，请再试一次。')
                name=dict(urllib.parse.parse_qsl(u.query)).get('name','封面参考')
                return self.json(cover_refs.receive(data,name),201)
            if u.path=='/api/upload':
                q=dict(urllib.parse.parse_qsl(u.query));name=q.get('name','');ext=Path(name).suffix.lower()
                sound=q.get('kind')=='参考' and q.get('role')=='音效'
                allowed=AUDIO_EXT|VIDEO_EXT if sound or q.get('kind') in ('片头音轨','章节音轨') else VIDEO_EXT|IMAGE_EXT
                if ext not in allowed:raise ValueError('不支持这种格式。')
                if length<=0:raise ValueError('请选择非空文件。')
                if ext not in VIDEO_EXT and length>16*1024**3:raise ValueError('非视频文件最多 16 GB。')
                digest=hashlib.sha256() if self.headers.get('X-Langye-Suite-Import')=='1' else None
                source_digest=hashlib.sha256() if ext in VIDEO_EXT and digest is None else None
                with tempfile.NamedTemporaryFile(dir=DATA/'media',suffix=ext,delete=False) as take:
                    tmp=Path(take.name)
                    try:
                        left=length
                        while left:
                            part=self.rfile.read(min(1048576,left))
                            if not part:raise ValueError('文件上传中断。')
                            if digest is not None:digest.update(part)
                            if source_digest is not None:source_digest.update(part)
                            take.write(part);left-=len(part)
                    except Exception:
                        take.close();tmp.unlink(missing_ok=True);raise
                def import_media():
                    if (q.get('workspace','studio')=='studio' and q.get('kind')=='参考'
                            and ext in VIDEO_EXT and not sound and not q.get('end')):
                        from library import duration
                        q['end']=duration(tmp)
                    return add_upload(tmp,name,q.get('kind'),q.get('role',''),q.get('begin'),creator_original.upload_end(tmp,q),q.get('title',''),q.get('workspace','studio'),q.get('textUse','通用文字'))
                try:
                    if q.get('agentPreference')=='1':
                        from work_preference import add_agent
                        if digest is None or ext not in VIDEO_EXT or q.get('workspace')!='studio' or q.get('kind')!='参考':
                            raise ValueError('请选择来自 Agent 的视频效果。')
                        m=add_agent(tmp,name,digest.hexdigest(),q.get('role'))
                    else:m=suite_imports.receive(digest.hexdigest(),q,import_media) if digest is not None else import_media()
                finally:tmp.unlink(missing_ok=True)
                if q.get('kind')=='参考' and not sound:
                    import director_index
                    director_index.enqueue(m['id'],q.get('workspace','studio'))
                if ext in VIDEO_EXT and (source_digest or digest):
                    creator_original.record_origin(m['id'],(source_digest or digest).hexdigest())
                return self.json(m,201)
            if length>600000:raise ValueError('项目参数太长。')
            req=json.loads(self.rfile.read(length))
            if u.path=='/api/editor-media':
                import editor_media
                if not isinstance(req,dict):raise ValueError('请选择剪辑台素材。')
                try:return self.json(editor_media.handle(req))
                except OSError:raise ValueError('读取失败，请检查源文件和磁盘空间。') from None
            if u.path=='/api/video-presets/save':return self.json(creator_original.save_preset(req))
            if u.path=='/api/video-presets/remove':return self.json(creator_original.remove_preset(req))
            if u.path=='/api/studio-fonts':return self.json(stage_assets.save_fonts(req))
            if u.path=='/api/creator-models':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                return self.json({'models':[{'id':'gpt-6.3-astra','name':'朗叶帧动效模型标准版'}]})
            if u.path=='/api/ae-polish':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import ae_polish
                if 'creatorTuning' in req:raise ValueError('请选择朗夜帧 AI 并使用平台积分。')
                return self.json(ae_polish.handle(req))
            if u.path=='/api/material-cover':
                workspace=req.get('workspace','studio')
                if workspace not in WORKSPACE_ROLES:raise ValueError('工作区不存在。')
                m=load_media(workspace).get(req.get('id'))
                if not m or m['kind']!='素材':raise ValueError('请先选择这边的正片素材。')
                if req.get('formats','single' if 'aspect' in req else 'pair')=='pair':
                    images,sec=video_cover.material_pair(Path(m['path']),req.get('title',''),req.get('at'))
                    boundary='lyf-'+uid();payload=io.BytesIO()
                    for variant,img in images.items():
                        payload.write(('--'+boundary+'\r\nContent-Disposition: form-data; name="'+variant+'"; filename="cover-'+variant+'.jpg"\r\nContent-Type: image/jpeg\r\n\r\n').encode('ascii'))
                        img.save(payload,'JPEG',quality=95,subsampling=0);payload.write(b'\r\n')
                    payload.write(('--'+boundary+'--\r\n').encode('ascii'))
                    self.send_response(200);self.send_header('Content-Type','multipart/form-data; boundary='+boundary)
                    self.send_header('Content-Length',str(payload.tell()));self.send_header('X-Cover-Time',str(sec))
                    self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(payload.getbuffer());return
                _,_,w,h=output_dimensions(req)
                img,meta=video_cover.compose_cover(Path(m['path']),req.get('title',''),req.get('at'),(w,h))
                buffer=io.BytesIO();img.save(buffer,'JPEG',quality=95,subsampling=0)
                return self.jpeg(buffer.getvalue(),[('X-Cover-Time',meta['at'])])
            if u.path=='/api/cover-desk':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import cover_sources
                return self.json(cover_sources.handle(req))
            if u.path=='/api/job/cover':
                key=chat_task.checked_id(req.get('id'))
                form,result,movie=film_cover.finished(key);stamp=film_cover.movie_stamp(movie)
                revision=req.get('coverRevision',(result.get('cover') or {}).get('revision',0))
                form['coverReferences']=cover_refs.selection(req.get('coverReferences',(result.get('cover') or {}).get('coverReferences',form.get('coverReferences'))))
                images,cover=film_cover.design(movie,form,result,DATA/'jobs'/key,title=req.get('title'),at=req.get('at'),
                                              position=req.get('position'),variant=req.get('variant'))
                return self.json(film_cover.commit(key,images,cover,stamp,revision))
            if u.path=='/api/highlight-excerpt':
                ref=load_media('highlights').get(req.get('reference'))
                role=req.get('role')
                if not ref or ref.get('role')!='击杀秀' or role not in highlight_fx.SHARED:
                    raise ValueError('请先选击杀秀参考和效果分类。')
                begin=float(req.get('begin',0));end=float(req.get('end',ref['seconds']))
                if not 0<=begin<end<=float(ref['seconds'])+.02:raise ValueError('请检查截取的起止时间。')
                origin_info=dict(id=ref['id'],name=ref['name'],begin=begin,end=end)
                name=str(req.get('name') or (ref['name']+' · '+role))[:80]
                return self.json(add_upload(Path(ref['path']),Path(ref['path']).name,'参考',role,begin,end,name,
                                            'highlights',from_reference=origin_info),201)
            if u.path=='/api/chat-tasks' or u.path.startswith('/api/chat-tasks/'):
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新本机创作台后重试。'},403)
                if u.path=='/api/chat-tasks':
                    form=req.get('request') or {}
                    if req.get('mode')!='opencode' or form.get('aiRecipient','opencode')!='opencode' or form.get('creatorTuning') is not None:
                        return self.json({'error':'请选择朗夜帧 AI 并使用平台积分。'},403)
                    return self.json(chat_task.stage(req.get('id'),req.get('action'),req.get('request'),req.get('mode','current')),201)
                parts=u.path.strip('/').split('/')
                if len(parts)!=4:return self.json({'error':'请使用平台积分。'},403)
                key=chat_task.checked_id(parts[2])
                task=chat_task.state(key)
                if task['mode']!='opencode':
                    return self.json({'error':'旧作品可以查看，请重新提交新的制作要求。'},403)
                if parts[3]=='independent' and not task['originalFilm']:
                    import suite_points
                    suite_points.bind(req.get('ticket'))
                    return self.json(chat_task.start_independent(key,suite_points.ticket()))
                if parts[3]=='suite-claim' and task['originalFilm'] and req.get('mode')=='opencode':
                    return self.json(chat_task.claim(key,'opencode',suite=True))
                if parts[3]=='receipt' and task['originalFilm']:
                    return self.json(chat_task.receipt(key,req.get('attempt'),req.get('state'),req.get('note','')))
                return self.json({'error':'此入口仅支持平台任务。'},403)
            if u.path=='/api/smart-segments':
                project=active_recipe(req.get('project') or req);media=load_media('studio')
                return self.json(timeline.smart_segments(stylemix.match_duration(project,media),req.get('chapter'),media))
            if u.path in ('/api/segment-effects','/api/arrangement') or (u.path=='/api/generate' and req.get('engine')!='local'):
                return self.json({'error':'请从创作台的 朗夜帧 AI 入口发起。'},403)
            if u.path=='/api/preview-plan':
                workspace=req.get('workspace','studio')
                if workspace not in WORKSPACE_ROLES:raise ValueError('工作区不存在。')
                return self.json(preview_plan(req,load_media(workspace)))
            if u.path=='/api/highlight-reference':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import highlight_reference
                return self.json(highlight_reference.import_reference(req))
            if u.path=='/api/delta-ae':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import delta_plugins
                return self.json(delta_plugins.request(req))
            if u.path=='/api/delta-highlights':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import delta_highlights
                return self.json(delta_highlights.prepare(req))
            if u.path=='/api/media/rename':
                return self.json(rename_media(req.get('id'),req.get('name')))
            if u.path=='/api/media/delete':
                delete_media(req.get('id'));return self.json({'ok':True})
            if u.path=='/api/profile/rename':
                return self.json(rename_profile(req.get('id'),req.get('name')))
            if u.path=='/api/profile/delete':
                return self.json(delete_profile(req.get('id')))
            if u.path=='/api/motion-notes':
                if origin!='http://'+host or not secrets.compare_digest(self.headers.get('X-Studio-Chat',''),chat_task.CHAT_TOKEN):
                    return self.json({'error':'请刷新创作台再试。'},403)
                import motion_notes
                return self.json(motion_notes.handle(req))
            if u.path=='/api/director-project':
                import director_project
                return self.json(director_project.handle(req))
            if u.path=='/api/job/rename':
                key=str(req.get('id') or '');name=str(req.get('name') or '').strip()[:90]
                if not re.fullmatch('[0-9a-f]{32}',key) or not name:raise ValueError('请填写有效的作品名称。')
                with db() as c:
                    row=c.execute('SELECT req FROM jobs WHERE id=?',(key,)).fetchone()
                    if not row:raise ValueError('找不到该作品。')
                    saved=json.loads(row[0]);saved['name']=name
                    c.execute('UPDATE jobs SET req=? WHERE id=?',(json.dumps(saved,ensure_ascii=False),key))
                return self.json({'ok':True,'name':name})
            if u.path=='/api/job/delete':
                key=str(req.get('id') or '')
                if not re.fullmatch('[0-9a-f]{32}',key):raise ValueError('作品编号无效。')
                with CANCEL_LOCK:CANCELLED.add(key)
                with COVER_LOCK,db() as c:
                    row=c.execute('SELECT req FROM jobs WHERE id=?',(key,)).fetchone()
                    if not row:raise ValueError('找不到该作品。')
                    creator_original.stop_handoff(c,key)
                    saved=json.loads(row[0]);saved['shelved']=1
                    c.execute('UPDATE jobs SET req=? WHERE id=?',(json.dumps(saved,ensure_ascii=False),key))
                    (DATA/'exports'/(key+'.mp4')).unlink(missing_ok=True)
                    (DATA/'exports'/(key+'-cover.jpg')).unlink(missing_ok=True)
                    for variant in video_cover.COVER_SIZES:
                        video_cover.cover_path(DATA/'exports'/(key+'.mp4'),variant).unlink(missing_ok=True)
                return self.json({'ok':True})
            if u.path in ('/api/job/reveal','/api/job/play-external'):
                key=str(req.get('id') or '')
                if not re.fullmatch('[0-9a-f]{32}',key):raise ValueError('作品编号无效。')
                target=(DATA/'exports'/(key+'.mp4')).resolve()
                if not target.is_file():raise ValueError('找不到本地导出文件。')
                if u.path.endswith('/play-external'):
                    url=f'http://127.0.0.1:{PORT}/api/result/{key}'
                    browser=next((candidate for var in ('ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA') if os.environ.get(var)
                                  for tail in ('Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe')
                                  if (candidate:=Path(os.environ[var])/tail).is_file()),None)
                    if browser:subprocess.Popen([str(browser),url])
                    else:os.startfile(url)
                    return self.json({'ok':True,'url':url})
                if os.name=='nt':subprocess.Popen(['explorer','/select,',str(target)])
                return self.json({'ok':True,'path':str(target)})
            if u.path=='/api/job/cancel':
                key=str(req.get('id') or '')
                if not re.fullmatch('[0-9a-f]{32}',key):raise ValueError('任务编号无效。')
                with CANCEL_LOCK:CANCELLED.add(key)
                with db() as c:
                    row=c.execute('SELECT status FROM jobs WHERE id=?',(key,)).fetchone()
                    if not row:raise ValueError('找不到该任务。')
                    if row[0] not in (*body_review.TERMINAL,'失败','已中止'):
                        creator_original.stop_handoff(c,key)
                        c.execute("UPDATE jobs SET status='已中止',msg='已由用户中止。' WHERE id=?",(key,))
                return self.json({'ok':True})
            if u.path=='/api/job/retry':
                key=str(req.get('id') or '')
                if not re.fullmatch('[0-9a-f]{32}',key):raise ValueError('任务编号无效。')
                with db() as c:row=c.execute('SELECT req FROM jobs WHERE id=?',(key,)).fetchone()
                if not row:raise ValueError('找不到该任务。')
                saved=active_recipe(json.loads(row[0]));saved.pop('shelved',None)
                if saved.get('executor') in ('current-chat','dedicated-chat'):
                    action=saved.get('chatAction','video')
                    if action=='repair':
                        form=chat_task.read(chat_task.folder(key)/'对话任务.json')['repairForm']
                        saved=dict(form,dispatchMode=saved.get('dispatchMode','current'))
                    return self.json({'mode':'chat','action':action,'request':saved})
                new_key=uid();saved['seed']=secrets.randbits(32)
                with db() as c:c.execute('INSERT INTO jobs VALUES(?,?,?,?,?,NULL)',(new_key,time.time(),json.dumps(saved,ensure_ascii=False),'等待','已重新加入本机队列'))
                POOL.submit(run_job,saved,new_key);return self.json({'mode':'web','id':new_key},202)
            if u.path=='/api/profile':return self.json(save_profile(req.get('name'),req.get('recipe')))
            if u.path=='/api/film-resources':
                import director_index
                return self.json(director_index.register(req))
            if u.path=='/api/like':
                if req['id'] not in load_media():raise ValueError('参考不存在。')
                with db() as c:
                    if req.get('on'):c.execute('INSERT OR IGNORE INTO likes VALUES(?)',(req['id'],))
                    else:c.execute('DELETE FROM likes WHERE id=?',(req['id'],))
                return self.json(liked())
            if u.path=='/api/generate' and req.get('workspace')=='highlights':
                raise ValueError('请使用击杀秀专区的一键原创，旧的试剪入口已停用。')
            if u.path in ('/api/generate','/api/spaceport-assemble'):
                if req.get('sampleWindow') is not None:raise ValueError('请在分镜预检中通过 AI 任务制作单镜小样。')
                if u.path=='/api/spaceport-assemble':
                    req=audio_opening_request(req,load_media())
                else:
                    if req.get('operation') or req.get('engine') not in ('ai','local'):raise ValueError('请选择生成方式。')
                    req=with_profile(active_recipe(req))
                    media=load_media(req.get('workspace','studio'));req=stylemix.match_duration(req,media)
                    spec(stylemix.automatic(req),media)
                req['likesAtSubmit']=profile_likes(req.get('profileId')) if req.get('personal',True) else [];key=uid();req['seed']=secrets.randbits(32)
                with db() as c:c.execute('INSERT INTO jobs VALUES(?,?,?,?,?,NULL)',(key,time.time(),json.dumps(req,ensure_ascii=False),'等待','已加入本机队列'))
                POOL.submit(run_job,req,key);return self.json({'id':key},202)
            self.send_error(404)
        except (ValueError,KeyError,TypeError,OSError,IndexError) as e:self.json({'error':str(e)[:1000]},400)
        except Exception as e:self.json({'error':str(e)[:1000]},500)
if __name__=='__main__':
    initialize()
    # Opening the studio requests its scripts, styles, previews and UI state together.
    class CreatorServer(ThreadingHTTPServer):
        request_queue_size=64
    server=CreatorServer(('127.0.0.1',PORT),Handler)
    chat_task.initialize()
    creator_original.initialize()
    if os.environ.get("LY_DESK_ALREADY_OPEN")!="1":
        with db() as c:c.execute("""UPDATE jobs SET status='失败',msg='上次服务中断，请重新生成。'
                                     WHERE status IN ('等待','制作中') AND coalesce(json_extract(req,'$.executor'),'web') NOT IN ('current-chat','dedicated-chat')""")
        creator_original.observe_deliveries(POOL)
    server.serve_forever()
