import {readFileSync} from 'node:fs';
import {crc32, inflateRawSync} from 'node:zlib';

const index = JSON.parse(readFileSync(new URL('./web-asset-index.json', import.meta.url), 'utf8'));
const sounds = new Map(index.filter(row => row.transport === 'kenney-pack').map(row => [row.id, row]));
const archives = new Map([
  ['Interface Sounds', 'kenney_interfaceSounds.zip'],
  ['Casino Audio', 'kenney_casino-audio.zip'],
  ['Digital Audio', 'Digital_SFX_Set.zip'],
  ['Music Jingles', 'jingleSounds_Kenney.zip']
]);
const archiveLimit = 8 * 1024 * 1024;
const soundLimit = 4 * 1024 * 1024;

export async function listMedia() {
  return index.map(row => ({
    ...row,
    source: row.source || row.media,
    thumbnail: row.thumbnail || (row.kind === 'image' ? row.media : undefined),
    ext: row.ext || (row.media ? new URL(row.media).pathname.split('.').at(-1).toLowerCase() : undefined)
  }));
}

// Only the publisher's four known classic ZIP archives are supported. No file is written to disk.
function unpackSound(zip, member) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > zip.length) throw Error('音效包缺少 ZIP 目录');
  const count = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (offset + 46 > eocd || zip.readUInt32LE(offset) !== 0x02014b50) throw Error('音效包目录损坏');
    const nameLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name === member) {
      const method = zip.readUInt16LE(offset + 10);
      const checksum = zip.readUInt32LE(offset + 16);
      const size = zip.readUInt32LE(offset + 20);
      const decodedSize = zip.readUInt32LE(offset + 24);
      const local = zip.readUInt32LE(offset + 42);
      if (decodedSize > soundLimit || local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) {
        throw Error('音效文件头损坏或文件过大');
      }
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + size > zip.length || ![0, 8].includes(method)) throw Error('音效压缩格式异常');
      const compressed = zip.subarray(start, start + size);
      const audio = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, {maxOutputLength: soundLimit});
      if (audio.length !== decodedSize || crc32(audio) !== checksum) throw Error('音效文件校验失败');
      return audio;
    }
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  throw Error('作者已变更音效包中的文件，可到来源页查看');
}

export function soundArchive(row){
  const filename=archives.get(sounds.get(row.id)?.collection);
  if(!filename)throw Error('没有找到原始素材包');
  return 'https://opengameart.org/sites/default/files/'+filename;
}
export async function readKenneySound(row, {signal} = {}) {
  const sound = sounds.get(row.id);
  if (!sound) throw Error('未知的音效条目');
  const filename = archives.get(sound.collection);
  if (!filename) throw Error('未知的音效包');
  const url = 'https://opengameart.org/sites/default/files/' + filename;
  const timeout = AbortSignal.timeout(30000);
  const response = await fetch(url, {signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error'});
  if (!response.ok || Number(response.headers.get('content-length')) > archiveLimit) {
    await response.body?.cancel();
    throw Error('作者的音效包暂时无法获取');
  }
  const pieces = [];
  let size = 0;
  for await (const piece of response.body) {
    size += piece.length;
    if (size > archiveLimit) throw Error('音效包超过大小限制');
    pieces.push(piece);
  }
  return unpackSound(Buffer.concat(pieces, size), sound.member);
}
