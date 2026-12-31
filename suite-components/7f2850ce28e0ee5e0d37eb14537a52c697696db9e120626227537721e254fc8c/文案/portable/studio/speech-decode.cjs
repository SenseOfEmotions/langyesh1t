/* Decode only the audio track with the same FFmpeg core shipped for basic preview. */
const fs = require('node:fs/promises');
const path = require('node:path');
const {engine,mountFile} = require('./media-engine.cjs');

async function main() {
  const [input, output, extension, maxSeconds='1801', start='0'] = process.argv.slice(2);
  const ff = await engine();
  const name = 'source.' + extension;
  const close = mountFile(ff,name,input);
  let noStream=false;ff.setLogger(({message})=>{if(/matches no streams|does not contain any stream/.test(message))noStream=true});
  ff.exec('-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist',
    'mov,matroska,webm,mp3,wav,ogg,flac,aac,mpegts,avi', '-ss',start,'-i', name, '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-t', maxSeconds, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', 'voice.wav');
  close();
  if (ff.ret !== 0) throw Error(noStream?'NO_AUDIO_STREAM':'无法解码音轨');
  const wav = ff.FS.readFile('voice.wav');
  if (wav.length <= 80) throw Error('没有可用的音频');
  if (wav.length > 1800 * 32000 + 1024) throw Error('音轨超过 30 分钟，请先截取片段。');
  // A silent track can otherwise make an ASR model hallucinate entire sentences.
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let voiced = 0;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const size = view.getUint32(pos + 4, true);
    const start = pos + 8, end = Math.min(wav.length, start + size);
    if (view.getUint32(pos) === 0x64617461) {
      for (let sample = start; sample + 2 <= end && voiced < 160; sample += 2) {
        if (Math.abs(view.getInt16(sample, true)) > 32) voiced++;
      }
      break;
    }
    pos = start + size + (size % 2);
  }
  if (voiced < 160) throw Error('SILENT_AUDIO');
  await fs.writeFile(output, wav);
}
main().catch(error => { process.stderr.write(error.message); process.exitCode = 1; });

