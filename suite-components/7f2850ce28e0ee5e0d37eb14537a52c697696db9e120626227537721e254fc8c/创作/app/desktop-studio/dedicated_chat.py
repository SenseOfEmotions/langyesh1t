"""Run one studio job in a separate, persistent Codex chat over the local app-server protocol."""
import json
from pathlib import Path
from queue import Empty, Queue
import re
import subprocess
import sys
import sys
import threading
import time

from ai_clients import LocalAI, NAMES
import chat_task as jobs
from chat_decisions import atomic_json, check
from smart_edit import cli_path


class AppSession:
    def __init__(self,cancelled=lambda:False,command=None):
        self.cancelled=cancelled;self.serial=0;self.buffer=[];self.queue=Queue()
        self.process=subprocess.Popen(command or [cli_path(),'app-server','--listen','stdio://'],
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,encoding='utf8',errors='replace',
                cwd=jobs.lib.ROOT,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        threading.Thread(target=self._read,daemon=True).start()

    def _read(self):
        try:
            for line in self.process.stdout:
                try:msg=json.loads(line)
                except ValueError:continue
                # Completions carry the full message; omit high-frequency token deltas.
                if isinstance(msg,dict) and ('id' in msg or msg.get('method') in ('item/completed','turn/completed')):
                    self.queue.put(msg)
        finally:self.queue.put(None)

    def write(self,msg):
        self.process.stdin.write(json.dumps(msg,ensure_ascii=False)+'\n');self.process.stdin.flush()

    def next_event(self,deadline):
        while time.monotonic()<deadline:
            if self.cancelled():raise InterruptedError('独立任务已中止。')
            try:msg=self.queue.get(timeout=1)
            except Empty:continue
            if msg is None:raise RuntimeError('本机 Codex 连接已关闭。')
            if 'id' in msg and 'method' in msg:
                # The renderer owns local execution. The agent only supplies editorial decisions.
                self.write({'id':msg['id'],'error':{'code':-32601,'message':'No interactive client action is available for this decision.'}})
                continue
            return msg
        raise TimeoutError('等待本机 Codex 回执超时。')

    def call(self,method,params):
        self.serial+=1;key=self.serial;self.write(dict(id=key,method=method,params=params));deadline=time.monotonic()+90
        while True:
            msg=self.next_event(deadline)
            if msg.get('id')==key:
                if 'error' in msg:raise RuntimeError(str(msg['error'].get('message') or 'Codex 请求失败')[:550])
                return msg.get('result',{})
            if 'method' in msg:self.buffer.append(msg)

    def initialize(self):
        self.call('initialize',{'clientInfo':{'name':'langye_studio','title':'朗夜帧创作台','version':'1'}})
        self.write({'method':'initialized','params':{}})

    def open_chat(self,existing=None):
        self.initialize()
        base={'cwd':str(jobs.lib.ROOT),'sandbox':'read-only'}
        if existing:result=self.call('thread/resume',dict(base,threadId=existing))
        else:result=self.call('thread/start',dict(base,ephemeral=False,developerInstructions='你负责朗夜帧任务的剪辑判断及最终交付说明。本机渲染器处理素材与文件，依据每次提供的画面和任务数据作答。'))
        key=result['thread']['id']
        if not re.fullmatch(r'[a-fA-F0-9-]{36}',key):raise ValueError('Codex 没有返回有效的聊天编号。')
        return key

    def turn(self,thread,prompt,images,fields,on_start):
        content=[{'type':'text','text':prompt},*[{'type':'localImage','path':str(p)} for p in images]]
        params=dict(threadId=thread,input=content)
        if fields:params['outputSchema']=fields
        turn=self.call('turn/start',params)['turn']['id'];on_start()
        deadline=time.monotonic()+900;answer=''
        while True:
            msg=self.buffer.pop(0) if self.buffer else self.next_event(deadline)
            method=msg.get('method');event=msg.get('params',{})
            if event.get('threadId')!=thread:continue
            if method=='item/completed' and event.get('turnId')==turn:
                item=event.get('item',{})
                if item.get('type')=='agentMessage' and item.get('phase')!='commentary':answer=item.get('text','') or answer
            elif method=='turn/completed' and event.get('turn',{}).get('id')==turn:
                end=event['turn']
                if end.get('status')!='completed':
                    raise RuntimeError((end.get('error') or {}).get('message') or '独立聊天执行中断。')
                if not answer:
                    answer=next((x.get('text','') for x in reversed(end.get('items',[])) if x.get('type')=='agentMessage'),'')
                return answer

    def close(self):
        try:self.process.stdin.close()
        except OSError:pass
        try:self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            try:self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:self.process.kill();self.process.wait()
        self.process.stdout.close()


def mark(key,attempt,note,delivery=None,thread=None):
    with jobs.lib.db() as c:
        n=c.execute("""UPDATE chat_handoffs SET note=?,delivery=coalesce(?,delivery),thread_id=coalesce(?,thread_id),updated=?
                       WHERE id=? AND attempt=?""",(note[:550],delivery,thread,time.time(),key,attempt))
        if not n.rowcount:raise InterruptedError('这次派发已结束。')


def run(key,attempt,session_factory=AppSession):
    root=jobs.folder(key);manifest=jobs.read(root/'对话任务.json')
    with jobs.execution_lock(root/'dedicated.lock'):
        state=jobs.state(key)
        with jobs.lib.db() as c:
            row=c.execute("SELECT attempt FROM chat_handoffs WHERE id=?",(key,)).fetchone()
        if not row or row[0]!=attempt:return
        mode=state['mode'];external=mode in NAMES;provider=NAMES.get(mode,'GPT（Codex）')
        session=None;thread=state.get('threadId');ack=False
        def cancelled():
            with jobs.lib.db() as c:
                row=c.execute("SELECT j.status,h.attempt,json_extract(j.req,'$.shelved') FROM jobs j JOIN chat_handoffs h ON h.id=j.id WHERE j.id=?",(key,)).fetchone()
            return not row or row[0]=='已中止' or row[1]!=attempt or bool(row[2])
        def started():
            nonlocal ack
            ack=True;mark(key,attempt,provider+' 已接收任务。','sent',thread)
        try:
            if cancelled():return
            name=manifest['request'].get('name') or jobs.ACTIONS[manifest['action']]
            heading='朗夜帧 · '+name[:60]
            description='执行朗夜帧创作台的「'+jobs.ACTIONS[manifest['action']]+'」，作品「'+name+'」。本机渲染器负责制作。\n'
            if external:
                client=LocalAI(mode,root,cancelled)
            else:
                session=session_factory(cancelled);thread=session.open_chat(thread)
                mark(key,attempt,'已创建或连接独立聊天，正在准备任务。',thread=thread)
                try:session.call('thread/name/set',dict(threadId=thread,name=heading))
                except RuntimeError:pass
            attempts={}
            while True:
                if cancelled():raise InterruptedError('独立任务已中止。')
                reply=jobs.run(key,worker_attempt=attempt)
                if reply['state']=='已中止':raise InterruptedError('独立任务已中止。')
                if reply['state'] in jobs.body_review.TERMINAL:break
                decision=reply if reply['state']=='需要当前对话编排' else None
                if not decision:raise RuntimeError(reply.get('error','本机未能完成任务。'))
                answer_path=Path(decision['answerFile']);attempts[answer_path]=attempts.get(answer_path,0)+1
                if attempts[answer_path]>3:raise RuntimeError('编排答复仍有错误，可打开独立聊天查看并继续。')
                prompt=Path(decision['promptFile']).read_text('utf8');schema=jobs.read(decision['schemaFile'])
                problem=decision.get('error') or reply.get('error')
                if problem:prompt+='\n请修正上次的编排错误：'+str(problem)[:600]
                if external:
                    text=client.turn(description+prompt,decision['images'],schema)
                    if not ack:started()
                else:
                    text=session.turn(thread,(description if not ack else '')+prompt,decision['images'],schema,started)
                try:
                    value=json.loads(text);check(schema,value);atomic_json(answer_path,value)
                except ValueError as exc:
                    if attempts[answer_path]>=3:raise RuntimeError('独立聊天的编排结果无效：'+str(exc)) from exc
                    continue
            if external:
                mark(key,attempt,provider+' 版'+reply['state']+'，结果已写回创作台。','sent')
                return
            paths={k:reply[k] for k in ('mp4','covers','cover') if k in reply}
            summary=('本机已完成并核验以下交付，请用中文给出可点击的成品链接。\n'+json.dumps(paths,ensure_ascii=False) if paths
                     else '本机已把决定写回创作台，请简短说明结果：\n'+json.dumps(reply['result'],ensure_ascii=False)[:3500])
            if manifest.get('workspace')=='highlights' and manifest['action']=='video' and paths:
                summary=('成片已导出。按击杀秀制作标准复核实际交付，重点对回游戏结果、切点前后一秒、准星和声音。'
                         '按实际核验范围说明结果并给出成品链接。选段依据见对话结果。\n'+json.dumps(paths,ensure_ascii=False))
            if reply['state']!='已完成' or manifest['action']=='repair':
                result=reply['result']
                summary='审片结果为'+reply['state']+'。给出预览链接。逐条说明复验结论、原版与新版秒数和仍需修改的地方，未定位时明说。\n'+json.dumps(
                    dict(paths=paths,items=(result.get('repairReview') or {}).get('items',[]),findings=jobs.repair_review.findings(result),
                         stopReason=(result.get('repairReview') or {}).get('stopReason',''),rounds=len((result.get('repairReview') or {}).get('rounds',[]))),ensure_ascii=False)
            session.turn(thread,(description if not ack else '')+summary,[],None,started)
            try:session.call('thread/name/set',dict(threadId=thread,name=heading))
            except RuntimeError:pass
            mark(key,attempt,reply['state']+'，结果已回到创作台和独立聊天。','sent',thread)
        except (Exception,KeyboardInterrupt) as exc:
            if cancelled():return
            note=str(exc)[:450] or '独立任务中断。';completed=jobs.state(key)['status'] in jobs.body_review.TERMINAL
            mark(key,attempt,('成品已保存，独立聊天回执异常。' if completed else '独立任务未完成。')+note,
                 'sent' if completed and ack else 'paused' if thread or ack else 'not_sent',thread)
            if not completed:
                with jobs.lib.db() as c:c.execute("UPDATE jobs SET status='待重试',msg=? WHERE id=? AND status NOT IN ('已完成','待返修','待复看','已中止')",(note,key))
        finally:
            if session:session.close()


if __name__=='__main__':
    run(jobs.checked_id(sys.argv[1]),sys.argv[2])
