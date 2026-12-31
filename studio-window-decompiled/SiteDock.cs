using System;
using System.Drawing;
using System.Net;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class SiteDock : IDisposable
{
	internal const string Prefix = "langye-site-v1:";

	private readonly Form owner;

	private readonly WebView2 editor;

	private readonly Func<bool> trusted;

	private Panel surface;

	private WebView2 site;

	private CoreWebView2 page;

	private string id;

	private string phase;

	private bool disposed;

	private bool placed;

	private bool covered;

	private bool mutedForCover;

	private ulong navigation;

	private Rectangle region;

	private bool Live
	{
		get
		{
			if (!disposed && !owner.IsDisposed && !editor.IsDisposed)
			{
				return trusted();
			}
			return false;
		}
	}

	internal SiteDock(Form parent, WebView2 main, Func<bool> check)
	{
		owner = parent;
		editor = main;
		trusted = check;
		editor.SizeChanged += Layout;
		editor.LocationChanged += Layout;
	}

	internal static bool PublicUrl(string address)
	{
		if (string.IsNullOrEmpty(address) || address.Length > 4096 || address.IndexOf('\\') >= 0 || !Uri.TryCreate(address, UriKind.Absolute, out var result) || (result.Scheme != "https" && result.Scheme != "http") || result.IsLoopback || result.UserInfo.Length != 0 || result.HostNameType == UriHostNameType.Basic)
		{
			return false;
		}
		string text = result.DnsSafeHost.TrimEnd('.').ToLowerInvariant();
		if (text == "localhost" || text.EndsWith(".localhost") || text.EndsWith(".local") || text.EndsWith(".internal"))
		{
			return false;
		}
		if (!IPAddress.TryParse(text, out var address2))
		{
			if (result.HostNameType == UriHostNameType.Dns)
			{
				return text.Contains(".");
			}
			return false;
		}
		if (address2.IsIPv4MappedToIPv6)
		{
			address2 = address2.MapToIPv4();
		}
		byte[] addressBytes = address2.GetAddressBytes();
		if (addressBytes.Length == 16)
		{
			return (addressBytes[0] & 0xE0) == 32;
		}
		if (addressBytes[0] != 0 && addressBytes[0] != 10 && addressBytes[0] != 127 && addressBytes[0] < 224 && (addressBytes[0] != 169 || addressBytes[1] != 254) && (addressBytes[0] != 172 || addressBytes[1] < 16 || addressBytes[1] >= 32) && (addressBytes[0] != 192 || addressBytes[1] != 168))
		{
			if (addressBytes[0] == 100 && addressBytes[1] >= 64)
			{
				return addressBytes[1] > 127;
			}
			return true;
		}
		return false;
	}

	private void Send(string key, string state)
	{
		if (!Live || key == null)
		{
			return;
		}
		try
		{
			string text = ((page == null || id != key) ? "" : page.Source);
			if (!PublicUrl(text))
			{
				text = "";
			}
			string text2 = ((page != null && id == key && page.CanGoBack) ? "1" : "0") + ((page != null && id == key && page.CanGoForward) ? "1" : "0");
			editor.CoreWebView2.PostWebMessageAsString("langye-site-v1:" + key + ":" + state + ":" + text2 + ":" + text);
		}
		catch
		{
		}
	}

	private void State(string state)
	{
		phase = state;
		Send(id, state);
	}

	internal void Command(string value)
	{
		if (!Live || value == null || value.Length > 4200)
		{
			return;
		}
		string[] array = value.Split(new char[1] { ':' }, 3);
		if (array.Length != 3 || !Regex.IsMatch(array[0], "\\A[a-f0-9]{32}\\z"))
		{
			return;
		}
		string text = array[0];
		string text2 = array[1];
		string text3 = array[2];
		try
		{
			if (text2 == "probe")
			{
				Send(text, "available");
			}
			else if (text2 == "open")
			{
				if (!PublicUrl(text3))
				{
					Send(text, "restricted");
				}
				else if (!(id == text))
				{
					if (id != null)
					{
						Send(id, "released");
					}
					Reset();
					id = text;
					State("starting");
					Start(text, text3);
				}
			}
			else
			{
				if (id != text)
				{
					return;
				}
				switch (text2)
				{
				case "close":
					Reset();
					return;
				case "hide":
					covered = true;
					Place();
					return;
				case "rect":
				{
					string[] array2 = text3.Split(',');
					if (array2.Length == 4 && int.TryParse(array2[0], out var result) && int.TryParse(array2[1], out var result2) && int.TryParse(array2[2], out var result3) && int.TryParse(array2[3], out var result4) && result >= 0 && result2 >= 0 && result3 <= 100000 && result4 <= 100000 && result < result3 && result2 < result4)
					{
						region = Rectangle.FromLTRB(result, result2, result3, result4);
						placed = true;
						covered = false;
						Place();
					}
					return;
				}
				}
				if (page != null)
				{
					if (text2 == "back" && page.CanGoBack)
					{
						page.GoBack();
					}
					if (text2 == "forward" && page.CanGoForward)
					{
						page.GoForward();
					}
					if (text2 == "reload")
					{
						page.Reload();
					}
					if (text2 == "stop")
					{
						page.Stop();
						State("stopped");
					}
				}
			}
		}
		catch
		{
			Send(text, "error");
		}
	}

	private void Layout(object source, EventArgs e)
	{
		if (id != null)
		{
			Place();
		}
	}

	private void Place()
	{
		if (surface == null || surface.IsDisposed || !Live)
		{
			return;
		}
		Size clientSize = editor.ClientSize;
		double num = (double)clientSize.Width / 100000.0;
		double num2 = (double)clientSize.Height / 100000.0;
		Rectangle rectangle = Rectangle.FromLTRB((int)Math.Ceiling((double)region.Left * num), (int)Math.Ceiling((double)region.Top * num2), (int)Math.Floor((double)region.Right * num), (int)Math.Floor((double)region.Bottom * num2));
		bool flag = placed && !covered && rectangle.Width >= 80 && rectangle.Height >= 40;
		if (flag)
		{
			rectangle.Offset(owner.PointToClient(editor.PointToScreen(Point.Empty)));
			if (surface.Bounds != rectangle)
			{
				surface.Bounds = rectangle;
			}
			if (!surface.Visible)
			{
				surface.BringToFront();
				surface.Visible = true;
			}
		}
		else
		{
			surface.Visible = false;
		}
		if (page != null)
		{
			if (!flag && !page.IsMuted)
			{
				page.IsMuted = true;
				mutedForCover = true;
			}
			if (flag && mutedForCover)
			{
				page.IsMuted = false;
				mutedForCover = false;
			}
		}
	}

	private async void Start(string key, string address)
	{
		try
		{
			surface = new Panel
			{
				Visible = false,
				TabStop = false,
				BackColor = Color.FromArgb(22, 24, 32)
			};
			WebView2 view = (site = new WebView2
			{
				Dock = DockStyle.Fill,
				DefaultBackgroundColor = surface.BackColor
			});
			surface.Controls.Add(view);
			owner.Controls.Add(surface);
			CoreWebView2Environment env = editor.CoreWebView2.Environment;
			CoreWebView2ControllerOptions options = env.CreateCoreWebView2ControllerOptions();
			options.ProfileName = "LangyeExternalWeb";
			options.IsInPrivateModeEnabled = true;
			await view.EnsureCoreWebView2Async(env, options);
			if (!Live || site != view || id != key)
			{
				return;
			}
			CoreWebView2 c = view.CoreWebView2;
			if (!c.Profile.IsInPrivateModeEnabled || c.Profile.ProfileName != options.ProfileName)
			{
				throw new InvalidOperationException();
			}
			page = c;
			CoreWebView2Settings settings = c.Settings;
			settings.IsWebMessageEnabled = false;
			settings.AreHostObjectsAllowed = false;
			settings.IsPasswordAutosaveEnabled = false;
			settings.IsGeneralAutofillEnabled = false;
			settings.AreDevToolsEnabled = false;
			settings.AreDefaultScriptDialogsEnabled = false;
			settings.AreBrowserAcceleratorKeysEnabled = false;
			settings.IsStatusBarEnabled = false;
			c.PermissionRequested += (object s, CoreWebView2PermissionRequestedEventArgs e) =>
			{
				e.State = CoreWebView2PermissionState.Deny;
				e.SavesInProfile = false;
			};
			c.DownloadStarting += (object s, CoreWebView2DownloadStartingEventArgs e) =>
			{
				e.Cancel = true;
				e.Handled = true;
				if (page == c)
				{
					Send(key, "download");
				}
			};
			c.NewWindowRequested += (object s, CoreWebView2NewWindowRequestedEventArgs e) =>
			{
				e.Handled = true;
				if (page == c && Live)
				{
					string url = e.Uri;
					if (!e.IsUserInitiated || !PublicUrl(url))
					{
						Send(key, "popup");
					}
					else
					{
						owner.BeginInvoke((Action)(() =>
						{
							try
							{
								if (page == c && Live)
								{
									c.Navigate(url);
								}
							}
							catch
							{
								Send(key, "failed");
							}
						}));
					}
				}
			};
			c.LaunchingExternalUriScheme += (object s, CoreWebView2LaunchingExternalUriSchemeEventArgs e) =>
			{
				e.Cancel = true;
				if (page == c)
				{
					Send(key, "restricted");
				}
			};
			c.BasicAuthenticationRequested += (object s, CoreWebView2BasicAuthenticationRequestedEventArgs e) =>
			{
				e.Cancel = true;
			};
			c.ClientCertificateRequested += (object s, CoreWebView2ClientCertificateRequestedEventArgs e) =>
			{
				e.Cancel = true;
				e.Handled = true;
			};
			c.ServerCertificateErrorDetected += (object s, CoreWebView2ServerCertificateErrorDetectedEventArgs e) =>
			{
				e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
			};
			string[] array = new string[5] { "*://127.*", "*://localhost*", "*://*.localhost*", "*://[::*", "*://0.0.0.0*" };
			foreach (string uri in array)
			{
				c.AddWebResourceRequestedFilter(uri, CoreWebView2WebResourceContext.All);
			}
			c.WebResourceRequested += (object s, CoreWebView2WebResourceRequestedEventArgs e) =>
			{
				if (!PublicUrl(e.Request.Uri))
				{
					e.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Length: 0");
				}
			};
			c.NavigationStarting += (object s, CoreWebView2NavigationStartingEventArgs e) =>
			{
				if (page != c || !Live || !PublicUrl(e.Uri))
				{
					e.Cancel = true;
					if (page == c)
					{
						Send(key, "restricted");
					}
				}
				else
				{
					navigation = e.NavigationId;
					State("loading");
				}
			};
			c.DOMContentLoaded += (object s, CoreWebView2DOMContentLoadedEventArgs e) =>
			{
				if (page == c && e.NavigationId == navigation)
				{
					State("interactive");
				}
			};
			c.SourceChanged += (object s, CoreWebView2SourceChangedEventArgs e) =>
			{
				if (page == c)
				{
					Send(key, phase);
				}
			};
			c.HistoryChanged += (object s, object e) =>
			{
				if (page == c)
				{
					Send(key, phase);
				}
			};
			c.NavigationCompleted += (object s, CoreWebView2NavigationCompletedEventArgs e) =>
			{
				if (page == c && e.NavigationId == navigation)
				{
					if (!e.IsSuccess && e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
					{
						State("stopped");
					}
					else
					{
						State(e.IsSuccess ? "done" : "failed");
					}
				}
			};
			c.ProcessFailed += (object s, CoreWebView2ProcessFailedEventArgs e) =>
			{
				if (page == c && (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited))
				{
					State("error");
					owner.BeginInvoke((Action)(() =>
					{
						if (page == c)
						{
							Reset();
						}
					}));
				}
			};
			Place();
			c.Navigate(address);
		}
		catch
		{
			if (id == key)
			{
				Send(key, "error");
				Reset();
			}
		}
	}

	private void Reset()
	{
		id = null;
		phase = null;
		page = null;
		site = null;
		placed = false;
		covered = false;
		mutedForCover = false;
		navigation = 0uL;
		Panel panel = surface;
		surface = null;
		if (panel != null && !panel.IsDisposed)
		{
			panel.Visible = false;
			panel.Dispose();
		}
	}

	public void Dispose()
	{
		if (!disposed)
		{
			disposed = true;
			editor.SizeChanged -= Layout;
			editor.LocationChanged -= Layout;
			Reset();
		}
	}
}
