using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class DisplayMonitor : NativeWindow, IDisposable
{
	[StructLayout(LayoutKind.Explicit, Size = 220)]
	private struct DisplayMode
	{
		[FieldOffset(68)]
		internal ushort Size;

		[FieldOffset(184)]
		internal uint Frequency;
	}

	private const int DisplayCommand = 7472;

	private const int DisplayLabel = 7488;

	private readonly Form owner;

	private readonly bool compatible;

	private readonly PaintCheck check = new PaintCheck();

	private readonly Timer timer = new Timer
	{
		Interval = 1000
	};

	private int left;

	private bool disposed;

	private bool prompting;

	private bool repairing;

	private bool navigating;

	private bool restarting;

	private WebView2 browser;

	private bool probing;

	private int sequence;

	[DllImport("user32.dll")]
	private static extern IntPtr GetForegroundWindow();

	[DllImport("user32.dll")]
	private static extern IntPtr GetDC(IntPtr hwnd);

	[DllImport("user32.dll")]
	private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);

	[DllImport("gdi32.dll")]
	private static extern uint GetPixel(IntPtr dc, int x, int y);

	[DllImport("user32.dll")]
	private static extern IntPtr WindowFromPoint(Point point);

	[DllImport("user32.dll")]
	private static extern bool ScreenToClient(IntPtr hwnd, ref Point point);

	[DllImport("user32.dll")]
	private static extern bool IsChild(IntPtr parent, IntPtr child);

	[DllImport("user32.dll")]
	private static extern IntPtr GetSystemMenu(IntPtr hwnd, bool revert);

	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern bool AppendMenu(IntPtr menu, uint flags, UIntPtr command, string text);

	[DllImport("user32.dll", CharSet = CharSet.Unicode)]
	private static extern bool ModifyMenu(IntPtr menu, uint command, uint flags, UIntPtr id, string text);

	[DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
	private static extern bool EnumDisplaySettingsW(string device, int mode, ref DisplayMode settings);

	internal static string Summary(uint hz, bool software)
	{
		return ((hz > 1 && hz < 2000) ? ("屏幕 " + hz + " Hz") : "跟随屏幕") + (software ? " · 兼容显示" : " · 默认显示");
	}

	private string DisplaySummary()
	{
		DisplayMode settings = new DisplayMode
		{
			Size = 220
		};
		try
		{
			string deviceName = Screen.FromHandle(owner.Handle).DeviceName;
			if (EnumDisplaySettingsW(deviceName, -1, ref settings))
			{
				return Summary(settings.Frequency, compatible);
			}
		}
		catch (Exception)
		{
		}
		return Summary(0u, compatible);
	}

	internal DisplayMonitor(Form form, bool compatibility)
	{
		owner = form;
		compatible = compatibility;
		AssignHandle(form.Handle);
		IntPtr systemMenu = GetSystemMenu(form.Handle, revert: false);
		if (systemMenu != IntPtr.Zero)
		{
			AppendMenu(systemMenu, 2048u, UIntPtr.Zero, null);
			AppendMenu(systemMenu, 1u, new UIntPtr(7488u), DisplaySummary());
			AppendMenu(systemMenu, 0u, new UIntPtr(7472u), compatible ? "恢复默认显示 · 启用硬件加速…" : "黑屏修复 · 兼容显示…");
		}
		form.Activated += Arm;
		form.Deactivate += Pause;
		form.ResizeEnd += Arm;
		form.FormClosed += Closed;
		timer.Tick += Tick;
		Arm(this, EventArgs.Empty);
	}

	protected override void WndProc(ref Message m)
	{
		int msg = m.Msg;
		if (msg == 279 && !disposed && m.WParam != IntPtr.Zero && m.WParam == GetSystemMenu(owner.Handle, revert: false))
		{
			ModifyMenu(m.WParam, 7488u, 1u, new UIntPtr(7488u), DisplaySummary());
		}
		if (msg == 274 && ((int)m.WParam.ToInt64() & 0xFFF0) == 7472)
		{
			if (!disposed && !prompting)
			{
				owner.BeginInvoke(new Action(Offer));
			}
			return;
		}
		base.WndProc(ref m);
		switch (msg)
		{
		case 5:
			if (m.WParam.ToInt64() == 1)
			{
				break;
			}
			goto case 126;
		case 126:
		case 736:
			Arm(this, EventArgs.Empty);
			break;
		}
	}

	private void Arm(object sender, EventArgs e)
	{
		if (!disposed && !repairing && !prompting && !restarting && !navigating)
		{
			sequence++;
			left = 45;
			check.Reset();
			timer.Start();
		}
	}

	private void Pause(object sender, EventArgs e)
	{
		if (!disposed)
		{
			sequence++;
			timer.Stop();
			check.Reset();
		}
	}

	internal static bool? Sample(Control view)
	{
		Size clientSize = view.ClientSize;
		if (clientSize.Width < 320 || clientSize.Height < 200 || !view.Visible || !view.IsHandleCreated)
		{
			return null;
		}
		IntPtr intPtr = view.Handle;
		IntPtr intPtr2 = IntPtr.Zero;
		IntPtr intPtr3 = IntPtr.Zero;
		try
		{
			uint num = (uint)ColorTranslator.ToWin32(view.BackColor);
			int num2 = 0;
			uint num3 = uint.MaxValue;
			for (int i = 0; i < 6; i++)
			{
				for (int j = 0; j < 8; j++)
				{
					int x = clientSize.Width * (j * 2 + 1) / 16;
					int y = ((i == 0) ? 13 : (clientSize.Height * i / 6));
					Point point = view.PointToScreen(new Point(x, y));
					IntPtr intPtr4 = WindowFromPoint(point);
					if ((intPtr4 != intPtr && !IsChild(intPtr, intPtr4)) || !ScreenToClient(intPtr4, ref point))
					{
						continue;
					}
					if (intPtr4 != intPtr3)
					{
						if (intPtr2 != IntPtr.Zero)
						{
							ReleaseDC(intPtr3, intPtr2);
						}
						intPtr3 = intPtr4;
						intPtr2 = GetDC(intPtr3);
					}
					if (intPtr2 == IntPtr.Zero)
					{
						continue;
					}
					uint pixel = GetPixel(intPtr2, point.X, point.Y);
					if (pixel != uint.MaxValue)
					{
						if (!PaintCheck.IsBackground(pixel, num) || (num2 > 0 && pixel != num3))
						{
							return false;
						}
						num2++;
						num3 = pixel;
					}
				}
			}
			return (num2 >= 40 && num3 == num) ? new bool?(true) : ((bool?)null);
		}
		finally
		{
			if (intPtr2 != IntPtr.Zero)
			{
				ReleaseDC(intPtr3, intPtr2);
			}
		}
	}

	internal static bool? Inspect(Bitmap frame, Color background)
	{
		if (frame.Width < 320 || frame.Height < 200)
		{
			return null;
		}
		int num = frame.GetPixel(0, 0).ToArgb();
		if (num != background.ToArgb() && num != Color.Black.ToArgb())
		{
			return false;
		}
		for (int i = 6; i < frame.Height; i += Math.Max(8, frame.Height / 29))
		{
			for (int j = 7; j < frame.Width; j += Math.Max(8, frame.Width / 39))
			{
				if (frame.GetPixel(j, i).ToArgb() != num)
				{
					return false;
				}
			}
		}
		return true;
	}

	private static async Task<bool?> Preview(WebView2 view)
	{
		int num = default;
		_ = num;
		_ = 0;
		try
		{
			if (view.CoreWebView2 == null || view.IsDisposed)
			{
				return null;
			}
			using MemoryStream stream = new MemoryStream();
			await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
			stream.Position = 0L;
			using Bitmap frame = new Bitmap(stream);
			return Inspect(frame, view.BackColor);
		}
		catch (Exception)
		{
			return null;
		}
	}

	private void Loading(object sender, CoreWebView2NavigationStartingEventArgs e)
	{
		navigating = true;
		Pause(sender, e);
	}

	private void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs e)
	{
		navigating = false;
		if (e.IsSuccess)
		{
			Arm(sender, e);
		}
	}

	private bool Ready()
	{
		if (disposed || prompting || restarting || navigating || owner.IsDisposed || !owner.IsHandleCreated || !owner.Visible || !owner.Enabled || owner.WindowState == FormWindowState.Minimized)
		{
			return false;
		}
		return GetForegroundWindow() == owner.Handle;
	}

	private async void Tick(object sender, EventArgs e)
	{
		if (probing)
		{
			return;
		}
		if (!Ready() || --left <= 0)
		{
			Pause(sender, e);
			return;
		}
		if (browser == null)
		{
			foreach (Control control3 in owner.Controls)
			{
				if (control3 is WebView2)
				{
					browser = (WebView2)control3;
					browser.NavigationStarting += Loading;
					browser.NavigationCompleted += Loaded;
					break;
				}
			}
		}
		WebView2 view = browser;
		if (view == null || view.IsDisposed || !view.Visible || view.CoreWebView2 == null)
		{
			check.Observe(null);
			return;
		}
		foreach (Control control4 in owner.Controls)
		{
			if (control4 is Label && control4.Visible)
			{
				check.Observe(null);
				return;
			}
		}
		if (left > 42)
		{
			return;
		}
		int ticket = sequence;
		probing = true;
		try
		{
			int num = default;
			_ = num;
			_ = 0;
			try
			{
				if (view.CoreWebView2.ContainsFullScreenElement)
				{
					Pause(sender, e);
					return;
				}
				bool? blank = await PaintCheck.ConfirmAsync(Sample(view), () => Preview(view));
				if (ticket != sequence || !Ready() || view.IsDisposed || !view.Visible || view.CoreWebView2 == null || view.CoreWebView2.ContainsFullScreenElement)
				{
					return;
				}
				if (blank == false)
				{
					timer.Stop();
					return;
				}
				PaintCheck.Result result = check.Observe(blank);
				if (result == PaintCheck.Result.Repaint)
				{
					Repaint(view);
				}
				if (result == PaintCheck.Result.Stop)
				{
					timer.Stop();
				}
			}
			catch (Exception)
			{
				timer.Stop();
			}
		}
		finally
		{
			probing = false;
		}
	}

	private void Repaint(Control view)
	{
		repairing = true;
		bool containsFocus = view.ContainsFocus;
		try
		{
			view.Hide();
			owner.PerformLayout();
		}
		finally
		{
			try
			{
				if (!view.IsDisposed && !owner.IsDisposed)
				{
					view.Show();
					view.BringToFront();
					view.Invalidate(invalidateChildren: true);
					view.Update();
					if (containsFocus && GetForegroundWindow() == owner.Handle)
					{
						view.Focus();
					}
				}
			}
			finally
			{
				repairing = false;
			}
		}
	}

	private void Offer()
	{
		if (disposed || prompting || restarting || owner.IsDisposed || !owner.Enabled)
		{
			return;
		}
		prompting = true;
		Pause(this, EventArgs.Empty);
		try
		{
			string text = (compatible ? "要恢复默认显示并重启剪辑台吗？" : "要启用兼容显示并重启剪辑台吗？\n仅对朗夜帧窗口停用硬件加速，界面可能变慢。") + "\n\n重启会中断正在进行的任务。请先保存工程。选择“否”可留在当前窗口。\n以后可右键单击窗口标题栏切换显示模式。";
			if (MessageBox.Show(owner, text, "朗夜帧 · 显示设置", MessageBoxButtons.YesNo, MessageBoxIcon.Asterisk, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
			{
				return;
			}
			try
			{
				if (compatible)
				{
					File.Delete(OwnerStudio.Preference);
				}
				else
				{
					Directory.CreateDirectory(Path.GetDirectoryName(OwnerStudio.Preference));
					using (File.Open(OwnerStudio.Preference, FileMode.CreateNew, FileAccess.Write, FileShare.None))
					{
					}
				}
			}
			catch (Exception ex)
			{
				MessageBox.Show(owner, "无法保存显示设置，请检查本机用户目录。\n" + ex.Message, "朗夜帧");
				return;
			}
			restarting = true;
			owner.Close();
			if (!owner.IsDisposed)
			{
				restarting = false;
			}
		}
		finally
		{
			prompting = false;
		}
	}

	private void Closed(object sender, FormClosedEventArgs e)
	{
		timer.Stop();
		if (!restarting || e.CloseReason != CloseReason.UserClosing)
		{
			return;
		}
		string exe = Application.ExecutablePath;
		AppDomain.CurrentDomain.ProcessExit += (object param0, EventArgs param1) =>
		{
			try
			{
				Process.Start(new ProcessStartInfo(exe)
				{
					UseShellExecute = false,
					WorkingDirectory = Path.GetDirectoryName(exe)
				});
			}
			catch (Exception)
			{
			}
		};
	}

	public void Dispose()
	{
		if (!disposed)
		{
			disposed = true;
			owner.Activated -= Arm;
			owner.Deactivate -= Pause;
			owner.ResizeEnd -= Arm;
			owner.FormClosed -= Closed;
			if (browser != null && !browser.IsDisposed)
			{
				browser.NavigationStarting -= Loading;
				browser.NavigationCompleted -= Loaded;
			}
			timer.Dispose();
			if (Handle != IntPtr.Zero)
			{
				ReleaseHandle();
			}
		}
	}
}
