using System;
using System.Diagnostics;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Net;
using System.Net.Cache;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class InvitedUpdates
{
	internal sealed class Offer
	{
		public string product { get; set; }

		public string source { get; set; }

		public string version { get; set; }

		public string sha256 { get; set; }

		public string notes { get; set; }

		public int size { get; set; }
	}

	internal sealed class Signed
	{
		public string payload { get; set; }

		public string signature { get; set; }
	}

	private const string Root = "https://langyezhen.cn/studio-public/parts/";

	private const string Product = "langye-public-windows";

	private const int MaxSetup = 4194304;

	private static readonly UTF8Encoding Utf8 = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

	internal static async void Attach(Form owner, byte[] state)
	{
		if (state == null)
		{
			return;
		}
		Process installer = null;
		try
		{
			await Task.Delay(1200);
			if (owner.IsDisposed || !owner.IsHandleCreated)
			{
				return;
			}
			Offer offer = await Task.Run(() => Check(state));
			if (offer == null || owner.IsDisposed || !owner.Visible)
			{
				return;
			}
			string id = Guid.NewGuid().ToString("N");
			string prefix = "Local\\LangyePublicUpdate-" + id;
			using MemoryMappedFile status = MemoryMappedFile.CreateNew(prefix + "-status", 1024L);
			using EventWaitHandle ready = new EventWaitHandle(initialState: false, EventResetMode.AutoReset, prefix + "-ready");
			using EventWaitHandle held = new EventWaitHandle(initialState: false, EventResetMode.AutoReset, prefix + "-held");
			PublicUpdatePrompt prompt = new PublicUpdatePrompt(offer);
			if (!prompt.Ask(owner, (IProgress<int> progress, CancellationToken token) => Task.Run(() =>
			{
				installer = Open(state, offer, progress, token, id);
			})))
			{
				return;
			}
			while (!owner.IsDisposed && !installer.HasExited)
			{
				await Task.Delay(300);
				if (owner.IsDisposed || installer.HasExited || !ready.WaitOne(0))
				{
					continue;
				}
				bool closed = false;
				string problem = null;
				try
				{
					problem = await PublicExitGate.Prepare(owner);
					if (string.IsNullOrEmpty(problem) && !owner.IsDisposed && !installer.HasExited)
					{
						owner.Close();
						closed = owner.IsDisposed || !owner.Visible;
					}
				}
				finally
				{
					if (!closed && !owner.IsDisposed)
					{
						PublicExitGate.Cancel(owner);
						using (MemoryMappedViewAccessor memoryMappedViewAccessor = status.CreateViewAccessor())
						{
							byte[] bytes = Encoding.UTF8.GetBytes((!string.IsNullOrEmpty(problem) && problem.Length <= 64) ? problem : "请回到朗夜帧确认保存提示，处理后再试。");
							memoryMappedViewAccessor.WriteArray(4L, bytes, 0, bytes.Length);
							memoryMappedViewAccessor.Write(0L, bytes.Length);
						}
						held.Set();
					}
				}
			}
		}
		catch (Exception)
		{
		}
		finally
		{
			if (installer != null)
			{
				installer.Dispose();
			}
			Array.Clear(state, 0, state.Length);
		}
	}

	internal static byte[] ForRelease(byte[] secret)
	{
		using HMACSHA256 hMACSHA = new HMACSHA256(secret);
		return hMACSHA.ComputeHash(Utf8.GetBytes("public-updates/1/2a546be7da15fb752c3193a067572379"));
	}

	private static string Hex(byte[] bytes)
	{
		return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
	}

	internal static string Key(byte[] state, string component)
	{
		using HMACSHA256 hMACSHA = new HMACSHA256(state);
		return Hex(hMACSHA.ComputeHash(Utf8.GetBytes("object/" + component)));
	}

	private static byte[] Fetch(byte[] state, string component, int bound)
	{
		return FetchWithProgress(state, component, bound, null, CancellationToken.None);
	}

	private static byte[] FetchWithProgress(byte[] state, string component, int bound, IProgress<int> report, CancellationToken token)
	{
		string text = "https://langyezhen.cn/studio-public/parts/" + Key(state, component) + ".bin";
		if (component == "announcement")
		{
			text = text + "?check=" + DateTime.UtcNow.ToString("yyyyMMddHH");
		}
		int num = 0;
		while (true)
		{
			token.ThrowIfCancellationRequested();
			HttpWebRequest httpWebRequest = (HttpWebRequest)WebRequest.Create(text);
			httpWebRequest.AllowAutoRedirect = false;
			httpWebRequest.UseDefaultCredentials = false;
			httpWebRequest.UserAgent = "LangyePublicUpdate/1";
			httpWebRequest.Timeout = ((component == "announcement") ? 5000 : 25000);
			httpWebRequest.ReadWriteTimeout = httpWebRequest.Timeout;
			httpWebRequest.MaximumResponseHeadersLength = 16;
			httpWebRequest.CachePolicy = new RequestCachePolicy(RequestCacheLevel.NoCacheNoStore);
			if (num == 0)
			{
				httpWebRequest.Proxy = null;
			}
			try
			{
				using (token.Register(httpWebRequest.Abort))
				{
					using HttpWebResponse httpWebResponse = (HttpWebResponse)httpWebRequest.GetResponse();
					if (httpWebResponse.StatusCode != HttpStatusCode.OK || httpWebResponse.ContentLength <= 28 || httpWebResponse.ContentLength > bound + 28 || !string.IsNullOrEmpty(httpWebResponse.ContentEncoding))
					{
						throw new InvalidDataException();
					}
					byte[] array = new byte[(int)httpWebResponse.ContentLength];
					using (Stream stream = httpWebResponse.GetResponseStream())
					{
						int num2 = 0;
						Stopwatch stopwatch = Stopwatch.StartNew();
						while (num2 < array.Length)
						{
							int num3 = stream.Read(array, num2, array.Length - num2);
							if (num3 <= 0 || stopwatch.ElapsedMilliseconds > ((report == null) ? (httpWebRequest.Timeout * 2) : 240000))
							{
								throw new EndOfStreamException();
							}
							num2 += num3;
							report?.Report(100 * num2 / array.Length);
						}
					}
					return BetaPackageStream.UpdateRecord(component, state, array);
				}
			}
			catch (WebException ex)
			{
				if (ex.Response != null)
				{
					ex.Response.Close();
					throw;
				}
				if (num != 0 || ex.Status == WebExceptionStatus.TrustFailure || ex.Status == WebExceptionStatus.SecureChannelFailure)
				{
					throw;
				}
			}
			num++;
		}
	}

	internal static Offer Parse(byte[] data, Version current, X509Certificate2 signer)
	{
		if (data == null || data.Length > 8192 || signer == null)
		{
			throw new InvalidDataException();
		}
		JavaScriptSerializer javaScriptSerializer = new JavaScriptSerializer();
		javaScriptSerializer.MaxJsonLength = 8192;
		javaScriptSerializer.RecursionLimit = 4;
		JavaScriptSerializer javaScriptSerializer2 = javaScriptSerializer;
		Signed signed = javaScriptSerializer2.Deserialize<Signed>(Utf8.GetString(data));
		byte[] array = Convert.FromBase64String(signed.payload);
		using (RSA rSA = signer.GetRSAPublicKey())
		{
			if (rSA == null || !rSA.VerifyData(array, Convert.FromBase64String(signed.signature), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
			{
				throw new InvalidDataException();
			}
		}
		Offer offer = javaScriptSerializer2.Deserialize<Offer>(Utf8.GetString(array));
		if (offer == null || offer.product != "langye-public-windows" || offer.source != "2a546be7da15fb752c3193a067572379" || !Version.TryParse(offer.version, out var result) || result.Build < 0 || result.Revision >= 0 || result.ToString(3) != offer.version || offer.notes == null || offer.notes.Length > 380)
		{
			throw new InvalidDataException();
		}
		if (result <= new Version(current.Major, current.Minor, current.Build))
		{
			return null;
		}
		if (offer.size < 65536 || offer.size >= 4194304 || !Regex.IsMatch(offer.sha256 ?? "", "\\A[0-9a-f]{64}\\z"))
		{
			throw new InvalidDataException();
		}
		return offer;
	}

	private static X509Certificate2 Certificate(string path)
	{
		using X509Certificate certificate = X509Certificate.CreateFromSignedFile(path);
		return new X509Certificate2(certificate);
	}

	private static Offer Check(byte[] state)
	{
		Assembly executingAssembly = Assembly.GetExecutingAssembly();
		using X509Certificate2 signer = Certificate(executingAssembly.Location);
		return Parse(Fetch(state, "announcement", 8192), executingAssembly.GetName().Version, signer);
	}

	internal static void Match(Stream file, Offer update)
	{
		if (file.Length != update.size)
		{
			throw new InvalidDataException();
		}
		using SHA256 sHA = SHA256.Create();
		if (Hex(sHA.ComputeHash(file)) != update.sha256)
		{
			throw new InvalidDataException();
		}
	}

	internal static Process StartVerified(string setup, string app, Offer update, string idTag, CancellationToken token)
	{
		using FileStream file = new FileStream(setup, FileMode.Open, FileAccess.Read, FileShare.Read);
		Match(file, update);
		using (X509Certificate2 x509Certificate = Certificate(app))
		{
			using X509Certificate2 x509Certificate2 = Certificate(setup);
			if (!string.Equals(x509Certificate.Thumbprint, x509Certificate2.Thumbprint, StringComparison.OrdinalIgnoreCase))
			{
				throw new InvalidDataException();
			}
		}
		AssemblyName assemblyName = AssemblyName.GetAssemblyName(setup);
		if (assemblyName.Name != "朗夜帧公开版在线安装" || assemblyName.Version.ToString() != update.version + ".0")
		{
			throw new InvalidDataException();
		}
		string directoryName = Path.GetDirectoryName(app);
		ProcessStartInfo processStartInfo = new ProcessStartInfo(setup, "--upgrade-from \"" + directoryName + "\"");
		processStartInfo.UseShellExecute = false;
		processStartInfo.WorkingDirectory = Path.GetDirectoryName(setup);
		ProcessStartInfo processStartInfo2 = processStartInfo;
		token.ThrowIfCancellationRequested();
		processStartInfo2.EnvironmentVariables["LANGYE_PUBLIC_UPDATE_HANDOFF"] = idTag;
		Process process = Process.Start(processStartInfo2);
		if (process == null)
		{
			throw new IOException();
		}
		return process;
	}

	private static Process Open(byte[] state, Offer update, IProgress<int> report, CancellationToken token, string idTag)
	{
		byte[] array = FetchWithProgress(state, "setup/" + update.sha256, update.size, report, token);
		try
		{
			using (MemoryStream file = new MemoryStream(array, writable: false))
			{
				Match(file, update);
			}
			string location = Assembly.GetExecutingAssembly().Location;
			string path = Bootstrap.UpdateFolder(Path.GetDirectoryName(location));
			string text = Path.Combine(path, update.sha256 + ".exe");
			if (!File.Exists(text))
			{
				string text2 = Path.Combine(path, Guid.NewGuid().ToString("N") + ".part");
				using (FileStream fileStream = new FileStream(text2, FileMode.CreateNew, FileAccess.Write, FileShare.None))
				{
					fileStream.Write(array, 0, array.Length);
					fileStream.Flush(flushToDisk: true);
				}
				File.Move(text2, text);
			}
			if ((File.GetAttributes(text) & FileAttributes.ReparsePoint) != 0)
			{
				throw new InvalidDataException();
			}
			return StartVerified(text, location, update, idTag, token);
		}
		finally
		{
			Array.Clear(array, 0, array.Length);
		}
	}
}
