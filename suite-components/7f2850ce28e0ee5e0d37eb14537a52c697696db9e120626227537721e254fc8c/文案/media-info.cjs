const path = require("node:path");
const [studio, source] = process.argv.slice(2);
const {engine, mountFile} = require(path.join(studio, "media-engine.cjs"));
(async () => {
  const ff = await engine();
  const name = "input" + path.extname(source).toLowerCase();
  const close = mountFile(ff, name, source);
  let duration = 0, audio = false, video = false;
  let lastTime = 0;
  try {
    ff.setLogger(({message}) => {
      const match = message.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (match) duration = Number(match[1])*3600 + Number(match[2])*60 + Number(match[3]);
      const position = message.match(/\btime=\s*(\d+):(\d+):([\d.]+)/);
      if (position) lastTime = Math.max(lastTime,Number(position[1])*3600 + Number(position[2])*60 + Number(position[3]));
      if (/Stream #.*Audio:/.test(message)) audio = true;
      if (/Stream #.*Video:/.test(message)) video = true;
    });
    ff.exec("-hide_banner","-protocol_whitelist","file,pipe","-format_whitelist","mov,matroska,webm,mpegts,avi,mp3,wav,ogg,flac,aac","-i",name);
    if (!duration && (audio || video)) {
      ff.reset();
      ff.exec("-hide_banner","-protocol_whitelist","file,pipe","-format_whitelist","mov,matroska,webm,mpegts,avi,mp3,wav,ogg,flac,aac","-i",name,"-map","0:a?","-map","0:v?","-c","copy","-f","null","-");
      duration = lastTime;
    }
    process.stdout.write(JSON.stringify({duration,audio,video}));
  } finally { close(); }
})().catch(() => { process.exitCode = 1; });
