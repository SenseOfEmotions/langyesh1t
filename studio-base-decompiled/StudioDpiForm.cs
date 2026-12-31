using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal class StudioDpiForm : Form
{
	private struct NativeRect
	{
		public int Left;

		public int Top;

		public int Right;

		public int Bottom;
	}

	private Size initialAt96;

	private Size minimumAt96;

	private bool loaded;

	[DllImport("user32.dll")]
	private static extern uint GetDpiForWindow(IntPtr window);

	private static Size Scaled(Size logical, int dpi)
	{
		return new Size((logical.Width * dpi + 48) / 96, (logical.Height * dpi + 48) / 96);
	}

	protected override void OnLoad(EventArgs e)
	{
		minimumAt96 = MinimumSize;
		initialAt96 = Size;
		base.OnLoad(e);
	}

	protected override void OnShown(EventArgs e)
	{
		int dpi;
		try
		{
			dpi = (int)GetDpiForWindow(Handle);
		}
		catch (EntryPointNotFoundException)
		{
			using Graphics graphics = CreateGraphics();
			dpi = (int)Math.Round(graphics.DpiX);
		}
		if (WindowState == FormWindowState.Normal)
		{
			Size size = Scaled(initialAt96, dpi);
			Rectangle workingArea = Screen.FromHandle(Handle).WorkingArea;
			MinimumSize = Scaled(minimumAt96, dpi);
			size = new Size(Math.Min(size.Width, workingArea.Width), Math.Min(size.Height, workingArea.Height));
			Bounds = new Rectangle(Math.Max(workingArea.Left, Math.Min(Left + (Width - size.Width) / 2, workingArea.Right - size.Width)), Math.Max(workingArea.Top, Math.Min(Top + (Height - size.Height) / 2, workingArea.Bottom - size.Height)), size.Width, size.Height);
		}
		loaded = true;
		base.OnShown(e);
	}

	protected override void WndProc(ref Message message)
	{
		if (message.Msg == 736 && loaded && message.LParam != IntPtr.Zero)
		{
			NativeRect nativeRect = (NativeRect)Marshal.PtrToStructure(message.LParam, typeof(NativeRect));
			int dpi = (int)(message.WParam.ToInt64() & 0xFFFF);
			base.WndProc(ref message);
			MinimumSize = Scaled(minimumAt96, dpi);
			if (WindowState == FormWindowState.Normal)
			{
				Bounds = Rectangle.FromLTRB(nativeRect.Left, nativeRect.Top, nativeRect.Right, nativeRect.Bottom);
			}
		}
		else
		{
			base.WndProc(ref message);
		}
	}
}
