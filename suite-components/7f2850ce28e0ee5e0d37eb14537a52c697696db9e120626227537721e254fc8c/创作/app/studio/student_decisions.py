"""Resume a native planning, cover or repair job under a single platform order."""
import json
import os
from pathlib import Path
import sys
import time

import chat_task as jobs
from chat_decisions import atomic_json, check
from suite_points import Job


def run(key, attempt):
    root = jobs.folder(key)
    manifest = jobs.read(root/'对话任务.json')
    if manifest.get('dispatchMode') != 'opencode' or manifest.get('originalFilm'):
        raise ValueError('请从创作台重新提交任务。')

    def cancelled():
        with jobs.lib.db() as db:
            row = db.execute("""SELECT j.status, h.attempt, json_extract(j.req,'$.shelved')
                                FROM jobs j JOIN chat_handoffs h ON h.id=j.id WHERE j.id=?""",(key,)).fetchone()
        return not row or row[0]=='已中止' or row[1]!=attempt or bool(row[2])

    def update(note, state='sent', failed=False):
        with jobs.lib.db() as db:
            count = db.execute("""UPDATE chat_handoffs SET note=?,delivery=?,updated=?
                               WHERE id=? AND attempt=? AND mode='opencode'""",
                               (note[:550],state,time.time(),key,attempt)).rowcount
            if failed and count:
                db.execute("""UPDATE jobs SET status='待重试',msg=? WHERE id=?
                           AND status NOT IN ('已完成','待返修','待复看','已中止')""",(note[:550],key))

    with jobs.execution_lock(root/'dedicated.lock'):
        if cancelled():
            return
        job = Job(os.environ.pop("LANGYE_APPROVED_TASK", ""), manifest["action"], cancelled)
        try:
            job.open()
            update("朗夜帧 AI 已接收任务。")
            tries = {}
            while True:
                if cancelled():
                    raise InterruptedError('已停止。')
                reply = jobs.run(key, worker_attempt=attempt)
                if reply["state"] in jobs.body_review.TERMINAL:
                    job.finish_movie(reply.get("mp4"))
                    job.close(reply["state"] == "已完成")
                    update(reply["state"]+"，结果已回到创作台。"+job.message)
                    return
                if reply["state"] != "需要当前对话编排":
                    raise ValueError(reply.get("error") or "请检查素材和制作要求。")
                target = Path(reply["answerFile"])
                tries[target] = tries.get(target,0)+1
                if tries[target] > 3:
                    raise ValueError("编排仍未通过校验，请检查任务详情。")
                prompt = Path(reply["promptFile"]).read_text("utf8")
                schema = jobs.read(reply["schemaFile"])
                if reply.get('error'):
                    prompt += "\n请修正上轮错误。"+str(reply['error'])[:500]
                update("正在处理"+jobs.ACTIONS[manifest["action"]]+"，共用本次积分订单。")
                raw = job.turn(prompt,reply["images"],schema)
                try:
                    answer = json.loads(raw)
                    check(schema, answer)
                    if cancelled():
                        raise InterruptedError('已停止。')
                    atomic_json(target, answer)
                except ValueError as exc:
                    if tries[target] >= 3:
                        raise ValueError("平台返回的编排未通过检查。"+str(exc)[:180]) from exc
        except Exception as exc:
            job.close(False)
            if not cancelled():
                update((str(exc)[:340] or "本次任务中断。")+job.message,"not_sent",True)
        finally:
            job.close(False)


if __name__ == "__main__":
    run(jobs.checked_id(sys.argv[1]),sys.argv[2])
