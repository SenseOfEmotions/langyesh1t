using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class BetaAuthorization
{
	private const string Root = "https://langyezhen.cn/studio-public/desktop/";

	private static readonly UTF8Encoding Utf8 = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

	private static Dictionary<string, object> Post(string action, string body, bool proxy)
	{
		HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create("https://langyezhen.cn/studio-public/desktop/" + action);
		httpWebRequest.Method = "POST";
		httpWebRequest.AllowAutoRedirect = false;
		httpWebRequest.UseDefaultCredentials = false;
		httpWebRequest.KeepAlive = true;
		httpWebRequest.Timeout = ((action == "enroll") ? 26000 : 9500);
		httpWebRequest.ReadWriteTimeout = httpWebRequest.Timeout;
		httpWebRequest.ContentType = "application/json";
		httpWebRequest.UserAgent = "LangyePublic/1";
		httpWebRequest.MaximumResponseHeadersLength = 16;
		if (!proxy)
		{
			httpWebRequest.Proxy = null;
		}
		byte[] bytes = Utf8.GetBytes(body);
		httpWebRequest.ContentLength = bytes.Length;
		try
		{
			using (Stream stream = httpWebRequest.GetRequestStream())
			{
				stream.Write(bytes, 0, bytes.Length);
			}
			using HttpWebResponse httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse();
			using Stream stream2 = httpWebResponse.GetResponseStream();
			if (httpWebResponse.StatusCode != HttpStatusCode.OK || httpWebResponse.ContentLength > 4096 || !httpWebResponse.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
			{
				throw new InvalidDataException();
			}
			byte[] array = new byte[4097];
			int i;
			int num;
			for (i = 0; i < array.Length; i += num)
			{
				if ((num = stream2.Read(array, i, array.Length - i)) <= 0)
				{
					break;
				}
			}
			if (i == 0 || i > 4096)
			{
				throw new InvalidDataException();
			}
			Dictionary<string, object> dictionary = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Utf8.GetString(array, 0, i));
			if (dictionary == null || !dictionary.ContainsKey("active") || !true.Equals(dictionary["active"]))
			{
				throw new InvalidDataException();
			}
			return dictionary;
		}
		catch (WebException ex)
		{
			if (!(ex.Response is HttpWebResponse httpWebResponse2))
			{
				throw;
			}
			int statusCode = (int)httpWebResponse2.StatusCode;
			httpWebResponse2.Close();
			if (action == "enroll")
			{
				if (statusCode == 429)
				{
					throw new BetaFailure("请求较频繁，请稍后再试。");
				}
				if (statusCode == 409)
				{
					throw new BetaFailure("原设备仍有任务，请等任务结束后再登录。");
				}
				if (statusCode == 403)
				{
					throw new BetaFailure("账户暂不可用，请联系平台核对。");
				}
				if (statusCode == 410)
				{
					throw new BetaFailure("请到朗夜帧官网下载新版。");
				}
				if (statusCode >= 500)
				{
					throw new BetaFailure("邮箱服务暂时不可用，请稍后再试。");
				}
				throw new BetaFailure("请核对邮箱和验证码，验证码有效期为 5 分钟。");
			}
			switch (statusCode)
			{
			case 403:
				throw new BetaFailure("请重新验证邮箱。", enter: true);
			case 410:
				throw new BetaFailure("当前版本暂不可用，请前往朗夜帧官网下载新版。");
			case 429:
				throw new BetaFailure("核验次数较多，请稍后重试。");
			case 401:
				throw new BetaFailure("本次连接已过期，请重试。");
			default:
				throw new BetaFailure("公开版服务暂时不可用。请稍后重试。");
			}
		}
		finally
		{
			Array.Clear(bytes, 0, bytes.Length);
		}
	}

	internal static string Member(string email, string challenge, string otp)
	{
		try
		{
			Dictionary<string, object> dictionary = Post("challenge", new JavaScriptSerializer().Serialize(new
			{
				release = "2a546be7da15fb752c3193a067572379"
			}), proxy: true);
			bool flag = string.IsNullOrEmpty(otp);
			string code = new JavaScriptSerializer().Serialize(new
			{
				step = (flag ? "send" : "verify"),
				email = email,
				challenge = challenge,
				code = otp
			});
			Dictionary<string, object> dictionary2 = Post("enroll", BetaDevice.Sign("enroll", (string)dictionary["nonce"], code), proxy: true);
			if (flag)
			{
				string text = dictionary2["challenge"] as string;
				if (string.IsNullOrEmpty(text) || !Regex.IsMatch(text, "\\A[a-f0-9]{48}\\z"))
				{
					throw new InvalidDataException();
				}
				return text;
			}
			if (!true.Equals(dictionary2["verified"]))
			{
				throw new InvalidDataException();
			}
			return "";
		}
		catch (BetaFailure)
		{
			throw;
		}
		catch (Exception)
		{
			throw new BetaFailure("未收到完整回执。如已提交验证码，可先重开软件核对。");
		}
	}

	private static byte[] Request(string code, bool proxy, string source)
	{
		string text = source ?? "2a546be7da15fb752c3193a067572379";
		Dictionary<string, object> dictionary = Post("challenge", "{\"release\":\"" + text + "\"}", proxy);
		string nonce = (string)dictionary["nonce"];
		if (code.Length != 0)
		{
			throw new InvalidDataException();
		}
		string body = ((source == null) ? BetaDevice.Sign("open", nonce, code) : BetaDevice.SignSourceOpen(source, nonce));
		Dictionary<string, object> dictionary2 = Post("open", body, proxy);
		if (!text.Equals(dictionary2["release"]))
		{
			throw new InvalidDataException();
		}
		byte[] array = Convert.FromBase64String((string)dictionary2["unlock"]);
		if (array.Length != 32)
		{
			Array.Clear(array, 0, array.Length);
			throw new InvalidDataException();
		}
		return array;
	}

	internal static byte[] Unlock(string code)
	{
		return UnlockOnline(code, null);
	}

	internal static byte[] UnlockSource(string release)
	{
		BetaDevice.CheckSourceRelease(release);
		return UnlockOnline("", release);
	}

	private static byte[] UnlockOnline(string code, string source)
	{
		if (source != null && code.Length != 0)
		{
			throw new InvalidDataException();
		}
		try
		{
			if (code.Length == 0 && !BetaDevice.Exists())
			{
				throw new BetaFailure("请输入邮箱登录。", enter: true);
			}
			for (int i = 0; i < 2; i++)
			{
				try
				{
					return Request(code, i == 1, source);
				}
				catch (WebException ex)
				{
					if (ex.Status == WebExceptionStatus.TrustFailure || ex.Status == WebExceptionStatus.SecureChannelFailure)
					{
						throw new BetaFailure("未能验证公开版服务证书，请检查系统时间和网络。");
					}
					if (i == 1)
					{
						throw new BetaFailure("连接不到公开版服务，请检查网络或代理后重试。");
					}
				}
			}
		}
		catch (BetaFailure)
		{
			throw;
		}
		catch (CryptographicException)
		{
			throw new BetaFailure("无法使用 Windows 安全密钥。请使用原 Windows 用户，或重新验证邮箱。");
		}
		catch (Exception)
		{
		}
		throw new BetaFailure("公开版服务响应异常。请重试或从官网下载新版。");
	}
}
