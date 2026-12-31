// Create an isolated starting point. Never modify the source photo or a prior project.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const [folder,file,first,second='',caption='']=process.argv.slice(2);
if(!folder||!file||!first)throw Error('node init.mjs new-project-dir photo.jpg "title" ["second line"] ["caption"]');
const ext=path.extname(file).toLowerCase();
if(!['.jpg','.jpeg','.png','.webp'].includes(ext)||!fs.statSync(file).isFile())throw Error('Use a JPG, PNG or WebP photo.');
const base=path.dirname(fileURLToPath(import.meta.url));
if(fs.existsSync(folder))throw Error('Choose a new project folder.');
const src=path.join(folder,'src'), art=path.join(folder,'assets'), img='original'+ext;
fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(src);fs.mkdirSync(art);
fs.copyFileSync(file,path.join(art,img));
for(const f of ['build.mjs','controls.js','editor.html','render.cjs','studio.js','design.js']){
 fs.copyFileSync(path.join(base,f),path.join(src,f));
}
const config={
 name:path.basename(path.resolve(folder)),images:{photo:'../assets/'+img},
 copy:{上句:first,下句:second,引题:caption},
 effects:{光影:1,颗粒:1},layers:['标题','照片'],
 sizes:{'4:3':[1200,900],'3:4':[900,1200]},scale:2
};
fs.writeFileSync(path.join(src,'project.json'),JSON.stringify(config,null,2)+'\n');
console.log('Edit',src,'/project.json and design.js, then run node',path.join(src,'build.mjs'));
