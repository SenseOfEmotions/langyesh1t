import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,link,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';

const run=promisify(execFile);
const here=path.dirname(fileURLToPath(import.meta.url));
const binary=path.join(here,'runtime','whisper-cli.exe');
const model=process.env.LANGYE_WHISPER_MODEL || path.join(here,'runtime','ggml-base-q5_1.bin');
const ps=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const extensions=new Set(['wav','mp3','m4a','aac','ogg','flac','mp4','mov','m4v','webm','mkv','ts','avi']);
let recognizing=false;

export function speechConfig(){
  const tts=process.platform==='win32' && existsSync(ps);
  const asr=process.platform==='win32' && process.arch==='x64' && existsSync(binary) && existsSync(model);
  return {tts,asr,ttsReason:tts?'使用 Windows 已安装的中文语音包':'此版本的配音需要 Windows',
    asrReason:asr?'本机 Whisper 中文转写':'需要 Windows x64 及完整 runtime 目录'};
}

async function scratch(fn){
  const dir=await mkdtemp(path.join(os.tmpdir(),'langyezhen-voice-'));
  try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})}
}

export async function synthesize(text,rate=0){
  if(!speechConfig().tts)throw Error('本机中文配音需要 Windows。');
  if(typeof text!=='string' || !text.trim() || text.length>3000)throw Error('请输入 1–3000 字配音稿。');
  const speed=Number(rate);
  if(!Number.isInteger(speed)||speed< -6||speed>6)throw Error('配音语速应为 -6 到 6 的整数。');
  return scratch(async dir=>{
    await writeFile(path.join(dir,'script.txt'),text.trim(),'utf8');
    try{
      await run(ps,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(here,'speech-voice.ps1'),'-TaskDir',dir,'-Rate',String(speed)],{windowsHide:true,timeout:180000,maxBuffer:256*1024});
    }catch(err){
      if(String(err.stderr).includes('NO_CHINESE_VOICE'))throw Error('请在 Windows 语言和语音设置中安装中文语音包，再生成配音。');
      throw Error(err.killed?'配音生成超时，请缩短文稿。':'Windows 配音失败，请检查中文语音包或脚本执行设置。');
    }
    return readFile(path.join(dir,'voice.wav'));
  });
}

export async function transcribe(input,ext='',range){
  if(!speechConfig().asr)throw Error('离线转写需要完整的 Windows x64 语音运行包。');
  if(recognizing)throw Error('正在转写其他素材，请等待本次完成。');
  const suffix=String(ext || (typeof input==='string'?path.extname(input):'')).replace(/^\./,'').toLowerCase();
  if(!extensions.has(suffix))throw Error('转写支持常见音频或含音轨的视频。');
  if(!Buffer.isBuffer(input) && (typeof input!=='string'||!path.isAbsolute(input)))throw Error('请选择本机音频或视频文件。');
  if(range&&(!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end<=range.start||range.end-range.start>1800))throw Error('请选择 30 分钟以内的有效语音区间。');
  recognizing=true;
  try{return await scratch(async dir=>{
    const source=Buffer.isBuffer(input)?path.join(dir,'input.'+suffix):input;
    const length=Buffer.isBuffer(input)?input.length:(await stat(source)).size;
    if(!length||(!range&&length>240*1024*1024))throw Error('单个转写文件请控制在 240 MiB 以内。');
    if(Buffer.isBuffer(input))await writeFile(source,input);
    const wav=path.join(dir,'decoded.wav'),prefix=path.join(dir,'result');
    try{
      await run(process.execPath,[path.join(here,'speech-decode.cjs'),source,wav,suffix,...(range?[String(range.end-range.start),String(range.start)]:[])],{windowsHide:true,timeout:180000,maxBuffer:128*1024});
    }catch(err){
      if(String(err.stderr).includes('30 分钟'))throw Error('音轨超过 30 分钟，请先截取片段。');
      if(String(err.stderr).includes('NO_AUDIO_STREAM'))throw Error('此素材没有音轨。');
      if(String(err.stderr).includes('SILENT_AUDIO'))throw Error('音轨为空白或接近静音，请选择带有人声的素材。');
      throw Error(err.killed?'解码超时，请缩短素材。':'未找到可解码的音轨，请尝试 WAV、MP3 或带声音的 MP4。');
    }
    try{
      // This native build accepts narrow file names. Relative ASCII names work on Chinese Windows paths.
      const localModel=path.join(dir,'model.bin');
      try{await link(model,localModel)}catch{await copyFile(model,localModel)}
      await run(binary,['-m','model.bin','-f','decoded.wav','-l','zh','-t',String(Math.min(8,os.availableParallelism())),'-ng','-sns',...(range?['-ml','22']:[]),'-oj','-of','result'],{cwd:dir,windowsHide:true,timeout:900000,maxBuffer:8*1024*1024});
    }catch(err){throw Error(err.killed?'本机识别超时，请选取更短的片段。':'本机 Whisper 运行失败，请检查 runtime 文件和 CPU 支持。')}
    const json=JSON.parse(await readFile(prefix+'.json','utf8'));
    const segments=(json.transcription || []).map(s=>({start:s.offsets.from/1000,end:s.offsets.to/1000,text:s.text.trim()})).filter(s=>Number.isFinite(s.start)&&s.end>s.start&&s.text);
    if(!segments.length)throw Error('未识别到可用的中文语音。');
    return {text:segments.map(s=>s.text).join('\n'),segments};
  })}finally{recognizing=false}
}

