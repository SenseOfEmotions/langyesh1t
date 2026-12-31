function inspectSource(file) {
    var src=new File(file), rows=[];
    if(!src.exists || app.project.file || app.project.dirty || app.project.numItems || app.project.activeItem)
        throw Error("工作副本或独立会话无效。");
    function row(a){
        for(var j=0;j<a.length;j++)a[j]=encodeURIComponent(String(a[j]));
        rows.push(a.join("|"));
    }
    try{
        var p=readWorkingAep(ctx,file);
        var active=p.activeItem;
        for(var i=1;i<=p.numItems;i++){
            var item=p.item(i);
            if(item instanceof CompItem)row(["comp",item.id,item.name,item.width,item.height,item.frameRate,item.duration,item.usedIn.length===0,!!active&&active.id===item.id]);
            else if(item instanceof FootageItem && item.file)
                row(["media",item.id,item.file.fsName.split(/[\\\/]/).pop(),item.footageMissing||!item.file.exists]);
        }
        return rows.join("\n");
    }finally{
        if(app.project)app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    }
}
