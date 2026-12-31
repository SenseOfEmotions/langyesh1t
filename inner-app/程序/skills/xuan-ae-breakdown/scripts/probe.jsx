function aeProbe(dir, nonce, major, isolated) {
    // Evaluated in memory by ae_mcp.py. No project writes before the one-use permit.
    function say(name, values) {
        var f = new File(dir + "/" + name + ".part");
        f.encoding = "UTF-8";
        if (!f.open("w")) throw Error("AE file permission required");
        for (var k in values) if (values.hasOwnProperty(k)) f.writeln(k + "=" + encodeURIComponent(String(values[k])));
        f.close();
        if (!f.rename(name)) throw Error("Cannot publish AE reply");
    }
    function read(path) {
        var f = new File(dir + "/" + path);
        f.encoding = "UTF-8";
        if (!f.open("r")) throw Error("Cannot read " + path);
        var text = f.read();
        f.close();
        return text.replace(/^\uFEFF/, "");
    }
    function blank() {
        var p = app.project;
        return p && !p.file && !p.numItems && !p.dirty && !p.activeItem && !p.renderQueue.numItems;
    }
    var granted = false, answered = false, entered = false, pristine = false;
    try {
        if (isolated && !blank()) throw Error("Isolated worker requires an empty, unmodified project");
        pristine = isolated;
        if (isolated) app.exitAfterLaunchAndEval = true;
        if (parseInt(app.version, 10) != major) throw Error("AE version mismatch. Actual " + app.version + ", expected " + major);
        var exact=$.getenv("LANGYE_AE_EXACT");
        if(isolated&&exact&&String(app.version).split("x")[0]!==exact)throw Error("AE build mismatch. Actual "+app.version+", expected "+exact);
        var p = app.project, c = p.activeItem;
        var out = {nonce:nonce, version:app.version, mode:isolated ? "isolated" : "current",
                   items:p.numItems, file:p.file ? p.file.fsName : "", dirty:typeof p.dirty === "undefined" ? "unknown" : String(p.dirty),
                   queue:p.renderQueue.numItems, engine:p.expressionEngine, active:c ? c.name : ""};
        if (c instanceof CompItem) {
            out.width = c.width; out.height = c.height; out.par = c.pixelAspect;
            out.fps = c.frameRate; out.duration = c.duration; out.start = c.displayStartTime;
        }
        say(nonce + ".ae", out);
        answered = true;
        if (!isolated) return;
        // Never block a current user project. Only this fresh worker waits for Codex.
        var permit = new File(dir + "/" + nonce + ".permit");
        var end = new Date().getTime() + 30000;
        while (!permit.exists && new Date().getTime() < end) $.sleep(100);
        if (!permit.exists || !blank()) throw Error("Handshake not acknowledged or project changed");
        var ack = read(nonce + ".permit").split("\n");
        if (ack[0] != nonce || (ack[1] != "run" && ack[1] != "probe")) throw Error("Bad permit");
        granted = true;
        var info = "AE session verified";
        if (ack[1] == "run") {
            var job = read("job.jsx");
            var ctx = {dir:dir, scripts:ack[2], workspace:ack[3], session:nonce, file:ack[4]};
            app.beginSuppressDialogs();
            entered = true;
            var doJob = eval("(function(ctx){\n" + job + "\n})");
            var value = doJob(ctx);
            info = value === undefined ? "completed" : String(value);
        }
        say(nonce + ".done", {nonce:nonce, result:info, dirty:app.project.dirty, file:app.project.file ? app.project.file.fsName : ""});
    } catch (e) {
        try {say(nonce + (answered ? ".done" : ".ae"), {error:String(e) + " (line " + e.line + ")", granted:granted});} catch (ignored) {}
    } finally {
        if (entered) app.endSuppressDialogs(false);
        // Never close an existing session or discard unsaved work.
        if (pristine && blank()) {
            app.exitAfterLaunchAndEval = true;
        }
    }
}
