using System;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class PublicExitGate
{
	private sealed class Request
	{
		internal Form Owner;

		internal Form Dialog;

		internal Control Browser;

		internal object Core;

		internal string Address;

		internal readonly string Id = Guid.NewGuid().ToString("N");
	}

	private const string WebView = "Microsoft.Web.WebView2.WinForms.WebView2";

	private const string NotReady = "剪辑台还没有准备好，请稍后再试。";

	private const string TimedOut = "未能及时确认工程已保存，已保留原窗口。请稍后再试。";

	private static Request pending;

	private static bool WindowReady(Form owner)
	{
		if (owner != null && !owner.IsDisposed && !owner.Disposing && owner.IsHandleCreated && owner.Visible)
		{
			return !owner.InvokeRequired;
		}
		return false;
	}

	private static bool HasOtherBrowser(Control container, Control editor)
	{
		foreach (Control control in container.Controls)
		{
			if (control != editor && !control.IsDisposed && (control.GetType().FullName == "Microsoft.Web.WebView2.WinForms.WebView2" || (control.HasChildren && HasOtherBrowser(control, editor))))
			{
				return true;
			}
		}
		return false;
	}

	private static bool HasExtraWindow(Request request)
	{
		foreach (Form openForm in Application.OpenForms)
		{
			if (openForm != request.Owner && openForm != request.Dialog && openForm.Visible && !openForm.IsDisposed)
			{
				return true;
			}
		}
		return HasOtherBrowser(request.Owner, request.Browser);
	}

	private static string EditorAddress(object core)
	{
		string text = (string)core.GetType().GetProperty("Source").GetValue(core, null);
		if (!Uri.TryCreate(text, UriKind.Absolute, out var result) || result.Scheme != "http" || result.Host != "127.0.0.1" || result.Port < 1024 || result.UserInfo.Length != 0)
		{
			return null;
		}
		return text;
	}

	private static bool Current(Request request)
	{
		if (pending == request && WindowReady(request.Owner) && !request.Browser.IsDisposed && request.Browser.FindForm() == request.Owner && request.Address != null)
		{
			return EditorAddress(request.Core) == request.Address;
		}
		return false;
	}

	private static Task<string> Execute(Request request, string operation)
	{
		string text = "window.studioPageHost?." + operation + "?.('" + request.Id + "')";
		MethodInfo method = request.Core.GetType().GetMethod("ExecuteScriptAsync", new Type[1] { typeof(string) });
		return (Task<string>)method.Invoke(request.Core, new object[1] { text });
	}

	private static async Task<string> Save(Request request)
	{
		if (!WindowReady(request.Owner))
		{
			return "剪辑台还没有准备好，请稍后再试。";
		}
		foreach (Control control in request.Owner.Controls)
		{
			if (!(control.GetType().FullName != "Microsoft.Web.WebView2.WinForms.WebView2"))
			{
				if (request.Browser != null)
				{
					return "剪辑台还没有准备好，请稍后再试。";
				}
				request.Browser = control;
			}
		}
		if (request.Browser == null || request.Browser.IsDisposed)
		{
			return "剪辑台还没有准备好，请稍后再试。";
		}
		request.Core = request.Browser.GetType().GetProperty("CoreWebView2").GetValue(request.Browser, null);
		if (request.Core == null)
		{
			return "剪辑台还没有准备好，请稍后再试。";
		}
		request.Address = EditorAddress(request.Core);
		string operation = "beginUpdateExit";
		Task limit = Task.Delay(10000);
		JavaScriptSerializer json = new JavaScriptSerializer
		{
			MaxJsonLength = 1024
		};
		while (Current(request))
		{
			if (HasExtraWindow(request))
			{
				return "请先关闭网页侧栏或其他打开的窗口，再继续更新。";
			}
			if (limit.IsCompleted)
			{
				return "未能及时确认工程已保存，已保留原窗口。请稍后再试。";
			}
			Task<string> task = Execute(request, operation);
			if (await Task.WhenAny(task, limit) != task || limit.IsCompleted)
			{
				return "未能及时确认工程已保存，已保留原窗口。请稍后再试。";
			}
			string text = json.Deserialize<string>(await task);
			string state = text;
			if (!Current(request) || string.IsNullOrEmpty(state) || state.Length > 100)
			{
				return "剪辑台还没有准备好，请稍后再试。";
			}
			if (state == "ready" && operation == "updateExitState" && !HasExtraWindow(request))
			{
				return "";
			}
			if (state != "saving")
			{
				return (state == "ready") ? "剪辑台还没有准备好，请稍后再试。" : state;
			}
			operation = "updateExitState";
			await Task.Delay(80);
		}
		return "剪辑台还没有准备好，请稍后再试。";
	}

	internal static Task<string> Prepare(Form owner)
	{
		return Prepare(owner, null);
	}

	internal static async Task<string> Prepare(Form owner, Form updateDialog)
	{
		if (pending != null)
		{
			return "正在检查工程保存状态，请稍候。";
		}
		Request request = (pending = new Request
		{
			Owner = owner,
			Dialog = updateDialog
		});
		string error;
		try
		{
			error = await Save(request);
		}
		catch (Exception)
		{
			error = "暂时无法确认所有页面已保存，已取消本次更新。";
		}
		if (error.Length > 0 && pending == request)
		{
			Cancel(owner);
		}
		return error;
	}

	internal static void Cancel(Form owner)
	{
		Request request = pending;
		if (request == null || request.Owner != owner)
		{
			return;
		}
		try
		{
			if (request.Browser != null && request.Address != null && Current(request))
			{
				Release(Execute(request, "cancelUpdateExit"));
			}
		}
		catch (Exception)
		{
		}
		finally
		{
			pending = null;
		}
	}

	private static async void Release(Task<string> result)
	{
		int num = default;
		_ = num;
		_ = 0;
		try
		{
			await result;
		}
		catch (Exception)
		{
		}
	}
}
