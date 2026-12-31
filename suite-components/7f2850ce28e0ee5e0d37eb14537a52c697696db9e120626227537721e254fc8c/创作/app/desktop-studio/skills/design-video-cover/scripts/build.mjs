// Node 18+. Build one portable, offline HTML file from trusted local design code.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const base=path.dirname(fileURLToPath(import.meta.url));
const read=n=>fs.readFileSync(path.join(base,n),'utf8').replace(/^\uFEFF/,'');
const manifest=JSON.parse(read('project.json'));
const mimes={'.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.jpeg':'image/jpeg'};
const images={};
for (const [id,file] of Object.entries(manifest.images)){
  const mime=mimes[path.extname(file).toLowerCase()];
  if(!mime)throw new Error('Unsupported photo type '+file);
  images[id]='data:'+mime+';base64,'+fs.readFileSync(path.resolve(base,file)).toString('base64');
}
const target=process.argv[2]?path.resolve(process.argv[2]):path.join(base,'..','打开封面.html');
if(path.extname(target).toLowerCase()!=='.html'||target===path.join(base,'editor.html')) throw new Error('Choose a separate HTML output');
if(fs.existsSync(target)&&!fs.readFileSync(target,'utf8').startsWith('<!doctype html><!-- cover-studio -->')) throw new Error('Refusing to replace an unrelated HTML file');
const cfg={...manifest,images};
if(manifest.proofs)cfg.proofs=JSON.parse(read(manifest.proofs));
const js='const JOB='+JSON.stringify(cfg).replaceAll('<','\\u003c')+';\n'+read('studio.js')+'\n'+read('design.js')+'\n'+read('controls.js');
if(/<\/script/i.test(js))throw new Error('Unexpected script closing tag');
const html=read('editor.html').replace('/*BUNDLE*/',()=>js);
fs.writeFileSync(target,html,'utf8');
console.log(target);
