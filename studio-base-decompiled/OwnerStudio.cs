using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class OwnerStudio : StudioDpiForm
{
	private readonly string app = Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "程序");

	private readonly string profile = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "朗夜帧剪辑室-防篡改内测");

	private readonly WebView2 web = new WebView2();

	private readonly Label status = new Label();

	private readonly string secret = MakeSecret();

	private Process node;

	private bool closing;

	private bool commandFocused;

	private static string MakeSecret()
	{
		byte[] array = new byte[32];
		using (RandomNumberGenerator randomNumberGenerator = RandomNumberGenerator.Create())
		{
			randomNumberGenerator.GetBytes(array);
		}
		return BitConverter.ToString(array).Replace("-", "").ToLowerInvariant();
	}

	public OwnerStudio()
	{
		Text = "朗夜帧 AI 自动剪辑平台 · 正式版";
		Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
		BackColor = Color.FromArgb(19, 21, 28);
		Size = new Size(1200, 840);
		MinimumSize = new Size(650, 480);
		StartPosition = FormStartPosition.CenterScreen;
		web.Dock = DockStyle.Fill;
		web.DefaultBackgroundColor = BackColor;
		status.Dock = DockStyle.Fill;
		status.TextAlign = ContentAlignment.MiddleCenter;
		status.ForeColor = Color.Gainsboro;
		status.Text = "正在打开朗夜帧剪辑室…";
		Controls.Add(web);
		Controls.Add(status);
		EventHandler value = async (object param0, EventArgs param1) =>
		{
			await OpenStudio();
		};
		Shown += value;
		FormClosing += (object param0, FormClosingEventArgs param1) =>
		{
			closing = true;
			if (node != null)
			{
				try
				{
					node.StandardInput.Close();
				}
				catch (InvalidOperationException)
				{
				}
				catch (IOException)
				{
				}
			}
		};
	}

	protected override void WndProc(ref Message message)
	{
		if (commandFocused && message.Msg == 274 && (message.WParam.ToInt64() & 0xFFF0) == 61696 && message.LParam == IntPtr.Zero)
		{
			message.Result = IntPtr.Zero;
		}
		else
		{
			base.WndProc(ref message);
		}
	}

	private async Task OpenStudio()
	{
		try
		{
			Directory.CreateDirectory(Path.Combine(Environment.GetEnvironmentVariable("LANGYE_WORK_ROOT") ?? profile, "工程数据"));
			ProcessStartInfo info = new ProcessStartInfo(Path.Combine(app, "runtime", "node.exe"), "studio.mjs");
			info.WorkingDirectory = app;
			info.UseShellExecute = false;
			info.CreateNoWindow = true;
			info.RedirectStandardOutput = true;
			info.RedirectStandardInput = true;
			info.RedirectStandardError = true;
			info.StandardOutputEncoding = Encoding.UTF8;
			info.StandardErrorEncoding = Encoding.UTF8;
			info.EnvironmentVariables["LANGYE_PORT"] = "0";
			info.EnvironmentVariables["LANGYE_DESKTOP_HOST"] = "1";
			info.EnvironmentVariables["LY_OWNER_WINDOW"] = secret;
			info.EnvironmentVariables.Remove("NODE_OPTIONS");
			info.EnvironmentVariables.Remove("NODE_PATH");
			node = new Process();
			node.StartInfo = info;
			StringBuilder errors = new StringBuilder();
			node.ErrorDataReceived += (object s, DataReceivedEventArgs e) =>
			{
				if (e.Data != null)
				{
					lock (errors)
					{
						if (errors.Length < 1000)
						{
							errors.AppendLine(e.Data);
						}
					}
				}
			};
			node.Start();
			node.BeginErrorReadLine();
			Task<string> read = node.StandardOutput.ReadLineAsync();
			if (await Task.WhenAny(read, Task.Delay(20000)) != read)
			{
				throw new IOException("本机剪辑引擎启动超时，请重新打开程序。");
			}
			if (!Uri.TryCreate(await read, UriKind.Absolute, out var address) || address.Scheme != "http" || address.Host != "127.0.0.1" || address.AbsolutePath != "/")
			{
				throw new IOException("剪辑引擎未能启动。请检查程序文件是否完整。");
			}
			if (closing)
			{
				return;
			}
			CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(options: new CoreWebView2EnvironmentOptions
			{
				AdditionalBrowserArguments = "--force-renderer-accessibility"
			}, browserExecutableFolder: null, userDataFolder: Path.Combine(Environment.GetEnvironmentVariable("LANGYE_WORK_ROOT") ?? profile, "窗口数据"));
			await web.EnsureCoreWebView2Async(env);
			if (closing)
			{
				return;
			}
			CoreWebView2 core = web.CoreWebView2;
			CoreWebView2Cookie cookie = core.CookieManager.CreateCookie("ly_owner_window", secret, "127.0.0.1", "/");
			cookie.IsHttpOnly = true;
			cookie.SameSite = CoreWebView2CookieSameSiteKind.Strict;
			core.CookieManager.AddOrUpdateCookie(cookie);
			string origin = address.GetLeftPart(UriPartial.Authority);
			core.WebMessageReceived += (object sender, CoreWebView2WebMessageReceivedEventArgs e) =>
			{
				if (!closing && Uri.TryCreate(e.Source, UriKind.Absolute, out var result) && !(result.GetLeftPart(UriPartial.Authority) != origin))
				{
					string text;
					try
					{
						text = e.TryGetWebMessageAsString();
					}
					catch (ArgumentException)
					{
						return;
					}
					if (text == "ly-note-focus")
					{
						commandFocused = true;
					}
					else if (text == "ly-note-blur")
					{
						commandFocused = false;
					}
				}
			};
			core.NavigationStarting += (object sender, CoreWebView2NavigationStartingEventArgs e) =>
			{
				commandFocused = false;
				if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var result) && (result.Scheme == "http" || result.Scheme == "https") && result.GetLeftPart(UriPartial.Authority) != origin)
				{
					e.Cancel = true;
				}
			};
			core.NewWindowRequested += async (object sender, CoreWebView2NewWindowRequestedEventArgs e) =>
			{
				e.Handled = true;
				if (e.IsUserInitiated && e.Uri == "about:blank")
				{
					CoreWebView2Deferral pending = e.GetDeferral();
					StudioDpiForm floating = new StudioDpiForm
					{
						Text = "全自动 Agent · 朗夜帧",
						Width = 490,
						Height = 690,
						MinimumSize = new Size(370, 320),
						Icon = Icon,
						StartPosition = FormStartPosition.CenterParent
					};
					WebView2 view = new WebView2
					{
						Dock = DockStyle.Fill
					};
					floating.Controls.Add(view);
					floating.Show(this);
					try
					{
						int num = default;
						_ = num;
						_ = 0;
						try
						{
							await view.EnsureCoreWebView2Async(env);
							view.CoreWebView2.NavigationStarting += (object o, CoreWebView2NavigationStartingEventArgs n) =>
							{
								if (n.Uri != "about:blank")
								{
									n.Cancel = true;
								}
							};
							view.CoreWebView2.WindowCloseRequested += (object o, object n) =>
							{
								floating.Close();
							};
							e.NewWindow = view.CoreWebView2;
							return;
						}
						catch (Exception ex2)
						{
							floating.Close();
							MessageBox.Show(this, ex2.Message, "无法打开 Agent 窗口");
							return;
						}
					}
					finally
					{
						pending.Complete();
					}
				}
				if (e.IsUserInitiated && Uri.TryCreate(e.Uri, UriKind.Absolute, out var target))
				{
					if (target.Scheme == "codex" && target.Host == "threads" && target.UserInfo == "" && target.IsDefaultPort && target.Query == "" && target.Fragment == "" && Guid.TryParseExact(target.AbsolutePath.TrimStart('/'), "D", out var thread))
					{
						try
						{
							Process.Start(new ProcessStartInfo("codex://threads/" + thread.ToString("D"))
							{
								UseShellExecute = true
							});
							return;
						}
						catch
						{
							MessageBox.Show("请先安装并打开本机 Codex 桌面端。", "打开制作聊天");
							return;
						}
					}
					if (target.GetLeftPart(UriPartial.Authority) == origin)
					{
						StudioDpiForm document = new StudioDpiForm
						{
							Text = "朗夜帧 · 预览",
							Width = 900,
							Height = 720,
							Icon = Icon,
							StartPosition = FormStartPosition.CenterParent
						};
						WebView2 reader = new WebView2
						{
							Dock = DockStyle.Fill
						};
						document.Controls.Add(reader);
						document.Show(this);
						try
						{
							await reader.EnsureCoreWebView2Async(env);
							if (!document.IsDisposed)
							{
								reader.CoreWebView2.Navigate(target.AbsoluteUri);
							}
							return;
						}
						catch (Exception ex3)
						{
							if (!document.IsDisposed)
							{
								document.Close();
								MessageBox.Show(this, ex3.Message, "无法打开预览");
							}
							return;
						}
					}
					if (target.Scheme == "https")
					{
						Process.Start(new ProcessStartInfo(target.AbsoluteUri)
						{
							UseShellExecute = true
						});
					}
				}
			};
			core.NavigationCompleted += (object sender, CoreWebView2NavigationCompletedEventArgs e) =>
			{
				if (!closing)
				{
					if (e.IsSuccess || e.HttpStatusCode == 503)
					{
						status.Visible = false;
						web.Focus();
					}
					else
					{
						status.Text = "无法载入剪辑台，请关闭窗口后重试。";
						status.Visible = true;
					}
				}
			};
			core.Navigate(address.AbsoluteUri);
		}
		catch (Exception ex)
		{
			if (!closing)
			{
				status.Text = "无法打开朗夜帧剪辑室\r\n" + ex.Message;
				status.Visible = true;
			}
		}
	}

	[STAThread]
	public static void OpenWindow()
	{
		Application.EnableVisualStyles();
		Application.SetCompatibleTextRenderingDefault(defaultValue: false);
		string environmentVariable = Environment.GetEnvironmentVariable("LOCALAPPDATA");
		string profileKey;
		using (SHA256 sHA = SHA256.Create())
		{
			profileKey = BitConverter.ToString(sHA.ComputeHash(Encoding.UTF8.GetBytes(environmentVariable)), 0, 8);
		}
		StudioTray.Run(profileKey);
	}
}
