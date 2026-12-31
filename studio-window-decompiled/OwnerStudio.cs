using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

public static class OwnerStudio
{
	private const string BrowserArgs = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

	internal static string Preference => Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "朗夜帧剪辑室-防篡改内测", "窗口兼容显示.enabled");

	internal static string Compatible(string args)
	{
		string text = (args ?? "").Trim();
		if (Array.IndexOf(text.Split(' '), "--disable-gpu") >= 0)
		{
			return text;
		}
		return (text + " --disable-gpu").Trim();
	}

	public static void OpenWindow()
	{
		string directoryName = Path.GetDirectoryName(typeof(OwnerStudio).Assembly.Location);
		Assembly original = Assembly.LoadFrom(Path.Combine(directoryName, "StudioWindow.base.dll"));
		MethodInfo method = original.GetType("OwnerStudio", throwOnError: true).GetMethod("OpenWindow", BindingFlags.Static | BindingFlags.Public);
		if (method == null)
		{
			throw new MissingMethodException("找不到剪辑台窗口入口。");
		}
		string environmentVariable = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
		bool compatibility = File.Exists(Preference);
		if (compatibility)
		{
			Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", Compatible(environmentVariable));
		}
		DisplayMonitor monitor = null;
		Studio.LaunchContext broker = new Studio.LaunchContext();
		Studio local = null;
		EventHandler attach = null;
		attach = (object param0, EventArgs param1) =>
		{
			foreach (Form openForm in Application.OpenForms)
			{
				if (!openForm.IsDisposed && !(openForm.GetType().Assembly != original) && !(openForm.GetType().Name != "OwnerStudio"))
				{
					Application.Idle -= attach;
					monitor = new DisplayMonitor(openForm, compatibility);
					local = new Studio(openForm, broker.Pipe);
					break;
				}
			}
		};
		Application.Idle += attach;
		try
		{
			method.Invoke(null, null);
		}
		catch (TargetInvocationException ex)
		{
			throw ex.InnerException ?? ex;
		}
		finally
		{
			Application.Idle -= attach;
			if (local != null)
			{
				local.Dispose();
			}
			broker.Dispose();
			if (monitor != null)
			{
				monitor.Dispose();
			}
			if (compatibility)
			{
				Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", environmentVariable);
			}
		}
	}
}
