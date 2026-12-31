using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32.SafeHandles;

internal sealed class Studio : IDisposable
{
	internal sealed class LaunchContext : IDisposable
	{
		internal readonly string Pipe = "LangyeLocal-" + Guid.NewGuid().ToString("N");

		private readonly Dictionary<string, string> prior = new Dictionary<string, string>();

		private void Set(string k, string v)
		{
			prior[k] = Environment.GetEnvironmentVariable(k);
			Environment.SetEnvironmentVariable(k, v);
		}

		internal LaunchContext()
		{
			Set("LY_LOCAL_BROKER", Pipe);
			Set("LY_USER_HOME", Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
			Set("LY_USER_DESKTOP", Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
			Set("LY_USER_DOCUMENTS", Environment.GetFolderPath(Environment.SpecialFolder.Personal));
		}

		public void Dispose()
		{
			foreach (KeyValuePair<string, string> item in prior)
			{
				Environment.SetEnvironmentVariable(item.Key, item.Value);
			}
			prior.Clear();
		}
	}

	private sealed class CaptionFrame : NativeWindow, IDisposable
	{
		private const int WM_NCCALCSIZE = 131;

		private const int WM_SYSCOMMAND = 274;

		private const int WM_SIZE = 5;

		private const int SC_MINIMIZE = 61472;

		private const int SC_MAXIMIZE = 61488;

		private const int SC_RESTORE = 61728;

		private const int SC_CLOSE = 61536;

		private const uint RedrawFrame = 55u;

		private const int DwmCaptionColor = 35;

		private const int DwmImmersiveDark = 20;

		private const int WM_WINDOWPOSCHANGING = 70;

		private const int WM_WINDOWPOSCHANGED = 71;

		private const int SWP_NOSIZE = 1;

		private const int SWP_NOMOVE = 2;

		private int? priorColor;

		private int? priorDark;

		private Action changed;

		private bool zoomed;

		private static readonly int WidthOffset = 2 * IntPtr.Size + 8;

		private int captionHeight;

		private int restoringWidth;

		private int restoringHeight;

		private bool outOfNormal;

		internal bool Zoomed => IsZoomed(Handle);

		[DllImport("user32.dll")]
		private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);

		[DllImport("user32.dll")]
		private static extern bool IsZoomed(IntPtr hwnd);

		[DllImport("user32.dll")]
		private static extern bool PostMessage(IntPtr hwnd, int message, IntPtr w, IntPtr l);

		[DllImport("dwmapi.dll")]
		private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int bytes);

		[DllImport("dwmapi.dll")]
		private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int bytes);

		private void SetFrameValue(int id, int value, ref int? saved)
		{
			try
			{
				if (!saved.HasValue)
				{
					if (DwmGetWindowAttribute(Handle, id, out var value2, 4) != 0)
					{
						if (id != 35)
						{
							return;
						}
						value2 = -1;
					}
					if (DwmSetWindowAttribute(Handle, id, ref value, 4) == 0)
					{
						saved = value2;
					}
				}
				else
				{
					DwmSetWindowAttribute(Handle, id, ref value, 4);
				}
			}
			catch (DllNotFoundException)
			{
			}
			catch (EntryPointNotFoundException)
			{
			}
		}

		private void FrameTone(bool dark)
		{
			if (!SystemInformation.HighContrast)
			{
				SetFrameValue(20, dark ? 1 : 0, ref priorDark);
				SetFrameValue(35, dark ? 1510923 : 16776701, ref priorColor);
			}
		}

		[DllImport("user32.dll")]
		private static extern bool IsIconic(IntPtr hwnd);

		internal void Attach(Form window, Action notify)
		{
			AssignHandle(window.Handle);
			zoomed = Zoomed;
			outOfNormal = zoomed || IsIconic(Handle);
			if (!SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 55u))
			{
				throw new InvalidOperationException();
			}
			changed = notify;
		}

		internal void Command(string op)
		{
			if (Handle == IntPtr.Zero)
			{
				return;
			}
			if (op == "frame-dark" || op == "frame-light")
			{
				FrameTone(op == "frame-dark");
				return;
			}
			int num;
			switch (op)
			{
			default:
				return;
			case "minimize":
				num = 61472;
				break;
			case "maximize":
				num = (Zoomed ? 61728 : 61488);
				break;
			case "close":
				num = 61536;
				break;
			}
			PostMessage(Handle, 274, (IntPtr)num, IntPtr.Zero);
		}

		protected override void WndProc(ref Message m)
		{
			if (m.Msg == 131 && m.LParam != IntPtr.Zero)
			{
				int num = Marshal.ReadInt32(m.LParam, 0);
				int num2 = Marshal.ReadInt32(m.LParam, 4);
				base.WndProc(ref m);
				int num3 = Math.Max(0, Marshal.ReadInt32(m.LParam, 0) - num);
				int num4 = Marshal.ReadInt32(m.LParam, 4);
				if (num4 > num2 + num3)
				{
					captionHeight = num4 - (num2 + num3);
					Marshal.WriteInt32(m.LParam, 4, num2 + num3);
				}
				m.Result = IntPtr.Zero;
				return;
			}
			if (m.Msg == 70 && restoringHeight > 0 && m.LParam != IntPtr.Zero && (Marshal.ReadInt32(m.LParam, WidthOffset + 8) & 3) == 2 && Marshal.ReadInt32(m.LParam, WidthOffset) == restoringWidth && Marshal.ReadInt32(m.LParam, WidthOffset + 4) == restoringHeight + captionHeight)
			{
				Marshal.WriteInt32(m.LParam, WidthOffset + 4, restoringHeight);
			}
			if (m.Msg == 71 && m.LParam != IntPtr.Zero)
			{
				bool flag = Zoomed || IsIconic(Handle);
				bool flag2 = outOfNormal && !flag;
				outOfNormal = flag;
				if (flag2 && (Marshal.ReadInt32(m.LParam, WidthOffset + 8) & 1) == 0)
				{
					restoringWidth = Marshal.ReadInt32(m.LParam, WidthOffset);
					restoringHeight = Marshal.ReadInt32(m.LParam, WidthOffset + 4);
					try
					{
						base.WndProc(ref m);
						return;
					}
					finally
					{
						restoringHeight = 0;
					}
				}
			}
			base.WndProc(ref m);
			if (m.Msg == 5 && m.WParam != (IntPtr)1 && changed != null && Handle != IntPtr.Zero)
			{
				bool flag3 = Zoomed;
				if (flag3 != zoomed)
				{
					zoomed = flag3;
					changed();
				}
			}
		}

		public void Dispose()
		{
			changed = null;
			IntPtr intPtr = Handle;
			if (!(intPtr == IntPtr.Zero))
			{
				if (priorColor.HasValue)
				{
					SetFrameValue(35, priorColor.Value, ref priorColor);
				}
				if (priorDark.HasValue)
				{
					SetFrameValue(20, priorDark.Value, ref priorDark);
				}
				ReleaseHandle();
				SetWindowPos(intPtr, IntPtr.Zero, 0, 0, 0, 0, 55u);
			}
		}
	}

	private sealed class Submission
	{
		internal string digest;

		internal string model;

		internal string ticket;

		internal DateTime until;
	}

	private sealed class AccessSheet : Form
	{
		private readonly float ratio;

		private readonly Color ink;

		private readonly Color muted;

		private readonly Color line;

		private readonly Color accent;

		private readonly Color hot;

		private readonly Color panel;

		private readonly Font heading;

		private readonly Font body;

		private readonly Font detail;

		private readonly Font rowName;

		private readonly Button ask;

		private readonly Button full;

		private readonly Button apply;

		private readonly Button cancel;

		private readonly bool day;

		private bool allow;

		internal bool Full => allow;

		protected override CreateParams CreateParams
		{
			get
			{
				CreateParams createParams = base.CreateParams;
				createParams.ClassStyle |= 131072;
				return createParams;
			}
		}

		private int S(int n)
		{
			return (int)Math.Round((float)n * ratio);
		}

		private Rectangle R(int x, int y, int w, int h)
		{
			return new Rectangle(S(x), S(y), S(w), S(h));
		}

		private static GraphicsPath Round(Rectangle r, int radius)
		{
			GraphicsPath graphicsPath = new GraphicsPath();
			int num = 2 * radius;
			graphicsPath.AddArc(r.X, r.Y, num, num, 180f, 90f);
			graphicsPath.AddArc(r.Right - num, r.Y, num, num, 270f, 90f);
			graphicsPath.AddArc(r.Right - num, r.Bottom - num, num, num, 0f, 90f);
			graphicsPath.AddArc(r.X, r.Bottom - num, num, num, 90f, 90f);
			graphicsPath.CloseFigure();
			return graphicsPath;
		}

		internal AccessSheet(float scale, bool light, string mode)
		{
			ratio = scale;
			day = light;
			AutoScaleMode = AutoScaleMode.None;
			FormBorderStyle = FormBorderStyle.None;
			ShowInTaskbar = false;
			MinimizeBox = (MaximizeBox = false);
			DoubleBuffered = true;
			Text = "朗夜帧 · 本机操作权限";
			AccessibleName = Text;
			BackColor = (day ? Color.FromArgb(240, 245, 252) : Color.FromArgb(30, 31, 35));
			ink = (day ? Color.FromArgb(25, 32, 49) : Color.FromArgb(241, 243, 251));
			muted = (day ? Color.FromArgb(73, 83, 105) : Color.FromArgb(185, 192, 208));
			line = (day ? Color.FromArgb(202, 211, 226) : Color.FromArgb(62, 64, 70));
			accent = (day ? Color.FromArgb(37, 80, 167) : Color.FromArgb(163, 194, 255));
			hot = (day ? Color.FromArgb(164, 63, 19) : Color.FromArgb(255, 184, 130));
			panel = (day ? Color.FromArgb(228, 237, 250) : Color.FromArgb(45, 46, 52));
			heading = new Font("Microsoft YaHei UI", S(15), FontStyle.Bold, GraphicsUnit.Pixel);
			body = new Font(heading.FontFamily, S(13), FontStyle.Regular, GraphicsUnit.Pixel);
			rowName = new Font(heading.FontFamily, S(13), FontStyle.Bold, GraphicsUnit.Pixel);
			detail = new Font(heading.FontFamily, S(12), FontStyle.Regular, GraphicsUnit.Pixel);
			Font = body;
			ForeColor = ink;
			ClientSize = new Size(S(390), S(349));
			using (GraphicsPath path = Round(ClientRectangle, S(16)))
			{
				Region = new Region(path);
			}
			cancel = ActionButton("取消", R(145, 303, 76, 33), 0);
			apply = ActionButton("保存请求批准", R(229, 303, 145, 33), 3);
			cancel.DialogResult = DialogResult.Cancel;
			CancelButton = cancel;
			apply.DialogResult = DialogResult.OK;
			ask = Choice("请求批准", "选择本次工作文件夹和软件。替换、改名或操作软件前再询问。", R(10, 44, 370, 72), high: false);
			full = Choice("完全访问", "手动发送后，助手可用当前 Windows 账号读写和删除文件、执行命令、调用插件和联网，不再逐项询问。文件内容可能发送给模型。", R(10, 121, 370, 106), high: true);
			Controls.AddRange(new Control[4] { cancel, apply, ask, full });
			SelectMode(mode == "full");
			Shown += (object param0, EventArgs param1) =>
			{
				cancel.Focus();
			};
		}

		internal void Place(Rectangle screen, Point cursor)
		{
			StartPosition = FormStartPosition.Manual;
			int num = Math.Max(screen.Left + S(6), Math.Min(cursor.X + S(28) - Width, screen.Right - Width - S(6)));
			int num2 = cursor.Y - Height - S(21);
			if (num2 < screen.Top + S(6))
			{
				num2 = cursor.Y + S(21);
			}
			Location = new Point(num, Math.Max(screen.Top + S(6), Math.Min(num2, screen.Bottom - Height - S(6))));
		}

		private void SelectMode(bool value)
		{
			allow = value;
			ask.AccessibleDescription = (allow ? "" : "已选。") + ask.Tag;
			full.AccessibleDescription = (allow ? "已选。" : "") + full.Tag;
			apply.Text = (allow ? "允许完全访问" : "保存请求批准");
			apply.AccessibleName = apply.Text;
			Button button = apply;
			Color backColor;
			if (allow)
			{
				backColor = (day ? Color.FromArgb(158, 61, 16) : Color.FromArgb(133, 66, 30));
			}
			else
			{
				backColor = Color.FromArgb(52, 92, 173);
			}
			button.BackColor = backColor;
			apply.ForeColor = Color.White;
			ask.Invalidate();
			full.Invalidate();
			apply.Invalidate();
		}

		private void Caption(Graphics g, string text, Font font, Rectangle box, Color color)
		{
			TextRenderer.DrawText(g, text, font, box, color, TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak | TextFormatFlags.NoPadding);
		}

		private Button ActionButton(string label, Rectangle area, int index)
		{
			Button button = new Button();
			button.Text = label;
			button.AccessibleName = label;
			button.Bounds = area;
			button.FlatStyle = FlatStyle.Flat;
			button.ForeColor = ink;
			button.BackColor = panel;
			button.Cursor = Cursors.Hand;
			button.TabIndex = index;
			button.UseVisualStyleBackColor = false;
			Button button2 = button;
			button2.FlatAppearance.BorderSize = 0;
			using (GraphicsPath path = Round(button2.ClientRectangle, S(9)))
			{
				button2.Region = new Region(path);
			}
			if (label.Length != 0)
			{
				button2.Paint += PaintCommand;
			}
			return button2;
		}

		private void Bevel(Graphics g, Rectangle box, Color start, Color finish, Color edge, int radius)
		{
			using GraphicsPath path = Round(box, S(radius));
			using LinearGradientBrush brush = new LinearGradientBrush(box, start, finish, 76f);
			using Pen pen = new Pen(edge, Math.Max(1f, ratio));
			g.FillPath(brush, path);
			g.DrawPath(pen, path);
		}

		private void PaintCommand(object sender, PaintEventArgs e)
		{
			Button button = (Button)sender;
			Graphics graphics = e.Graphics;
			graphics.SmoothingMode = SmoothingMode.AntiAlias;
			Rectangle rectangle = new Rectangle(1, 1, button.Width - 3, button.Height - 3);
			bool flag = button == apply;
			bool flag2 = button.ClientRectangle.Contains(button.PointToClient(Cursor.Position));
			Color color;
			if (flag)
			{
				color = (allow ? Color.FromArgb(187, 82, 37) : Color.FromArgb(73, 115, 210));
			}
			else
			{
				color = (day ? Color.White : Color.FromArgb(64, 65, 71));
			}
			Color color2 = (flag ? button.BackColor : panel);
			if (flag2)
			{
				color2 = color;
				color = ControlPaint.Light(color, 0.12f);
			}
			graphics.Clear(BackColor);
			Color start = color;
			Color finish = color2;
			Color edge;
			if (button.Focused)
			{
				edge = accent;
			}
			else
			{
				edge = (flag ? color2 : line);
			}
			Bevel(graphics, rectangle, start, finish, edge, 9);
			TextRenderer.DrawText(graphics, button.Text, body, rectangle, button.ForeColor, TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
		}

		private Button Choice(string label, string copy, Rectangle box, bool high)
		{
			Button b = ActionButton("", box, (!high) ? 1 : 2);
			b.AccessibleName = label;
			b.AccessibleRole = AccessibleRole.RadioButton;
			b.Tag = copy;
			b.Click += (object param0, EventArgs param1) =>
			{
				SelectMode(high);
			};
			b.KeyDown += (object sender, KeyEventArgs e) =>
			{
				if (e.KeyCode == Keys.Up || e.KeyCode == Keys.Down)
				{
					Button button = (high ? ask : full);
					button.Focus();
					SelectMode(!high);
					e.Handled = true;
					e.SuppressKeyPress = true;
				}
			};
			b.Paint += (object sender, PaintEventArgs e) =>
			{
				Graphics graphics = e.Graphics;
				graphics.SmoothingMode = SmoothingMode.AntiAlias;
				Color color = (high ? hot : accent);
				bool flag = high == allow;
				graphics.Clear(BackColor);
				Rectangle box2 = new Rectangle(1, 1, b.Width - 3, b.Height - 3);
				bool flag2 = b.ClientRectangle.Contains(b.PointToClient(Cursor.Position));
				if (flag || flag2 || b.Focused)
				{
					Color start = (day ? Color.FromArgb(254, 255, 255) : Color.FromArgb(53, 54, 60));
					Bevel(graphics, box2, start, panel, b.Focused ? color : line, 11);
				}
				using (GraphicsPath path = Round(R(10, 12, 28, 28), S(9)))
				{
					using SolidBrush brush = new SolidBrush(Color.FromArgb(day ? 18 : 30, color));
					graphics.FillPath(brush, path);
				}
				using (Pen pen = new Pen((flag || high) ? color : muted, 1.6f * ratio))
				{
					pen.LineJoin = LineJoin.Round;
					LineCap startCap = (pen.EndCap = LineCap.Round);
					pen.StartCap = startCap;
					graphics.DrawLines(pen, new Point[7]
					{
						new Point(S(17), S(21)),
						new Point(S(24), S(18)),
						new Point(S(31), S(21)),
						new Point(S(30), S(28)),
						new Point(S(24), S(34)),
						new Point(S(18), S(28)),
						new Point(S(17), S(21))
					});
					if (high)
					{
						graphics.DrawLine(pen, S(24), S(23), S(24), S(26));
						graphics.DrawLine(pen, S(24), S(29), (float)S(24) + 0.05f, S(29));
					}
					else
					{
						graphics.DrawLines(pen, new Point[3]
						{
							new Point(S(21), S(26)),
							new Point(S(23), S(28)),
							new Point(S(27), S(24))
						});
					}
					if (flag)
					{
						graphics.DrawLines(pen, new Point[3]
						{
							new Point(S(339), S(21)),
							new Point(S(343), S(25)),
							new Point(S(351), S(16))
						});
					}
				}
				Caption(graphics, label, rowName, R(48, 10, 275, 22), high ? hot : ink);
				Caption(graphics, copy, detail, R(48, 31, 307, high ? 72 : 39), muted);
			};
			return b;
		}

		protected override void OnPaint(PaintEventArgs e)
		{
			base.OnPaint(e);
			Graphics graphics = e.Graphics;
			graphics.SmoothingMode = SmoothingMode.AntiAlias;
			using (GraphicsPath path = Round(new Rectangle(0, 0, Width - 1, Height - 1), S(16)))
			{
				using Pen pen = new Pen(line, ratio);
				graphics.DrawPath(pen, path);
				graphics.DrawLine(pen, S(17), S(292), S(373), S(292));
			}
			Caption(graphics, "本机操作权限", heading, R(20, 13, 162, 27), ink);
			TextRenderer.DrawText(graphics, "授权仅在本机生效", detail, R(220, 12, 149, 22), muted, TextFormatFlags.Right | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
			Caption(graphics, "内置 Codex 和 Claude Code 共用设置。后台重试不会取得完全访问。改为请求批准会收回已有本机授权，取消不影响当前任务。", detail, R(20, 236, 350, 55), muted);
		}

		protected override void Dispose(bool disposing)
		{
			base.Dispose(disposing);
			if (disposing)
			{
				heading.Dispose();
				body.Dispose();
				detail.Dispose();
				rowName.Dispose();
			}
		}
	}

	private class Permit
	{
		internal string id;

		internal string root;

		internal string app;

		internal string model;

		internal bool writable;

		internal bool full;

		internal DateTime until;

		internal int remaining = 80;

		internal Process program;

		internal Dictionary<string, AutomationElement> controls = new Dictionary<string, AutomationElement>();
	}

	private struct FileMeta
	{
		public uint attr;

		public System.Runtime.InteropServices.ComTypes.FILETIME created;

		public System.Runtime.InteropServices.ComTypes.FILETIME access;

		public System.Runtime.InteropServices.ComTypes.FILETIME change;

		public uint volume;

		public uint high;

		public uint low;

		public uint links;

		public uint hiId;

		public uint loId;
	}

	private const string Channel = "朗夜帧学员版";

	private const string CaptionPrefix = "langye-caption-v1:";

	private static readonly string Profile = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "朗夜帧剪辑室-防篡改内测", "本机操作");

	private static readonly string Root = Path.GetDirectoryName(typeof(Studio).Assembly.Location);

	private readonly Form owner;

	private readonly object pipeLock = new object();

	private NamedPipeServerStream listener;

	private volatile bool disposed;

	private WebView2 browser;

	private CoreWebView2 core;

	private SiteDock webDock;

	private string origin;

	private CaptionFrame caption;

	private bool captionOffered;

	private bool captionReady;

	private readonly string localPipe;

	private readonly Button stopLocal = Btn("停止本机操作");

	private string accessMode = "";

	private string manualText = "";

	private DateTime manualExpiry;

	private readonly Dictionary<string, Submission> submissions = new Dictionary<string, Submission>();

	private readonly Dictionary<string, Permit> permits = new Dictionary<string, Permit>();

	private readonly System.Windows.Forms.Timer accessExpiry = new System.Windows.Forms.Timer();

	private readonly Dictionary<string, Submission> codexInputs = new Dictionary<string, Submission>();

	private string lastRoot = "";

	private string lastApp = "";

	private Form pendingAccess;

	private string pendingId;

	private readonly object localGuard = new object();

	private readonly object toolLock = new object();

	private static readonly Regex safeText = new Regex("\\.(txt|md|csv|tsv|srt|vtt|ass|lrc|json|xml|edl|fcpxml|log)$", RegexOptions.IgnoreCase);

	private static readonly Regex safeMedia = new Regex("\\.(mp4|mkv|mov|avi|webm|m4v|wav|mp3|aac|flac|ogg|m4a|jpg|jpeg|png|webp|bmp|gif|tif|tiff|aep|prproj|psd|pdf|docx|pptx|xlsx)$", RegexOptions.IgnoreCase);

	private static readonly Regex denyNames = new Regex("(^\\.|^~|^con$|^(prn|aux|nul|com[0-9]|lpt[0-9])($|\\.)|password|passwd|credential|cookie|private.?key|secret|token|api.?key|^auth\\.|^config\\.|^(AppData|ProgramData|Windows|Users|Program Files( \\(x86\\))?|start menu|startup|System Volume Information|node_modules|\\$recycle.bin)$|密钥|密码|凭据|账户|授权码|[\\x00-\\x1f\\u202a-\\u202e\\u2066-\\u2069])", RegexOptions.IgnoreCase);

	private string ModeFile => Path.Combine(Profile, "本机权限.dpapi");

	private static Button Btn(string title)
	{
		Button button = new Button();
		button.Text = title;
		button.AutoSize = true;
		button.FlatStyle = FlatStyle.Flat;
		button.ForeColor = Color.White;
		button.BackColor = Color.FromArgb(39, 53, 75);
		button.Padding = new Padding(10, 2, 10, 2);
		button.Cursor = Cursors.Hand;
		Button button2 = button;
		button2.FlatAppearance.BorderSize = 0;
		return button2;
	}

	internal Studio(Form form, string pipe)
	{
		owner = form;
		localPipe = pipe;
		Panel panel = new Panel
		{
			Dock = DockStyle.Top,
			Height = 37,
			Visible = false,
			Padding = new Padding(8, 3, 8, 3),
			BackColor = Color.FromArgb(18, 22, 32),
			AccessibleName = "朗夜帧 AI 本机权限"
		};
		panel.Controls.Add(new Label
		{
			Text = "朗夜帧 AI 正在操作本机",
			ForeColor = Color.LightSteelBlue,
			Dock = DockStyle.Left,
			AutoSize = true,
			TextAlign = ContentAlignment.MiddleLeft,
			Padding = new Padding(4, 5, 0, 0)
		});
		SetupLocalAccess(panel);
		owner.Controls.Add(panel);
		panel.SendToBack();
		owner.FormClosed += Closed;
		owner.ControlAdded += Added;
		foreach (Control control in owner.Controls)
		{
			Attach(control as WebView2);
		}
		StartLocalBroker();
	}

	private void Added(object sender, ControlEventArgs args)
	{
		Attach(args.Control as WebView2);
	}

	private void Attach(WebView2 view)
	{
		if (browser == null && view != null && !view.IsDisposed)
		{
			browser = view;
			browser.CoreWebView2InitializationCompleted += Ready;
			if (view.CoreWebView2 != null)
			{
				Register();
			}
		}
	}

	private void Ready(object sender, CoreWebView2InitializationCompletedEventArgs args)
	{
		if (!disposed && args.IsSuccess)
		{
			Register();
		}
	}

	private void Register()
	{
		if (core == null)
		{
			core = browser.CoreWebView2;
			ConfigureCaptionRegions(core.Source, starting: false);
			core.WebMessageReceived += Message;
			core.NavigationStarting += Navigating;
			core.NavigationCompleted += Loaded;
			core.ProcessFailed += CaptionFailed;
			PinEditor();
			RefreshMode();
			OfferCaption();
		}
	}

	private static string LocalOrigin(string url)
	{
		if (!Uri.TryCreate(url, UriKind.Absolute, out var result) || result.Scheme != "http" || result.Host != "127.0.0.1" || result.Port < 1024 || result.UserInfo != "")
		{
			return null;
		}
		return result.GetLeftPart(UriPartial.Authority);
	}

	private void PinEditor()
	{
		if (origin == null && core != null)
		{
			origin = LocalOrigin(core.Source);
		}
	}

	private bool TrustedWindow()
	{
		if (!disposed && core != null && origin != null)
		{
			return origin == LocalOrigin(core.Source);
		}
		return false;
	}

	private void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs args)
	{
		if (!disposed && args.IsSuccess)
		{
			PinEditor();
			RefreshMode();
			OfferCaption();
		}
	}

	private void Navigating(object sender, CoreWebView2NavigationStartingEventArgs args)
	{
		DropWebDock();
		RestoreCaption();
		ConfigureCaptionRegions(args.Uri, starting: true);
		manualText = "";
		ClearInteractive();
		ReleaseLocal();
	}

	private void Message(object sender, CoreWebView2WebMessageReceivedEventArgs args)
	{
		try
		{
			if (!TrustedWindow() || origin != LocalOrigin(args.Source))
			{
				return;
			}
			string value = args.TryGetWebMessageAsString();
			if (value == null)
			{
				return;
			}
			if (value.StartsWith("langye-site-v1:", StringComparison.Ordinal))
			{
				if (webDock == null)
				{
					webDock = new SiteDock(owner, browser, TrustedWindow);
				}
				webDock.Command(value.Substring("langye-site-v1:".Length));
			}
			else if (value.StartsWith("langye-caption-v1:", StringComparison.Ordinal))
			{
				CaptionCommand(value.Substring("langye-caption-v1:".Length));
			}
			else if (value == "langye-access-v1:read")
			{
				RefreshMode();
			}
			else if (value == "langye-access-v1:choose" || value == "langye-access-v1:choose:day")
			{
				if (pendingAccess != null || owner.IsDisposed)
				{
					return;
				}
				owner.BeginInvoke((Action)(() =>
				{
					if (TrustedWindow() && pendingAccess == null && !owner.IsDisposed)
					{
						PickAccessMode(nearby: true, value == "langye-access-v1:choose:day");
						RefreshMode();
					}
				}));
			}
			else if (value.StartsWith("langye-codex-turn-v1:", StringComparison.Ordinal))
			{
				MarkCodexInput(value.Substring("langye-codex-turn-v1:".Length));
			}
			else if (value.StartsWith("langye-manual-task-v1:", StringComparison.Ordinal))
			{
				MarkManualRequest(value.Substring("langye-manual-task-v1:".Length));
			}
			else if (value.StartsWith("langye-interactive-v2:", StringComparison.Ordinal))
			{
				MarkInteractive(value.Substring("langye-interactive-v2:".Length));
			}
		}
		catch
		{
			ClearInteractive();
			manualText = "";
		}
	}

	private void DropWebDock()
	{
		SiteDock siteDock = webDock;
		webDock = null;
		siteDock?.Dispose();
	}

	private void Closed(object sender, FormClosedEventArgs args)
	{
		Dispose();
	}

	public void Dispose()
	{
		if (disposed)
		{
			return;
		}
		disposed = true;
		DropWebDock();
		RestoreCaption();
		accessExpiry.Stop();
		accessExpiry.Dispose();
		lock (pipeLock)
		{
			if (listener != null)
			{
				listener.Dispose();
			}
			listener = null;
		}
		manualText = "";
		ClearInteractive();
		ReleaseLocal();
		owner.FormClosed -= Closed;
		owner.ControlAdded -= Added;
		if (browser != null && !browser.IsDisposed)
		{
			browser.CoreWebView2InitializationCompleted -= Ready;
			if (core != null)
			{
				core.WebMessageReceived -= Message;
				core.NavigationStarting -= Navigating;
				core.NavigationCompleted -= Loaded;
				core.ProcessFailed -= CaptionFailed;
			}
		}
	}

	private static string PreviewDecoder()
	{
		string path = Path.Combine(Root, "程序", "suite-package.json");
		Dictionary<string, object> arg = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
		string text = Str(arg, "sha256");
		Must(Regex.IsMatch(text, "\\A[0-9a-f]{64}\\z"), "工作台目录未就绪。");
		return Path.Combine(Environment.GetEnvironmentVariable("LANGYE_WORK_ROOT"), "程序缓存", "联合工作台组件", text, "素材\\运行环境\\video\\ffmpeg.exe");
	}

	private static FileStream VerifyDecoder(string file)
	{
		FileStream fileStream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read);
		try
		{
			using (SHA256 sHA = SHA256.Create())
			{
				string text = BitConverter.ToString(sHA.ComputeHash(fileStream)).Replace("-", "");
				Must(text == "3256173F3F8BFFD7DF12227C68ADF68025EDB1832273A9530688A7BB1ED8EDEC", "工作台视频组件校验失败，请修复安装。");
			}
			return fileStream;
		}
		catch
		{
			fileStream.Dispose();
			throw;
		}
	}

	private void ConfigureCaptionRegions(string target, bool starting)
	{
		captionReady = false;
		if (disposed || core == null || owner.IsDisposed)
		{
			return;
		}
		try
		{
			string text = LocalOrigin(target);
			bool flag = (!starting && (string.IsNullOrEmpty(target) || target == "about:blank")) || (text != null && (origin == null || origin == text));
			CoreWebView2Settings settings = core.Settings;
			if (settings.IsNonClientRegionSupportEnabled != flag)
			{
				settings.IsNonClientRegionSupportEnabled = flag;
			}
			captionReady = flag && settings.IsNonClientRegionSupportEnabled;
		}
		catch
		{
			captionReady = false;
		}
	}

	private void OfferCaption()
	{
		if (!captionReady || !TrustedWindow() || owner.IsDisposed || !owner.IsHandleCreated || !owner.ControlBox || !owner.MaximizeBox || !owner.MinimizeBox || owner.FormBorderStyle != FormBorderStyle.Sizable)
		{
			return;
		}
		try
		{
			if (core.Settings.IsNonClientRegionSupportEnabled)
			{
				captionOffered = true;
				core.PostWebMessageAsString("langye-caption-v1:available");
			}
		}
		catch
		{
			captionOffered = false;
		}
	}

	private void CaptionCommand(string command)
	{
		if (owner.IsDisposed || !owner.IsHandleCreated)
		{
			return;
		}
		if (command == "probe")
		{
			OfferCaption();
		}
		else if (command == "release")
		{
			RestoreCaption();
		}
		else
		{
			if (!captionOffered)
			{
				return;
			}
			if (command == "ready")
			{
				try
				{
					if (caption == null)
					{
						caption = new CaptionFrame();
						caption.Attach(owner, CaptionChanged);
					}
					CaptionChanged();
					return;
				}
				catch
				{
					RestoreCaption();
					return;
				}
			}
			if (caption != null && owner.Enabled)
			{
				caption.Command(command);
			}
		}
	}

	private void CaptionChanged()
	{
		if (caption == null || !TrustedWindow())
		{
			return;
		}
		try
		{
			FileVersionInfo versionInfo = FileVersionInfo.GetVersionInfo(Application.ExecutablePath);
			string text = versionInfo.FileMajorPart + "." + versionInfo.FileMinorPart + "." + versionInfo.FileBuildPart;
			core.PostWebMessageAsString("langye-caption-v1:" + (caption.Zoomed ? "maximized:" : "normal:") + text);
		}
		catch
		{
			RestoreCaption();
		}
	}

	private void CaptionFailed(object sender, CoreWebView2ProcessFailedEventArgs args)
	{
		DropWebDock();
		if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited || args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
		{
			RestoreCaption();
		}
	}

	private void RestoreCaption()
	{
		captionOffered = false;
		CaptionFrame captionFrame = caption;
		caption = null;
		if (captionFrame == null)
		{
			return;
		}
		captionFrame.Dispose();
		try
		{
			if (TrustedWindow())
			{
				core.PostWebMessageAsString("langye-caption-v1:native");
			}
		}
		catch
		{
		}
	}

	private static byte[] ModeSalt()
	{
		return Encoding.UTF8.GetBytes("Langye local access v1 朗夜帧学员版 " + Environment.MachineName);
	}

	private void RefreshMode()
	{
		try
		{
			if (TrustedWindow())
			{
				string mode;
				if (accessMode == "full")
				{
					mode = "full";
				}
				else
				{
					mode = ((accessMode == "ask") ? "ask" : "choose");
				}
				var obj = new
				{
					type = "langye-access-v1",
					mode = mode,
					manualChat = (accessMode == "full" && SavedValue() == "full-chat-v2")
				};
				core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(obj));
			}
		}
		catch (InvalidOperationException)
		{
		}
		catch (COMException)
		{
		}
	}

	private string SavedValue()
	{
		try
		{
			byte[] bytes = ProtectedData.Unprotect(File.ReadAllBytes(ModeFile), ModeSalt(), DataProtectionScope.CurrentUser);
			string text = Encoding.UTF8.GetString(bytes);
			switch (text)
			{
			case "full":
			case "full-chat-v2":
			case "ask":
				return text;
			}
		}
		catch
		{
		}
		return "";
	}

	private string ReadMode()
	{
		string text = SavedValue();
		if (!(text == "full-chat-v2"))
		{
			return text;
		}
		return "full";
	}

	private void SetMode(string value)
	{
		if (value != "ask" && value != "full")
		{
			throw new InvalidOperationException();
		}
		Directory.CreateDirectory(Profile);
		string text = ModeFile + "." + Guid.NewGuid().ToString("N") + ".tmp";
		byte[] bytes = ProtectedData.Protect(Encoding.UTF8.GetBytes((value == "full") ? "full-chat-v2" : value), ModeSalt(), DataProtectionScope.CurrentUser);
		File.WriteAllBytes(text, bytes);
		if (File.Exists(ModeFile))
		{
			File.Replace(text, ModeFile, null);
		}
		else
		{
			File.Move(text, ModeFile);
		}
		if (value != accessMode)
		{
			ClearInteractive();
			manualText = "";
			if (value == "ask")
			{
				RetirePermits(null);
			}
		}
		accessMode = value;
		RefreshMode();
	}

	private bool PickAccessMode(bool nearby = false, bool light = false)
	{
		Point position = Cursor.Position;
		Rectangle workingArea = (nearby ? Screen.FromPoint(position) : Screen.FromControl(owner)).WorkingArea;
		float val;
		using (Graphics graphics = owner.CreateGraphics())
		{
			val = graphics.DpiX / 96f;
		}
		val = Math.Min(val, Math.Min((float)(workingArea.Width - 16) / 390f, (float)(workingArea.Height - 16) / 349f));
		AccessSheet d = new AccessSheet(val, light, accessMode);
		try
		{
			d.StartPosition = FormStartPosition.CenterParent;
			if (nearby)
			{
				d.Place(workingArea, position);
				d.Deactivate += (object param0, EventArgs param1) =>
				{
					if (d.Visible && d.DialogResult == DialogResult.None)
					{
						d.DialogResult = DialogResult.Cancel;
					}
				};
			}
			pendingAccess = d;
			try
			{
				if (d.ShowDialog(owner) != DialogResult.OK || disposed || !TrustedWindow())
				{
					return false;
				}
				try
				{
					SetMode(d.Full ? "full" : "ask");
					return true;
				}
				catch
				{
					MessageBox.Show(owner, "权限保存失败，原设置未改变。", owner.Text);
					return false;
				}
			}
			finally
			{
				pendingAccess = null;
			}
		}
		finally
		{
			if (d != null)
			{
				((IDisposable)d).Dispose();
			}
		}
	}

	private void MarkManualRequest(string text)
	{
		if (!string.IsNullOrWhiteSpace(text) && text.Length <= 6000)
		{
			manualText = text.Trim().Replace("\r\n", "\n");
			manualExpiry = DateTime.UtcNow.AddSeconds(60.0);
		}
	}

	private static string TextDigest(string text)
	{
		using SHA256 sHA = SHA256.Create();
		return Convert.ToBase64String(sHA.ComputeHash(Encoding.UTF8.GetBytes(text.Trim().Replace("\r\n", "\n"))));
	}

	private void ClearInteractive()
	{
		submissions.Clear();
		codexInputs.Clear();
	}

	private static string CodexDigest(Dictionary<string, object> a)
	{
		List<string> list = new List<string>();
		string[] array = new string[7] { "mode", "project", "folder", "thread", "model", "attachments", "text" };
		foreach (string key in array)
		{
			string text = Str(a, key);
			list.Add(text.Length.ToString(CultureInfo.InvariantCulture) + ":" + text);
		}
		return TextDigest(string.Concat(list));
	}

	private void MarkCodexInput(string raw)
	{
		if (raw.Length > 190000)
		{
			return;
		}
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		javaScriptSerializer.MaxJsonLength = 190000;
		javaScriptSerializer.RecursionLimit = 3;
		Dictionary<string, object> dictionary = javaScriptSerializer.Deserialize<Dictionary<string, object>>(raw);
		string text = Str(dictionary, "id");
		string text2 = Str(dictionary, "mode");
		bool flag = text2 == "full" && Str(dictionary, "project") == "" && Path.GetFileName(Str(dictionary, "folder")) == "无项目工作区";
		if (Guid.TryParseExact(text, "D", out var result) && (flag || Guid.TryParseExact(Str(dictionary, "project"), "D", out result)) && (!(text2 != "project") || !(text2 != "full")) && Str(dictionary, "text").Length >= 1 && Str(dictionary, "text").Length <= 50000)
		{
			PruneAccess();
			if (codexInputs.Count < 20 && !codexInputs.ContainsKey(text))
			{
				codexInputs.Add(text, new Submission
				{
					digest = CodexDigest(dictionary),
					until = DateTime.UtcNow.AddMinutes(2.0)
				});
			}
		}
	}

	private object ConfirmCodexInput(string ticket, Dictionary<string, object> a)
	{
		string text = Str(a, "id");
		PruneAccess();
		Must(TrustedWindow() && pendingAccess == null, "请回到朗夜帧窗口，先处理其他授权提示。");
		Must(codexInputs.TryGetValue(text, out var value) && value.digest == CodexDigest(a), "请在「我的对话」中手动发送并确认本轮权限。");
		codexInputs.Remove(text);
		bool flag = Str(a, "mode") == "full";
		string text2 = Str(a, "folder");
		Must(text2.Length > 3 && text2.Length < 2048 && Path.IsPathRooted(text2) && Directory.Exists(text2), "项目文件夹不可用。");
		if (flag && accessMode == "full" && SavedValue() == "full-chat-v2")
		{
			return new
			{
				approved = true,
				mode = "full",
				id = text
			};
		}
		string text3 = (flag ? "完全访问" : "编辑项目");
		Form d = new Form
		{
			Text = "朗夜帧 · 本机 Codex 权限",
			ClientSize = new Size(576, 382),
			FormBorderStyle = FormBorderStyle.FixedDialog,
			StartPosition = FormStartPosition.CenterParent,
			ShowInTaskbar = false,
			MinimizeBox = false,
			MaximizeBox = false,
			Font = new Font("Microsoft YaHei UI", 9f),
			BackColor = Color.FromArgb(24, 28, 40),
			ForeColor = Color.White
		};
		try
		{
			Label label = new Label();
			label.Text = "本轮允许 Codex " + text3 + "？";
			label.Left = 22;
			label.Top = 18;
			label.Height = 34;
			label.Width = 532;
			label.Font = new Font("Microsoft YaHei UI", 13f, FontStyle.Bold);
			Label label2 = label;
			Label label3 = new Label();
			label3.Left = 22;
			label3.Top = 57;
			label3.Width = 532;
			label3.Height = 56;
			label3.ForeColor = (flag ? Color.LightSalmon : Color.LightSteelBlue);
			label3.Text = (flag ? "可在项目外读写或删除文件、运行程序和联网。只在信任本条消息、项目内容和附件时允许。" : "允许本轮在所选项目内写文件、运行命令。命令不能联网。工具和系统策略仍然生效。");
			Label label4 = label3;
			TextBox textBox = new TextBox();
			textBox.Left = 22;
			textBox.Top = 115;
			textBox.Width = 532;
			textBox.Height = 183;
			textBox.ReadOnly = true;
			textBox.Multiline = true;
			textBox.ScrollBars = ScrollBars.Vertical;
			textBox.BackColor = Color.FromArgb(33, 40, 57);
			textBox.ForeColor = Color.White;
			textBox.BorderStyle = BorderStyle.FixedSingle;
			textBox.Text = "项目目录  " + text2 + "\r\n模型  " + Str(a, "model") + "    图片数  " + Str(a, "attachments") + "\r\n\r\n" + Str(a, "text").Replace("\r\n", "\n").Replace("\n", "\r\n");
			TextBox textBox2 = textBox;
			Button cancel = Btn("取消");
			cancel.Left = 288;
			cancel.Top = 324;
			cancel.DialogResult = DialogResult.Cancel;
			Button button = Btn(flag ? "仅此轮完全访问" : "仅此轮允许编辑");
			button.Left = 390;
			button.Top = 324;
			button.BackColor = (flag ? Color.FromArgb(137, 56, 38) : Color.FromArgb(48, 87, 160));
			button.DialogResult = DialogResult.OK;
			d.CancelButton = cancel;
			d.AcceptButton = cancel;
			d.Controls.AddRange(new Control[5] { label2, label4, textBox2, cancel, button });
			d.Shown += (object param0, EventArgs param1) =>
			{
				cancel.Focus();
			};
			System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
			timer.Interval = 100000;
			using System.Windows.Forms.Timer timer2 = timer;
			timer2.Tick += (object param0, EventArgs param1) =>
			{
				d.DialogResult = DialogResult.Cancel;
			};
			pendingAccess = d;
			pendingId = ticket;
			timer2.Start();
			try
			{
				Must(d.ShowDialog(owner) == DialogResult.OK && TrustedWindow(), "本轮未获授权，消息没有发送。");
			}
			finally
			{
				timer2.Stop();
				pendingId = null;
				pendingAccess = null;
			}
		}
		finally
		{
			if (d != null)
			{
				((IDisposable)d).Dispose();
			}
		}
		return new
		{
			approved = true,
			mode = Str(a, "mode"),
			id = text
		};
	}

	private void ForgetClaim(string ticket)
	{
		string text = null;
		foreach (KeyValuePair<string, Submission> submission in submissions)
		{
			if (submission.Value.ticket == ticket)
			{
				text = submission.Key;
				break;
			}
		}
		if (text != null)
		{
			submissions.Remove(text);
		}
	}

	private void PruneAccess()
	{
		DateTime utcNow = DateTime.UtcNow;
		List<string> list = new List<string>();
		foreach (KeyValuePair<string, Submission> codexInput in codexInputs)
		{
			if (codexInput.Value.until <= utcNow)
			{
				list.Add(codexInput.Key);
			}
		}
		foreach (string item in list)
		{
			codexInputs.Remove(item);
		}
		list.Clear();
		foreach (KeyValuePair<string, Submission> submission in submissions)
		{
			if (submission.Value.until <= utcNow)
			{
				list.Add(submission.Key);
			}
		}
		foreach (string item2 in list)
		{
			submissions.Remove(item2);
		}
		list.Clear();
		lock (localGuard)
		{
			foreach (KeyValuePair<string, Permit> permit in permits)
			{
				if (permit.Value.until <= utcNow)
				{
					list.Add(permit.Key);
				}
			}
		}
		foreach (string item3 in list)
		{
			RetirePermits(item3, expiredOnly: true);
		}
		if (manualExpiry <= utcNow)
		{
			manualText = "";
		}
	}

	private void MarkInteractive(string raw)
	{
		if (raw.Length > 140000)
		{
			return;
		}
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		javaScriptSerializer.MaxJsonLength = 140000;
		javaScriptSerializer.RecursionLimit = 3;
		Dictionary<string, object> arg = javaScriptSerializer.Deserialize<Dictionary<string, object>>(raw);
		string text = Str(arg, "id");
		string text2 = Str(arg, "model");
		string text3 = Str(arg, "text").Trim().Replace("\r\n", "\n");
		if (Guid.TryParseExact(text, "D", out var _) && text3.Length != 0 && text3.Length <= 30000 && text2.StartsWith("platform/", StringComparison.Ordinal))
		{
			PruneAccess();
			if (!submissions.ContainsKey(text))
			{
				submissions.Add(text, new Submission
				{
					model = text2,
					digest = TextDigest(text3),
					until = DateTime.UtcNow.AddMinutes(2.0)
				});
			}
		}
	}

	private object ClaimInteractive(string ticket, Dictionary<string, object> a)
	{
		PruneAccess();
		if (!submissions.TryGetValue(Str(a, "id"), out var value) || value.ticket != null || value.model != Str(a, "route") || value.digest != TextDigest(Str(a, "text")))
		{
			return new
			{
				mode = "none"
			};
		}
		foreach (Submission value3 in submissions.Values)
		{
			if (value3.ticket == ticket)
			{
				return new
				{
					mode = "none"
				};
			}
		}
		lock (localGuard)
		{
			if (permits.ContainsKey(ticket))
			{
				return new
				{
					mode = "none"
				};
			}
		}
		value.ticket = ticket;
		value.until = DateTime.UtcNow.AddHours(4.0);
		string text = SavedValue();
		if (text == "full-chat-v2" && accessMode == "full" && a.TryGetValue("bindFull", out var value2) && true.Equals(value2))
		{
			Must(TrustedWindow(), "本机操作窗口已关闭。");
			submissions.Remove(Str(a, "id"));
			RegisterPermit(new Permit
			{
				id = ticket,
				full = true,
				model = "GPT-6.3 Astra",
				until = DateTime.UtcNow.AddMinutes(15.0)
			});
			return new
			{
				mode = "full",
				bound = true
			};
		}
		string mode;
		if (text == "full-chat-v2" && accessMode == "full")
		{
			mode = "full";
		}
		else
		{
			mode = ((text == "ask") ? "ask" : "choose");
		}
		return new { mode };
	}

	private static string Str(Dictionary<string, object> arg, string key)
	{
		if (!arg.TryGetValue(key, out var value) || !(value is string))
		{
			return "";
		}
		return (string)value;
	}

	private static void Must(bool ok, string message)
	{
		if (!ok)
		{
			throw new InvalidOperationException(message);
		}
	}

	private void SetupLocalAccess(Panel head)
	{
		accessMode = ReadMode();
		stopLocal.Dock = DockStyle.Right;
		stopLocal.Visible = false;
		stopLocal.BackColor = Color.FromArgb(122, 62, 44);
		stopLocal.Click += (object param0, EventArgs param1) =>
		{
			ClearInteractive();
			manualText = "";
			ReleaseLocal();
		};
		head.Controls.Add(stopLocal);
		accessExpiry.Interval = 15000;
		accessExpiry.Tick += (object param0, EventArgs param1) =>
		{
			PruneAccess();
		};
		accessExpiry.Start();
	}

	private void ReflectPermits()
	{
		if (!disposed)
		{
			int count;
			lock (localGuard)
			{
				count = permits.Count;
			}
			stopLocal.Text = ((count > 1) ? ("停止全部本机操作（" + count + "）") : "停止本机操作");
			stopLocal.Visible = count > 0;
			stopLocal.Parent.Visible = count > 0;
		}
	}

	private void RegisterPermit(Permit p)
	{
		Must(!disposed && TrustedWindow(), "本机操作窗口已关闭。");
		lock (localGuard)
		{
			Must(!permits.ContainsKey(p.id), "本次授权已使用。");
			permits.Add(p.id, p);
		}
		ReflectPermits();
	}

	private void RetirePermits(string ticket, bool expiredOnly = false)
	{
		lock (localGuard)
		{
			if (ticket == null)
			{
				foreach (Permit value2 in permits.Values)
				{
					if (value2.program != null)
					{
						value2.program.Dispose();
					}
				}
				permits.Clear();
			}
			else
			{
				if (!permits.TryGetValue(ticket, out var value) || (expiredOnly && value.until > DateTime.UtcNow))
				{
					return;
				}
				permits.Remove(ticket);
				if (value.program != null)
				{
					value.program.Dispose();
				}
			}
		}
		ReflectPermits();
	}

	private void ReleaseLocal(string ticket = null)
	{
		if (ticket != null)
		{
			ForgetClaim(ticket);
		}
		RetirePermits(ticket);
		if (pendingAccess != null && (ticket == null || pendingId == ticket))
		{
			pendingAccess.DialogResult = DialogResult.Cancel;
		}
	}

	private void Require(Permit p)
	{
		lock (localGuard)
		{
			Must(p != null && permits.TryGetValue(p.id, out var value) && value == p && p.until > DateTime.UtcNow, "本次授权已结束。");
		}
	}

	private Permit FindPermit(string id, bool renew)
	{
		lock (localGuard)
		{
			permits.TryGetValue(id, out var value);
			Require(value);
			if (renew && value.full)
			{
				value.until = DateTime.UtcNow.AddMinutes(15.0);
			}
			return value;
		}
	}

	private T OnWindow<T>(Func<T> fn)
	{
		return (T)owner.Invoke(fn);
	}

	private void StartLocalBroker()
	{
		PipeSecurity security = new PipeSecurity();
		security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
		security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
		security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
		Task.Run(() =>
		{
			while (!disposed && !owner.IsDisposed)
			{
				NamedPipeServerStream namedPipeServerStream = null;
				try
				{
					namedPipeServerStream = new NamedPipeServerStream(localPipe, PipeDirection.InOut, 8, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 8192, 8192, security);
					lock (pipeLock)
					{
						if (disposed)
						{
							namedPipeServerStream.Dispose();
							break;
						}
						listener = namedPipeServerStream;
					}
					namedPipeServerStream.WaitForConnection();
					lock (pipeLock)
					{
						if (listener == namedPipeServerStream)
						{
							listener = null;
						}
					}
					if (disposed)
					{
						namedPipeServerStream.Dispose();
						break;
					}
					NamedPipeServerStream stream = namedPipeServerStream;
					namedPipeServerStream = null;
					Task.Run(() =>
					{
						LocalRequest(stream);
					});
				}
				catch
				{
					namedPipeServerStream?.Dispose();
					Thread.Sleep(120);
				}
			}
		});
	}

	private void LocalRequest(NamedPipeServerStream pipe)
	{
		using (pipe)
		{
			try
			{
				JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
				javaScriptSerializer.MaxJsonLength = 1500000;
				javaScriptSerializer.RecursionLimit = 8;
				JavaScriptSerializer javaScriptSerializer2 = javaScriptSerializer;
				byte[] array = new byte[4];
				BinaryReader binaryReader = new BinaryReader(pipe, Encoding.UTF8, leaveOpen: true);
				int num = binaryReader.ReadInt32();
				if (num < 2 || num > 280000)
				{
					return;
				}
				array = binaryReader.ReadBytes(num);
				if (array.Length != num)
				{
					return;
				}
				Dictionary<string, object> args = javaScriptSerializer2.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(array));
				string id = Str(args, "ticket");
				if (!Regex.IsMatch(id, "\\A[0-9a-f]{64}\\z"))
				{
					return;
				}
				string text = Str(args, "op");
				object result;
				try
				{
					switch (text)
					{
					case "claim":
						result = OnWindow(() => ClaimInteractive(id, args));
						break;
					case "codexTurn":
						result = OnWindow(() => ConfirmCodexInput(id, args));
						break;
					case "authorize":
						result = OnWindow(() => Grant(id, args));
						break;
					case "finish":
						result = OnWindow(() =>
						{
							ReleaseLocal(id);
							return new
							{
								closed = true
							};
						});
						break;
					case "alive":
						FindPermit(id, renew: true);
						result = new
						{
							active = true
						};
						break;
					default:
						lock (toolLock)
						{
							Permit permit = FindPermit(id, renew: false);
							Must(!permit.full && --permit.remaining >= 0, "本次操作不可用。");
							result = UseLocal(permit, args);
							Require(permit);
						}
						break;
					}
					result = new
					{
						ok = true,
						result = result
					};
				}
				catch (Exception ex)
				{
					Exception baseException = ex.GetBaseException();
					result = new
					{
						ok = false,
						error = ((baseException is InvalidOperationException && baseException.GetType() == typeof(InvalidOperationException) && !baseException.Message.Contains(":\\")) ? baseException.Message : "本机操作未完成。请检查文件、软件和本次授权。")
					};
				}
				byte[] bytes = Encoding.UTF8.GetBytes(javaScriptSerializer2.Serialize(result) + "\n");
				pipe.Write(bytes, 0, bytes.Length);
			}
			catch
			{
			}
		}
	}

	private object Grant(string id, Dictionary<string, object> a)
	{
		Must(!disposed && TrustedWindow(), "请从本机剪辑台主窗口发送。");
		string model = Str(a, "model");
		string text = Str(a, "text");
		Must(model == "GPT-6.3 Astra" || model == "Claude Opus 5.6", "模型未确认。");
		string text2 = ((model == "GPT-6.3 Astra") ? "朗叶帧动效模型标准版" : "朗叶帧动效模型专业版");
		bool flag = Str(a, "scope") == "interactive";
		Must(text.Trim().Length > 0 && text.Length <= (flag ? 30000 : 6000), "请输入一条简短、具体的本机操作指令。");
		PruneAccess();
		lock (localGuard)
		{
			Must(!permits.ContainsKey(id), "本次授权已使用。");
		}
		if (pendingAccess != null)
		{
			if (a.TryGetValue("waitDialog", out var value) && true.Equals(value))
			{
				return new
				{
					waitingForDialog = true
				};
			}
			throw new InvalidOperationException("有待确认的本机授权窗口，请先处理该窗口。");
		}
		if (flag)
		{
			string key = Str(a, "id");
			Must(submissions.TryGetValue(key, out var value2) && value2.ticket == id && value2.until > DateTime.UtcNow && value2.model == Str(a, "route") && value2.digest == TextDigest(text), "本条消息的权限已结束，请重新确认。");
			submissions.Remove(key);
		}
		bool flag2 = flag || (manualExpiry >= DateTime.UtcNow && manualText == text.Trim().Replace("\r\n", "\n"));
		manualText = "";
		if (flag2 && (accessMode == "" || (flag && accessMode == "full" && SavedValue() != "full-chat-v2")))
		{
			pendingId = id;
			try
			{
				Must(PickAccessMode(), "已取消授权，未执行本机操作。");
			}
			finally
			{
				pendingId = null;
			}
		}
		if (flag2 && accessMode == "full" && ReadMode() == "full" && (!flag || SavedValue() == "full-chat-v2"))
		{
			RegisterPermit(new Permit
			{
				id = id,
				full = true,
				model = model,
				until = DateTime.UtcNow.AddMinutes(15.0)
			});
			return new
			{
				full = true,
				write = true,
				software = ""
			};
		}
		Form d = new Form
		{
			Text = "朗夜帧 · 允许本次本机操作",
			ClientSize = new Size(606, 478),
			FormBorderStyle = FormBorderStyle.FixedDialog,
			MinimizeBox = false,
			MaximizeBox = false,
			ShowInTaskbar = false,
			StartPosition = FormStartPosition.CenterParent,
			Font = owner.Font,
			BackColor = Color.FromArgb(22, 29, 42),
			ForeColor = Color.White
		};
		try
		{
			Action<int, string> action = (int y, string s) =>
			{
				d.Controls.Add(new Label
				{
					Text = s,
					Left = 22,
					Top = y,
					Height = 23,
					Width = 560,
					ForeColor = Color.FromArgb(215, 230, 250)
				});
			};
			action(18, text2 + "    /    仅限这条消息，最长 15 分钟");
			TextBox textBox = new TextBox();
			textBox.Text = text;
			textBox.ReadOnly = true;
			textBox.Multiline = true;
			textBox.ScrollBars = ScrollBars.Vertical;
			textBox.Left = 22;
			textBox.Top = 46;
			textBox.Width = 560;
			textBox.Height = 73;
			TextBox textBox2 = textBox;
			action(136, "允许访问的工作文件夹（含子文件夹）");
			TextBox folder = new TextBox
			{
				Left = 22,
				Top = 163,
				Width = 440,
				Text = lastRoot,
				AccessibleName = "工作文件夹"
			};
			Button button = Btn("选文件夹");
			button.Left = 472;
			button.Top = 158;
			button.Click += (object param0, EventArgs param1) =>
			{
				using FolderBrowserDialog folderBrowserDialog = new FolderBrowserDialog
				{
					Description = "选择本次工作文件夹",
					SelectedPath = folder.Text
				};
				if (folderBrowserDialog.ShowDialog(d) == DialogResult.OK)
				{
					folder.Text = folderBrowserDialog.SelectedPath;
				}
			};
			bool writable = false;
			Button edit = Btn("□  允许写入和整理文件");
			edit.Left = 22;
			edit.Top = 195;
			edit.Click += (object param0, EventArgs param1) =>
			{
				writable = !writable;
				edit.Text = (writable ? "✓  " : "□  ") + "允许写入和整理文件";
				edit.BackColor = (writable ? Color.FromArgb(32, 104, 96) : Color.FromArgb(39, 53, 75));
			};
			d.Controls.Add(new Label
			{
				Left = 270,
				Top = 203,
				AutoSize = true,
				Text = "替换、改名会再次询问"
			});
			action(239, "允许打开和操作的软件（可选，选择 .exe 文件）");
			TextBox app = new TextBox
			{
				Left = 22,
				Top = 266,
				Width = 440,
				AccessibleName = "软件路径"
			};
			Button button2 = Btn("选软件");
			button2.Left = 472;
			button2.Top = 261;
			button2.Click += (object param0, EventArgs param1) =>
			{
				using OpenFileDialog openFileDialog = new OpenFileDialog
				{
					Title = "选择你信任的桌面软件",
					Filter = "应用程序|*.exe",
					CheckFileExists = true,
					FileName = lastApp
				};
				if (openFileDialog.ShowDialog(d) == DialogResult.OK)
				{
					app.Text = openFileDialog.FileName;
				}
			};
			Label label = new Label();
			label.Left = 22;
			label.Top = 310;
			label.Width = 560;
			label.Height = 67;
			label.ForeColor = Color.FromArgb(172, 204, 234);
			label.Text = "所选模型会收到读取的文件名、文字、预览画面或控件名称。\n文件夹默认只读。获准打开的软件按你的 Windows 账号权限运行。\n你可以随时停止，已经完成的操作会保留。";
			Label label2 = label;
			Label warning = new Label
			{
				Left = 22,
				Top = 375,
				Height = 35,
				Width = 560,
				ForeColor = Color.FromArgb(255, 190, 130)
			};
			Button cancel = Btn("取消");
			cancel.Left = 355;
			cancel.Top = 416;
			cancel.DialogResult = DialogResult.Cancel;
			Button button3 = Btn("仅允许本次");
			button3.Left = 465;
			button3.Top = 416;
			button3.BackColor = Color.FromArgb(45, 94, 159);
			Permit grant = null;
			button3.Click += (object param0, EventArgs param1) =>
			{
				try
				{
					string root = CheckFolder(folder.Text.Trim());
					string text3 = CheckApp(app.Text.Trim());
					grant = new Permit
					{
						id = id,
						root = root,
						app = text3,
						writable = writable,
						model = model,
						until = DateTime.UtcNow.AddMinutes(15.0)
					};
					lastRoot = root;
					if (text3 != "")
					{
						lastApp = text3;
					}
					d.DialogResult = DialogResult.OK;
				}
				catch (Exception ex)
				{
					warning.Text = ((ex is InvalidOperationException) ? ex.Message : "请检查本机文件夹和软件路径。");
				}
			};
			d.CancelButton = cancel;
			d.Controls.AddRange(new Control[10] { textBox2, folder, button, edit, app, button2, label2, warning, cancel, button3 });
			d.Shown += (object param0, EventArgs param1) =>
			{
				cancel.Focus();
			};
			pendingAccess = d;
			pendingId = id;
			try
			{
				Must(d.ShowDialog(owner) == DialogResult.OK && grant != null, "已取消授权，未执行本机操作。");
			}
			finally
			{
				pendingAccess = null;
				pendingId = null;
			}
			RegisterPermit(grant);
			return new
			{
				write = grant.writable,
				software = Path.GetFileName(grant.app)
			};
		}
		finally
		{
			if (d != null)
			{
				((IDisposable)d).Dispose();
			}
		}
	}

	private void ConfirmLocal(Permit p, string detail)
	{
		bool ok = OnWindow(() =>
		{
			Require(p);
			string text = ((p.model == "GPT-6.3 Astra") ? "朗叶帧动效模型标准版" : "朗叶帧动效模型专业版");
			return MessageBox.Show(owner, detail + "\n\n只在符合你的要求时允许。", text + " · 确认这一步", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
		});
		Require(p);
		Must(ok, "用户拒绝了这一步，停止操作，不要重试。");
	}

	[DllImport("kernel32.dll", SetLastError = true)]
	private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileMeta data);

	private static bool GoodName(string part)
	{
		if (!string.IsNullOrWhiteSpace(part) && part.Length <= 210 && part.Trim() == part && !part.EndsWith(".") && part.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && !denyNames.IsMatch(part))
		{
			return !Regex.IsMatch(part, "~\\d+(\\.|$)");
		}
		return false;
	}

	private static bool Regular(string file)
	{
		FileAttributes attributes = File.GetAttributes(file);
		return (attributes & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.Device | FileAttributes.ReparsePoint)) == 0;
	}

	private static bool Inside(string name, string dir)
	{
		dir = dir.TrimEnd('\\');
		if (!name.Equals(dir, StringComparison.OrdinalIgnoreCase))
		{
			return name.StartsWith(dir + "\\", StringComparison.OrdinalIgnoreCase);
		}
		return true;
	}

	private static string CheckFolder(string value)
	{
		Must(Regex.IsMatch(value, "^[a-zA-Z]:\\\\") && !value.Substring(2).Contains(":") && !value.Contains("/") && !value.Contains("\""), "请选择本机磁盘上的具体工作文件夹。");
		string text = Path.GetFullPath(value).TrimEnd('\\');
		Must(text.Length > 3 && Directory.Exists(text) && new DriveInfo(text.Substring(0, 1)).DriveType != DriveType.Network, "请选已有的文件夹，不能直接选整个磁盘。");
		Must(!Inside(text, Root) && !Inside(text, Environment.GetFolderPath(Environment.SpecialFolder.Windows)) && !Inside(text, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)) && !Inside(text, Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData)) && !text.Equals(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), StringComparison.OrdinalIgnoreCase), "请选择单独的素材或工作目录，不能选系统、账号或程序目录。");
		DirectoryInfo directoryInfo = new DirectoryInfo(text);
		while (directoryInfo.Parent != null)
		{
			Must((directoryInfo.Parent.Parent == null && directoryInfo.Name.Equals("Users", StringComparison.OrdinalIgnoreCase) && directoryInfo.FullName != text) || (GoodName(directoryInfo.Name) && Regular(directoryInfo.FullName)), "请避开系统目录、隐藏目录、短路径和文件夹链接。");
			directoryInfo = directoryInfo.Parent;
		}
		return text;
	}

	private static string ResolveLocal(Permit p, string rel, bool dir = false, bool create = false)
	{
		string text = CheckFolder(p.root);
		if (dir && (rel == "" || rel == "."))
		{
			return text;
		}
		Must(rel.Length > 0 && rel.Length <= 225, "请用工作文件夹内的相对路径。");
		string[] array = rel.Replace('/', '\\').Split('\\');
		for (int i = 0; i < array.Length; i++)
		{
			string text2 = array[i];
			bool flag = i == array.Length - 1;
			Must(GoodName(text2), "名称或路径不适用。请避开上级目录、密钥及隐藏文件。");
			text = Path.GetFullPath(Path.Combine(text, text2));
			Must(text.Length <= 245 && Inside(text, p.root) && !Inside(text, Root), "路径超出授权文件夹或过长。");
			if (!flag)
			{
				Must(Directory.Exists(text) && Regular(text), "子目录不存在或是链接。");
			}
			else if (create)
			{
				Must(!File.Exists(text) && !Directory.Exists(text), "同名文件或目录已存在，未覆盖。");
			}
			else
			{
				Must((dir ? Directory.Exists(text) : File.Exists(text)) && Regular(text), "文件不存在或是链接。");
			}
		}
		if (!dir)
		{
			Must(safeText.IsMatch(text) || safeMedia.IsMatch(text), "仅支持常见文稿、字幕、工程和媒体文件。");
			if (!create)
			{
				using (OpenLocal(text))
				{
				}
			}
		}
		return text;
	}

	private static FileStream OpenLocal(string path)
	{
		FileStream fileStream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
		if (GetFileInformationByHandle(fileStream.SafeFileHandle, out var data) && data.links == 1)
		{
			return fileStream;
		}
		fileStream.Dispose();
		throw new InvalidOperationException("不处理多重链接文件。");
	}

	private static bool Sensitive(string s)
	{
		return Regex.IsMatch(s, "(?i)(sk-[\\w.-]{15,}|BEGIN [A-Z ]*PRIVATE KEY|bearer\\s+[a-z\\d._-]{10,}|(?:api[_-]?key|secret|token|password|passwd|密码|密钥)[\\s\"']*[:=])");
	}

	private object UseLocal(Permit p, Dictionary<string, object> a)
	{
		string text = Str(a, "op");
		string text2 = Str(a, "path");
		string text3 = Str(a, "destination");
		switch (text)
		{
		case "list":
		{
			string path2 = ResolveLocal(p, text2, dir: true);
			List<object> list = new List<object>();
			if (!int.TryParse(Str(a, "offset"), out var result))
			{
				result = 0;
			}
			Must(result >= 0 && result <= 50000, "页码无效。");
			int num = 0;
			bool flag4 = false;
			foreach (FileSystemInfo item in new DirectoryInfo(path2).EnumerateFileSystemInfos())
			{
				Require(p);
				if (!GoodName(item.Name) || !Regular(item.FullName))
				{
					continue;
				}
				bool flag5 = item is DirectoryInfo;
				if ((flag5 || safeMedia.IsMatch(item.Name) || safeText.IsMatch(item.Name)) && num++ >= result)
				{
					if (list.Count >= 80)
					{
						flag4 = true;
						break;
					}
					list.Add(new
					{
						name = item.Name,
						folder = flag5,
						bytes = (flag5 ? 0 : ((FileInfo)item).Length)
					});
				}
			}
			return new
			{
				items = list,
				next = (flag4 ? (result + 80) : (-1))
			};
		}
		case "read":
		{
			string text11 = ResolveLocal(p, text2);
			Must(safeText.IsMatch(text11), "请读取文稿、字幕等文本文件。");
			using FileStream fileStream4 = OpenLocal(text11);
			using StreamReader streamReader = new StreamReader(fileStream4, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true), detectEncodingFromByteOrderMarks: true);
			Must(fileStream4.Length <= 256000, "文本过大，请先拆分成小文件。");
			string text12 = streamReader.ReadToEnd();
			Must(!Sensitive(text12) && !text12.Contains("\0"), "疑似包含私密数据或非文本，未交给模型。");
			Must(text12.Length <= 40000, "文本超过四万字，请先分段。");
			return new
			{
				text = text12
			};
		}
		case "preview":
			return LocalPreview(p, ResolveLocal(p, text2), Str(a, "seconds"));
		case "open":
		case "controls":
		case "invoke":
		case "set_text":
			return ApplicationTool(p, a);
		default:
			Must(p.writable, "本次只读，文件未改动。");
			switch (text)
			{
			case "mkdir":
			{
				string path = ResolveLocal(p, text2, dir: true, create: true);
				lock (localGuard)
				{
					Require(p);
					Directory.CreateDirectory(path);
				}
				return new
				{
					folder = text2
				};
			}
			case "write":
			case "replace":
			{
				string text7 = Str(a, "text");
				bool flag2 = text == "replace";
				Must(text7.Length > 0 && text7.Length <= 60000 && !Sensitive(text7) && !text7.Contains("\0"), "文本为空、过长或疑似含凭据。");
				Must(Regex.IsMatch(text2, "(?i)\\.(txt|srt|vtt|ass|lrc|md|edl|csv|tsv)$"), "仅允许写入纯文稿、剪辑表或字幕。");
				if (Regex.IsMatch(text2, "(?i)\\.(csv|tsv)$"))
				{
					Must(!Regex.IsMatch(text7, "(?m)(^|[,;\\t])\\s*\"?[=+@-]"), "表格疑似包含可执行公式。");
				}
				string text8 = ResolveLocal(p, text2, dir: false, !flag2);
				if (flag2)
				{
					ConfirmLocal(p, "替换这个文件并保留原件备份？\n" + text8 + "\n\n新内容开头\n" + text7.Substring(0, Math.Min(220, text7.Length)));
				}
				lock (localGuard)
				{
					Require(p);
					text8 = ResolveLocal(p, text2, dir: false, !flag2);
					string text9 = Path.Combine(Path.GetDirectoryName(text8), ".ly-" + Guid.NewGuid().ToString("N") + ".tmp");
					string text10 = text8 + "." + Guid.NewGuid().ToString("N").Substring(0, 10) + ".bak";
					bool flag3 = false;
					try
					{
						using (FileStream fileStream3 = new FileStream(text9, FileMode.CreateNew, FileAccess.Write, FileShare.None))
						{
							flag3 = true;
							byte[] bytes = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false).GetBytes(text7);
							fileStream3.Write(bytes, 0, bytes.Length);
							fileStream3.Flush(flushToDisk: true);
						}
						if (flag2)
						{
							File.Replace(text9, text8, text10);
						}
						else
						{
							File.Move(text9, text8);
						}
						flag3 = false;
					}
					finally
					{
						if (flag3)
						{
							try
							{
								File.Delete(text9);
							}
							catch
							{
							}
						}
					}
					return new
					{
						written = text2,
						characters = text7.Length,
						backup = (flag2 ? Path.GetFileName(text10) : null)
					};
				}
			}
			case "rename":
			case "copy":
			{
				Must(Path.GetExtension(text2).Equals(Path.GetExtension(text3), StringComparison.OrdinalIgnoreCase), "请保留原来的文件类型。");
				string text4 = ResolveLocal(p, text2);
				string text5 = ResolveLocal(p, text3, dir: false, create: true);
				if (text == "rename")
				{
					ConfirmLocal(p, "移动或重命名文件？\n" + text4 + "\n→ " + text5);
				}
				Require(p);
				text4 = ResolveLocal(p, text2);
				text5 = ResolveLocal(p, text3, dir: false, create: true);
				if (text == "rename")
				{
					lock (localGuard)
					{
						Require(p);
						File.Move(text4, text5);
					}
				}
				else
				{
					using FileStream fileStream = OpenLocal(text4);
					Must(fileStream.Length <= 8589934592L, "单次复制限制为 8 GB。");
					string text6 = text5 + "." + Guid.NewGuid().ToString("N").Substring(0, 8) + ".tmp";
					bool flag = false;
					try
					{
						using (FileStream fileStream2 = new FileStream(text6, FileMode.CreateNew, FileAccess.Write, FileShare.None))
						{
							flag = true;
							byte[] array = new byte[1048576];
							int count;
							while ((count = fileStream.Read(array, 0, array.Length)) > 0)
							{
								Require(p);
								fileStream2.Write(array, 0, count);
							}
						}
						lock (localGuard)
						{
							Require(p);
							File.Move(text6, ResolveLocal(p, text3, dir: false, create: true));
							flag = false;
						}
					}
					finally
					{
						if (flag)
						{
							try
							{
								File.Delete(text6);
							}
							catch
							{
							}
						}
					}
				}
				return new
				{
					operation = text,
					destination = text3
				};
			}
			default:
				throw new InvalidOperationException("本次不支持这个操作。");
			}
		}
	}

	private object LocalPreview(Permit p, string file, string pos)
	{
		Must(Regex.IsMatch(file, "(?i)\\.(mp4|mkv|mov|avi|m4v|webm|jpg|jpeg|png|webp|gif|bmp)$"), "只支持视频帧和图片。");
		if (pos == "")
		{
			pos = "0";
		}
		Must(Regex.IsMatch(pos, "\\A\\d{1,5}(\\.\\d{1,4})?\\z"), "请指定要查看的秒数。");
		string text = PreviewDecoder();
		ProcessStartInfo processStartInfo = new ProcessStartInfo(text, "-nostdin -v error -threads 2 -protocol_whitelist file,pipe -format_whitelist mov,matroska,avi,image2,jpeg_pipe,png_pipe,webp_pipe,bmp_pipe,gif -ss " + pos + " -i \"" + file + "\" -an -frames:v 1 -vf scale=800:800:force_original_aspect_ratio=decrease -q:v 5 -f image2pipe -c:v mjpeg pipe:1");
		processStartInfo.UseShellExecute = false;
		processStartInfo.CreateNoWindow = true;
		processStartInfo.RedirectStandardOutput = true;
		processStartInfo.RedirectStandardError = true;
		ProcessStartInfo startInfo = processStartInfo;
		Require(p);
		using (VerifyDecoder(text))
		{
			using Process process = Process.Start(startInfo);
			using MemoryStream memoryStream = new MemoryStream();
			process.BeginErrorReadLine();
			Task task = process.StandardOutput.BaseStream.CopyToAsync(memoryStream);
			if (!process.WaitForExit(18000))
			{
				try
				{
					process.Kill();
				}
				catch
				{
				}
				throw new InvalidOperationException("预览超时。");
			}
			Must(task.Wait(3000) && process.ExitCode == 0 && memoryStream.Length > 0 && memoryStream.Length < 750000, "未读取到预览。请核对格式与秒数。");
			return new
			{
				jpeg = Convert.ToBase64String(memoryStream.ToArray())
			};
		}
	}

	private static string CheckApp(string name)
	{
		if (name == "")
		{
			return "";
		}
		Must(Regex.IsMatch(name, "^[a-zA-Z]:\\\\") && !name.Substring(2).Contains(":") && !name.Contains("/") && name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase), "请选择本机已安装的应用程序。");
		string fullPath = Path.GetFullPath(name);
		Must(File.Exists(fullPath) && Regular(fullPath) && !Inside(fullPath, Root) && new DriveInfo(fullPath.Substring(0, 1)).DriveType != DriveType.Network, "软件不存在或不在本机。");
		for (DirectoryInfo parent = Directory.GetParent(fullPath); parent != null; parent = parent.Parent)
		{
			Must((parent.Attributes & FileAttributes.ReparsePoint) == 0, "请选择应用程序的实际位置。");
		}
		Must(!Regex.IsMatch(Path.GetFileNameWithoutExtension(fullPath), "(?i)^(cmd|powershell.*|pwsh|wt|conhost|windowsterminal|wscript|cscript|mshta|rundll32|reg.*|control|mmc|explorer|bash|wsl.*|sh|node|python.*|javaw?|msiexec|code|msedge|chrome|firefox|claude|codex|opencode|taskmgr|curl|ssh|schtasks|dotnet|certutil|install.*|setup.*)$"), "请选择编辑软件，不支持命令行或系统管理工具。");
		return fullPath;
	}

	private static string Caption(AutomationElement el)
	{
		string text = el.Current.Name ?? "";
		if (Sensitive(text) || text.Contains(":\\") || text.Contains("://"))
		{
			return "未显示名称";
		}
		return Regex.Replace(text.Substring(0, Math.Min(text.Length, 80)), "[\\u0000-\\u001f\\u202a-\\u202e\\u2066-\\u2069]", " ");
	}

	private AutomationElement AppRoot(Permit p)
	{
		Require(p);
		Process program = p.program;
		Must(program != null && !program.HasExited, "此软件没有独立窗口，可能复用了已有实例。未接管其他窗口。");
		program.Refresh();
		Must(program.MainWindowHandle != IntPtr.Zero && string.Equals(program.MainModule.FileName, p.app, StringComparison.OrdinalIgnoreCase), "暂时无法核对新窗口的来源。");
		AutomationElement automationElement = AutomationElement.FromHandle(program.MainWindowHandle);
		Must(automationElement.Current.ProcessId == program.Id, "窗口已改变。");
		return automationElement;
	}

	private static bool Eligible(AutomationElement el, int pid)
	{
		AutomationElement.AutomationElementInformation current = el.Current;
		ControlType controlType = current.ControlType;
		if (current.ProcessId == pid && !current.IsPassword && current.IsEnabled && !current.IsOffscreen)
		{
			if (controlType != ControlType.Button && controlType != ControlType.MenuItem && controlType != ControlType.Edit && controlType != ControlType.TabItem && controlType != ControlType.CheckBox)
			{
				return controlType == ControlType.RadioButton;
			}
			return true;
		}
		return false;
	}

	private void ValidateControl(Permit p, AutomationElement elem, string title)
	{
		AutomationElement el = AppRoot(p);
		Must(Eligible(elem, p.program.Id) && Caption(elem) == title, "控件已改变，请重新查看。");
		AutomationElement automationElement = elem;
		for (int i = 0; i < 32; i++)
		{
			if (!(automationElement != null))
			{
				break;
			}
			if (Automation.Compare(automationElement, el))
			{
				return;
			}
			automationElement = TreeWalker.ControlViewWalker.GetParent(automationElement);
		}
		throw new InvalidOperationException("控件不属于本次启动的窗口。");
	}

	private object ApplicationTool(Permit p, Dictionary<string, object> a)
	{
		Must(!string.IsNullOrEmpty(p.app), "本轮未选择软件。");
		string text = Str(a, "op");
		string text2 = Str(a, "path");
		if (text == "open")
		{
			Must(p.program == null, "本次已经启动软件，请使用现有窗口。");
			string text3 = ((text2 == "") ? "" : ResolveLocal(p, text2));
			ConfirmLocal(p, "启动以下程序？\n" + p.app + ((text3 == "") ? "" : ("\n打开文件\n" + text3)) + "\n\n程序使用本机账号权限运行。只允许你信任的软件和文档。");
			if (text2 != "")
			{
				text3 = ResolveLocal(p, text2);
			}
			ProcessStartInfo processStartInfo = new ProcessStartInfo(CheckApp(p.app), (text3 == "") ? "" : ("\"" + text3 + "\""));
			processStartInfo.WorkingDirectory = Path.GetDirectoryName(p.app);
			processStartInfo.UseShellExecute = false;
			processStartInfo.WindowStyle = ProcessWindowStyle.Normal;
			ProcessStartInfo startInfo = processStartInfo;
			lock (localGuard)
			{
				Require(p);
				p.program = Process.Start(startInfo);
			}
			try
			{
				p.program.WaitForInputIdle(3500);
			}
			catch
			{
			}
			return new
			{
				launched = Path.GetFileName(p.app),
				document = text2
			};
		}
		if (text == "controls")
		{
			AutomationElement item = AppRoot(p);
			Queue<AutomationElement> queue = new Queue<AutomationElement>();
			queue.Enqueue(item);
			p.controls.Clear();
			List<object> list = new List<object>();
			TreeWalker controlViewWalker = TreeWalker.ControlViewWalker;
			Stopwatch stopwatch = Stopwatch.StartNew();
			int num = 0;
			while (queue.Count > 0 && list.Count < 80 && stopwatch.ElapsedMilliseconds < 4500 && num < 500)
			{
				AutomationElement element = queue.Dequeue();
				Require(p);
				AutomationElement automationElement = controlViewWalker.GetFirstChild(element);
				while (automationElement != null && ++num <= 500 && list.Count < 80 && stopwatch.ElapsedMilliseconds <= 4500)
				{
					if (automationElement.Current.ProcessId == p.program.Id && !automationElement.Current.IsPassword)
					{
						queue.Enqueue(automationElement);
						if (Eligible(automationElement, p.program.Id))
						{
							string text4 = "c" + num;
							p.controls.Add(text4, automationElement);
							list.Add(new
							{
								id = text4,
								name = Caption(automationElement),
								type = automationElement.Current.ControlType.ProgrammaticName.Replace("ControlType.", "")
							});
						}
					}
					automationElement = controlViewWalker.GetNextSibling(automationElement);
				}
			}
			return new
			{
				controls = list
			};
		}
		Must(p.controls.TryGetValue(Str(a, "control"), out var value), "请先查看窗口控件。");
		string text5 = Caption(value);
		ValidateControl(p, value, text5);
		string text6 = Str(a, "text");
		if (text == "set_text")
		{
			Must(value.Current.ControlType == ControlType.Edit && text6.Length <= 600 && text6.Length > 0 && !Sensitive(text6), "仅允许向普通文本框输入短文本。");
		}
		else
		{
			Must(text == "invoke" && text5.Length > 0 && text5 != "未显示名称", "只能点击有名称的普通控件。");
		}
		string text7 = Path.GetFileName(p.app) + "\n" + value.Current.ControlType.ProgrammaticName + "  " + text5 + "\n";
		ConfirmLocal(p, text7 + ((text == "set_text") ? ("设置以下文字？\n" + text6) : "点击这个控件？"));
		ValidateControl(p, value, text5);
		if (text == "set_text" && value.TryGetCurrentPattern(ValuePattern.Pattern, out var patternObject))
		{
			((ValuePattern)patternObject).SetValue(text6);
		}
		else if (text == "invoke" && value.TryGetCurrentPattern(InvokePattern.Pattern, out patternObject))
		{
			((InvokePattern)patternObject).Invoke();
		}
		else if (text == "invoke" && value.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patternObject))
		{
			((SelectionItemPattern)patternObject).Select();
		}
		else
		{
			if (!(text == "invoke") || !value.TryGetCurrentPattern(TogglePattern.Pattern, out patternObject))
			{
				throw new InvalidOperationException("此控件不支持 Windows 自动化。");
			}
			((TogglePattern)patternObject).Toggle();
		}
		p.controls.Clear();
		return new
		{
			action = text,
			control = text5
		};
	}
}
