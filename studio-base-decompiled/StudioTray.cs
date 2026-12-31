using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class StudioTray
{
	[DllImport("user32.dll")]
	private static extern bool SetForegroundWindow(IntPtr window);

	private static string InstalledVersion()
	{
		string path = Environment.GetEnvironmentVariable("LANGYE_RELEASE_EXE") ?? Application.ExecutablePath;
		string directoryName = Path.GetDirectoryName(path);
		string[] array = new string[2] { "LangyeEditingStudio", "LangyeEditingStudioCopy" };
		foreach (string text in array)
		{
			using RegistryKey registryKey = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + text);
			if (registryKey == null || !string.Equals(directoryName, registryKey.GetValue("InstallLocation") as string, StringComparison.OrdinalIgnoreCase) || !Version.TryParse((registryKey.GetValue("StudioVersion") ?? registryKey.GetValue("DisplayVersion")) as string, out var result))
			{
				continue;
			}
			return " V" + result.ToString();
		}
		return "";
	}

	internal static void Run(string profileKey)
	{
		string text = "Local\\LangyeSealedTrial-" + profileKey;
		using EventWaitHandle eventWaitHandle = new EventWaitHandle(initialState: false, EventResetMode.AutoReset, text + "-show");
		bool createdNew;
		using (new Mutex(initiallyOwned: true, text, out createdNew))
		{
			if (!createdNew)
			{
				eventWaitHandle.Set();
				return;
			}
			OwnerStudio window = new OwnerStudio();
			try
			{
				using Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Langye.ico");
				using Icon icon = new Icon(stream);
				using Icon icon2 = new Icon(icon, SystemInformation.SmallIconSize);
				using ContextMenuStrip contextMenuStrip = new ContextMenuStrip();
				using NotifyIcon notifyIcon = new NotifyIcon();
				window.Text = "朗夜帧 AI 自动剪辑平台 · 正式版" + InstalledVersion();
				window.Icon = icon;
				window.ShowInTaskbar = true;
				notifyIcon.Icon = icon2;
				notifyIcon.Text = "朗夜帧剪辑台";
				FormWindowState previous = FormWindowState.Normal;
				Action restore = () =>
				{
					if (!window.IsDisposed && !window.Disposing)
					{
						if (!window.Visible)
						{
							window.Show();
						}
						if (window.WindowState == FormWindowState.Minimized)
						{
							window.WindowState = previous;
						}
						window.Activate();
						SetForegroundWindow(window.Handle);
					}
				};
				window.Resize += (object param0, EventArgs param1) =>
				{
					if (window.WindowState != FormWindowState.Minimized)
					{
						previous = window.WindowState;
					}
				};
				contextMenuStrip.Items.Add("打开剪辑台", null, (object param0, EventArgs param1) =>
				{
					restore();
				});
				contextMenuStrip.Items.Add(new ToolStripSeparator());
				contextMenuStrip.Items.Add("退出剪辑台", null, (object param0, EventArgs param1) =>
				{
					window.Close();
				});
				notifyIcon.ContextMenuStrip = contextMenuStrip;
				notifyIcon.MouseDoubleClick += (object sender, MouseEventArgs e) =>
				{
					if (e.Button == MouseButtons.Left)
					{
						restore();
					}
				};
				_ = window.Handle;
				RegisteredWaitHandle registeredWaitHandle = ThreadPool.RegisterWaitForSingleObject(eventWaitHandle, (object param0, bool param1) =>
				{
					try
					{
						window.BeginInvoke(restore);
					}
					catch (InvalidOperationException)
					{
					}
				}, null, -1, executeOnlyOnce: false);
				try
				{
					notifyIcon.Visible = true;
					Application.Run(window);
				}
				finally
				{
					registeredWaitHandle.Unregister(null);
					notifyIcon.Visible = false;
				}
			}
			finally
			{
				if (window != null)
				{
					((IDisposable)window).Dispose();
				}
			}
		}
	}
}
