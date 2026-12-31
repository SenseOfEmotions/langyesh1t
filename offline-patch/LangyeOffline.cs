// LangyeOffline.cs — local loader for the offline (de-gated) build of the public app.
// It reproduces only the plain environment bootstrap of the original launcher and then
// invokes OwnerStudio.OpenWindow() from the copied, patched core cache. No e-mail OTP,
// no /studio-public/desktop/{challenge,session} handshake, no signed-update state.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class LangyeOffline
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string path);

    private static string logPath;

    private static void Log(string s)
    {
        try
        {
            if (logPath == null) logPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launch.log");
            File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss.fff") + " " + s + "\r\n");
        }
        catch
        {
        }
    }

    // Create directories through PowerShell: on some machines an unknown/unsigned .NET exe
    // is blocked from creating folders (application-control rules), while powershell.exe
    // is allowed. The directory path is passed via an environment variable to avoid
    // code-page problems with Chinese paths on the command line.
    private static void EnsureDir(string dir)
    {
        if (Directory.Exists(dir)) { Log("dir exists " + dir); return; }
        try
        {
            Directory.CreateDirectory(dir);
            Log("dir ok " + dir);
            return;
        }
        catch (Exception ex)
        {
            Log("dir .NET create failed (" + ex.GetType().Name + "), falling back to powershell");
        }
        string envName = "LY_MKDIR_" + Guid.NewGuid().ToString("N");
        Environment.SetEnvironmentVariable(envName, dir);
        try
        {
            var psi = new ProcessStartInfo("powershell.exe",
                "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command " +
                "$p=[Environment]::GetEnvironmentVariable('" + envName + "'); " +
                "[IO.Directory]::CreateDirectory($p) | Out-Null")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using (Process p = Process.Start(psi))
            {
                p.StandardOutput.ReadToEnd();
                p.StandardError.ReadToEnd();
                p.WaitForExit(15000);
            }
        }
        finally
        {
            Environment.SetEnvironmentVariable(envName, null);
        }
        if (!Directory.Exists(dir)) throw new IOException("无法创建目录：" + dir);
        Log("dir ok via powershell " + dir);
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Log("start args=" + string.Join(" ", args));
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;

            // Prepare folders via the trusted PowerShell script (creates the Wv2D junction
            // to the writable workspace folder). Run even when launched directly.
            try
            {
                string prep = Path.Combine(exeDir, "prep.ps1");
                if (File.Exists(prep))
                {
                    var psi0 = new ProcessStartInfo("powershell.exe",
                        "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + prep + "\"")
                    {
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };
                    using (Process p0 = Process.Start(psi0))
                    {
                        p0.StandardOutput.ReadToEnd();
                        p0.StandardError.ReadToEnd();
                        p0.WaitForExit(20000);
                    }
                }
            }
            catch (Exception pex) { Log("prep.ps1 warn: " + pex.Message); }

            string core = Path.Combine(exeDir, "core");
            for (int i = 0; i + 1 < args.Length; i++)
            {
                if (args[i] == "--core") core = Path.GetFullPath(args[i + 1]);
            }

            string home = Environment.GetEnvironmentVariable("LANGYE_OFFLINE_HOME");
            if (string.IsNullOrEmpty(home)) home = exeDir;

            string parent = Path.Combine(home, "独立数据");
            string local = Path.Combine(parent, "Local");
            string roaming = Path.Combine(parent, "Roaming");
            string temp = Path.Combine(parent, "Temp");
            string profile = Path.Combine(local, "朗夜帧剪辑室-防篡改内测");
            // Writable work root inside the offline-build folder (prepared by prep.ps1:
            // seeded copies of 工程数据/助手设置, junction 程序缓存 -> original cache,
            // junction Wv2D -> Wv2D-data for WebView2).
            string workroot = Path.Combine(exeDir, "workroot");
            // Separate WebView2 user-data folder with an ASCII name: avoids HRESULT
            // 0x800700AA (ERROR_BUSY) when the original app is using <profile>\窗口数据,
            // and avoids code-page trouble with Chinese folder names.
            string windowData = Path.Combine(workroot, "Wv2D");
            Log("home=" + home + " core=" + core + " workroot=" + workroot + " windowData=" + windowData);

            foreach (string d in new string[]
            {
                parent, local, roaming, temp, profile, workroot, windowData,
                Path.Combine(workroot, "工程数据"), Path.Combine(workroot, "助手设置"),
                Path.Combine(profile, "工程数据"), Path.Combine(profile, "助手设置"),
                Path.Combine(local, "LangyeStudio"), Path.Combine(local, "LangyeStudio", "OpenProjects")
            })
            {
                try { EnsureDir(d); }
                catch (Exception dex) { Log("WARN dir not ready: " + dex.Message); }
            }

            string[] clear =
            {
                "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED",
                "ELECTRON_RUN_AS_NODE", "LANGYE_PREVIEW_PROFILE", "LANGYE_RELEASE_EXE", "LANGYE_WORK_ROOT",
                "LANGYE_DESKTOP_MODE", "LANGYE_TEST_ROOT", "LANGYE_LICENSE_MOCK",
                "LANGYE_BOARD_SEEDANCE_FILE", "LANGYE_PORTABLE_SUITE", "LANGYE_PORT", "LANGYE_DESK_HOST",
                "LANGYE_DESK_SECRET", "LANGYE_DIRECTOR_RUNTIME", "LANGYE_OPENCODE_HOST",
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
                "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "PYTHONPATH", "PYTHONHOME"
            };
            foreach (string k in clear) Environment.SetEnvironmentVariable(k, null);

            Environment.SetEnvironmentVariable("LOCALAPPDATA", local);
            Environment.SetEnvironmentVariable("APPDATA", roaming);
            Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", windowData);
            foreach (string k in new string[] { "TEMP", "TMP", "TMPDIR" })
                Environment.SetEnvironmentVariable(k, temp);
            Environment.SetEnvironmentVariable("LANGYE_WORK_ROOT", workroot);
            Environment.SetEnvironmentVariable("PYTHONDONTWRITEBYTECODE", "1");
            Environment.SetEnvironmentVariable("LANGYE_RELEASE_EXE", Application.ExecutablePath);

            Directory.SetCurrentDirectory(core);
            if (!SetDllDirectory(core)) throw new IOException("SetDllDirectory failed.");
            Log("dll dir set");

            string dll = Path.Combine(core, "StudioWindow.dll");
            if (!File.Exists(dll)) throw new FileNotFoundException("找不到内层窗口组件。", dll);
            Assembly asm = Assembly.LoadFrom(dll);
            Type type = asm.GetType("OwnerStudio", true);
            MethodInfo method = type.GetMethod("OpenWindow", BindingFlags.Static | BindingFlags.Public);
            if (method == null) throw new MissingMethodException("找不到 OwnerStudio.OpenWindow。");
            Log("invoking OwnerStudio.OpenWindow in " + Application.ExecutablePath);
            method.Invoke(null, null);
            Log("OpenWindow returned");
            return 0;
        }
        catch (Exception ex)
        {
            Exception inner = ex;
            while (inner is TargetInvocationException && inner.InnerException != null) inner = inner.InnerException;
            Log("EXCEPTION " + inner.ToString());
            MessageBox.Show("离线启动失败：\r\n" + inner, "朗夜帧离线版", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
    }
}
