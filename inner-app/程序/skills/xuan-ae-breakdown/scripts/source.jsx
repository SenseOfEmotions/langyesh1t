function readWorkingAep(ctx,file){
    var src=new File(file),expected=new File(ctx.workspace+"/source.aep"),p=app.project;
    if(!src.exists||src.fsName!==expected.fsName||p.file||p.dirty||p.numItems||p.activeItem||p.renderQueue.numItems)
        throw Error("工作副本或独立会话无效。");
    p=app.open(src);
    if(!p||p!==app.project||!p.numItems)throw Error("所选 AE 未能打开工作副本，请核对版本。");
    if(p.file&&p.file.fsName===src.fsName)return p;
    // A newer AE can return the converted project as an unsaved document.
    // Only accept the object returned by the explicit open in this blank worker.
    if(p.file||p.dirty!==true)throw Error("副本路径与授权文件不符。");
    var converted=new File(ctx.dir+"/converted.aep"),n=p.numItems;
    if(converted.exists)throw Error("版本转换目标已存在。");
    p.save(converted);
    if(!p.file||p.file.fsName!==converted.fsName)throw Error("版本转换副本路径有误。");
    p.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    p=app.open(converted);
    if(!p||p!==app.project||!p.file||p.file.fsName!==converted.fsName||p.numItems!==n)
        throw Error("版本转换后工程内容或路径不符。");
    return p;
}
