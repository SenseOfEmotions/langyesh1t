"use strict";
let shelfPath=[],shelfDialog=null;
const groupModes=["kind","category","author"];
const defaultGroup=localStorage.getItem("copydesk-library-group");
$("libraryGroup").value=groupModes.includes(defaultGroup)?defaultGroup:"kind";
$("libraryGroup").addEventListener("change",()=>localStorage.setItem("copydesk-library-group",$("libraryGroup").value));
function setShelfLocation(parts){
 let decoded=[];
 try{decoded=parts.map(decodeURIComponent);}catch{}
 const next=decoded[0]==="f"&&/^[a-f0-9]{32}$/.test(decoded[1]||"")?decoded.slice(0,2):
  decoded[0]==="g"&&groupModes.includes(decoded[1])&&decoded[2]?decoded.slice(0,4):[];
 if(JSON.stringify(next)!==JSON.stringify(shelfPath)){
  libraryPage=1;$("search").value="";$("filterCat").value="";$("filterOwner").value="";
 }
 shelfPath=next;
}
function shelfRoute(){return shelfPath.map(encodeURIComponent).join("/");}
function browseShelf(parts){setView(["library",...parts.map(encodeURIComponent)].join("/"));}
function pathBar(root,items){
 root.replaceChildren();
 for(const [i,item] of items.entries()){
  if(i)root.append(el("span","›","path-sep"));
  root.append(item.open?labelButton(item.name,item.open,"path-link"):el("strong",item.name,"path-current"));
 }
}
function folderTile(name,subtitle,open,badge){
 const btn=document.createElement("button");btn.type="button";btn.className="folder-tile";
 const text=el("span","","folder-tile-text");text.append(el("strong",name),el("small",subtitle));
 btn.append(badge||nativeIcon("\uE8B7","folder-glyph"),text,el("span","›","folder-chevron"));btn.setAttribute("aria-label","打开 "+name);btn.onclick=open;
 return btn;
}
function folderSection(root,label,tiles){
 if(!tiles.length)return;
 if(label)root.append(el("h3",label,"folder-section-title"));
 const grid=el("div","","folder-grid");grid.append(...tiles);root.append(grid);
}
function shelfTrail(id,byId){
 const trail=[],seen=new Set();
 while(id&&byId.has(id)&&!seen.has(id)){seen.add(id);const f=byId.get(id);trail.unshift(f);id=f.parent;}
 return trail;
}
function groupName(note,mode){return mode==="author"?notePerson(note):note[mode]||"未分类";}
// Each search field owns its request so a slower response cannot replace a newer query.
function passageSearch(redraw,includeAssets=false){
 let query=null,timer=0,version=0,result;
 function reset(){query=null;version++;clearTimeout(timer);}
 function find(value){
  if(query===value)return result;
  reset();query=value;
  const request=version;
  result={hits:{},pending:Boolean(value),error:""};
  if(value)timer=setTimeout(async()=>{
   try{
    const hits=await api("library/search?"+new URLSearchParams({q:value,...(includeAssets?{assets:"1"}:{})}));
    if(request!==version)return;
    result={hits,pending:false,error:""};
   }catch(e){if(request!==version)return;result={hits:{},pending:false,error:e.message};}
   redraw();
  },160);
  return result;
 }
 return {find,reset};
}
const librarySearch=passageSearch(showLibrary);
const pickerSearch=passageSearch(drawPicker,true);
function showLibrary(){
 if(!state)return;
 const tree=state.shelves||{folders:[],files:{}},byId=new Map(tree.folders.map(f=>[f.id,f]));
 const validId=id=>byId.has(id)?id:"";
 const folderId=validId(shelfPath[0]==="f"?shelfPath[1]:""),folder=byId.get(folderId);
 if(shelfPath[0]==="f"&&!folder){browseShelf([]);return;}
 const virtual=shelfPath[0]==="g",root=!folder&&!virtual;
 const [mode,label,person]=shelfPath.slice(1),group=$("libraryGroup").value;
 const text=$("search").value.trim(),cat=$("filterCat").value,kind=$("filterOwner").value;
 const filtering=Boolean(text||cat||kind),folderRoot=$("shelfFolders");folderRoot.replaceChildren();
 const crumbs=[{name:root?"全部文件夹":"文案库",open:root?null:()=>browseShelf([])}];
 if(folder)for(const f of shelfTrail(folder.id,byId))crumbs.push({name:f.name,open:f.id===folder.id?null:()=>browseShelf(["f",f.id])});
 if(virtual){crumbs.push({name:label,open:person?()=>browseShelf(["g",mode,label]):null});if(person)crumbs.push({name:person});}
 pathBar($("shelfCrumbs"),crumbs);
 $("editShelf").hidden=!folder;$("libraryGroup").hidden=!root;$("newShelf").textContent=folder?"新建子文件夹":"新建文件夹";
 const valid=state.notes.filter(n=>(!cat||n.category===cat)&&(!kind||n.kind===kind));
 const placed=n=>validId(tree.files[n.id]),branch=(n,id)=>shelfTrail(placed(n),byId).some(f=>f.id===id);
 const passages=librarySearch.find(text);
 const match=n=>searchable([n.title,n.source,n.category,notePerson(n)],text)||Object.hasOwn(passages.hits,n.id);
 let rows=[],listing=true;
 if(root||folder){
  const parent=folder?.id||"";
  const children=tree.folders.filter(f=>f.parent===parent).sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
  const tiles=children.flatMap(f=>{
   const docs=valid.filter(n=>branch(n,f.id));
   if(filtering&&!docs.some(match)&&!(text&&searchable([f.name],text)))return [];
   const nested=tree.folders.filter(y=>y.parent===f.id).length;
   return [folderTile(f.name,docs.length+" 篇"+(nested?" · "+nested+" 个子文件夹":""),()=>browseShelf(["f",f.id]))];
  });
  folderSection(folderRoot,root&&tiles.length?"我的文件夹":"",tiles);
 }
 function automatic(notes,dimension,open){
  const counts=new Map();
  for(const n of notes){const key=groupName(n,dimension);counts.set(key,(counts.get(key)||0)+1);}
  const kinds=["本人作品","同行参考","创作草稿","待确认"];
  const rank=k=>kinds.includes(k)?kinds.indexOf(k):kinds.length;
  const groups=[...counts].sort(([a],[b])=>(dimension==="kind"?rank(a)-rank(b):0)||a.localeCompare(b,"zh-CN"));
  folderSection(folderRoot,root?"自动分类":"",groups.map(([key,size])=>folderTile(key,size+" 篇",()=>open(key))));
 }
 if(root&&!filtering){automatic(valid.filter(n=>!placed(n)),group,key=>browseShelf(["g",group,key]));listing=false;}
 else if(root){rows=valid.filter(match);}
 else if(folder){rows=valid.filter(n=>(filtering?branch(n,folderId):placed(n)===folderId)&&match(n));}
 else{
  rows=valid.filter(n=>!placed(n)&&groupName(n,mode)===label&&(!person||notePerson(n)===person)&&match(n));
  if(mode==="kind"&&!person&&!filtering){automatic(rows,"author",key=>browseShelf(["g",mode,label,key]));listing=false;}
 }
 const total=root?state.notes.length:folder?state.notes.filter(n=>branch(n,folder.id)).length:rows.length;
 $("libraryCount").textContent=passages.pending?"正在查找正文…":passages.error?"正文搜索失败 · "+passages.error:filtering?"找到 "+rows.length+" 篇文案":"共 "+total+" 篇文案";
 const result=pageSlice(rows,libraryPage);libraryPage=result.page;
 const showRows=listing&&(rows.length||!folderRoot.childElementCount);
 $("catalog").hidden=!showRows;
 if(showRows)list($("catalog"),result.items.map(n=>studyRow(n,passages.hits[n.id])),passages.pending?"正在查找…":passages.error?"可以重新输入搜索词再试。":filtering?"没有匹配的文案。":"文件夹里还没有文案。在文案库勾选作品后，点「移动到文件夹」。");
 else $("catalog").replaceChildren();
 if(!listing&&!folderRoot.childElementCount)folderRoot.append(el("p",state.notes.length?"这个分类下还没有文案。":"文案库还是空的。录入第一篇文案后，会自动归入文件夹。","empty"));
 pageControls($("libraryPager"),listing?result:{pages:1},p=>{libraryPage=p;showLibrary();});
 updateSelection();
}
function openShelfDialog(action,ids=[]){
 const tree=state.shelves,byId=new Map(tree.folders.map(f=>[f.id,f]));
 const folder=shelfPath[0]==="f"?byId.get(shelfPath[1]):null;
 shelfDialog={action,ids,id:folder?.id||"",rev:tree.rev};
 $("shelfDlgTitle").textContent=action==="assign"?"移动 "+ids.length+" 篇文案":action==="edit"?"管理文件夹":"新建文件夹";
 $("shelfName").value=action==="edit"?folder.name:"";
 $("shelfParentCaption").textContent=action==="assign"?"移到":"所在位置";
 const select=$("shelfParent");select.replaceChildren(new Option(action==="assign"?"恢复自动分类":"文案库（顶层）",""));
 const options=tree.folders.map(f=>({f,trail:shelfTrail(f.id,byId)})).filter(x=>action!=="edit"||!x.trail.some(f=>f.id===folder.id))
  .map(x=>({label:x.trail.map(f=>f.name).join(" / "),id:x.f.id})).sort((a,b)=>a.label.localeCompare(b.label,"zh-CN"));
 for(const opt of options)select.add(new Option(opt.label,opt.id));
 if(action==="assign")select.add(new Option("＋ 新建顶层文件夹","@new"));
 select.value=action==="edit"?folder.parent:action==="create"?(folder?.id||""):options.length?options[0].id:"@new";
 const toggle=()=>{$("shelfNameLabel").hidden=action==="assign"&&select.value!=="@new";$("shelfName").required=!$("shelfNameLabel").hidden;};
 select.onchange=toggle;toggle();$("shelfError").textContent="";$("shelfSubmit").textContent=action==="assign"?"确认移动":"保存";
 $("shelfRemove").hidden=action!=="edit"||tree.folders.some(f=>f.parent===folder?.id)||state.notes.some(n=>tree.files[n.id]===folder?.id);
 $("shelfDlg").showModal();($("shelfNameLabel").hidden?select:$("shelfName")).focus();
}
async function saveShelf(action){
 const dlg=shelfDialog,oldParent=state.shelves.folders.find(f=>f.id===dlg.id)?.parent||"";
 const dest=$("shelfParent").value,body={action,rev:dlg.rev,id:dlg.id,parent:dest==="@new"?"":dest};
 if(action==="assign"){body.notes=dlg.ids;if(dest==="@new")body.newName=$("shelfName").value;}
 else body.name=$("shelfName").value;
 $("shelfSubmit").disabled=$("shelfRemove").disabled=true;
 try{
  const result=await api("shelves",body);state.shelves=result;$("shelfDlg").close();
  if(action==="assign"){for(const id of dlg.ids)selectedRefs.delete(id);showLibrary();toast("文案已移动");}
  else if(action==="create")browseShelf(["f",result.changed]);
  else if(action==="delete")browseShelf(oldParent?["f",oldParent]:[]);
  else showLibrary();
 }catch(e){$("shelfError").textContent=e.message;if(e.message.includes("另一处")){await refreshNotes();dlg.rev=state.shelves.rev;}}
 finally{$("shelfSubmit").disabled=$("shelfRemove").disabled=false;}
}
$("newShelf").onclick=()=>openShelfDialog("create");
$("editShelf").onclick=()=>openShelfDialog("edit");
$("fileSelection").onclick=()=>openShelfDialog("assign",[...selectedRefs]);
$("shelfForm").onsubmit=e=>{e.preventDefault();saveShelf(shelfDialog.action);};
$("shelfRemove").onclick=()=>saveShelf("delete");
