using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

internal static class Bootstrap
{
	private sealed class FolderPins : IDisposable
	{
		private readonly Dictionary<string, SafeFileHandle> pins = new Dictionary<string, SafeFileHandle>(StringComparer.OrdinalIgnoreCase);

		[DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "CreateFileW", SetLastError = true)]
		private static extern SafeFileHandle OpenFolder(string path, uint access, FileShare sharing, IntPtr security, uint mode, uint flags, IntPtr template);

		internal void PinAncestors(string folder)
		{
			string text = Path.GetPathRoot(folder);
			string[] array = folder.Substring(text.Length).Split(Path.DirectorySeparatorChar);
			foreach (string text2 in array)
			{
				if (text2.Length != 0)
				{
					text = Path.Combine(text, text2);
					Pin(text);
				}
			}
		}

		internal void Pin(string path)
		{
			if (!pins.ContainsKey(path))
			{
				SafeFileHandle safeFileHandle = OpenFolder(IoName(path, tree: true), 0u, FileShare.ReadWrite, IntPtr.Zero, 3u, 35651584u, IntPtr.Zero);
				if (safeFileHandle.IsInvalid)
				{
					safeFileHandle.Dispose();
					throw new IOException("组件目录暂时不可用。");
				}
				pins.Add(path, safeFileHandle);
				RejectLinks(path);
			}
		}

		public void Dispose()
		{
			foreach (SafeFileHandle value in pins.Values)
			{
				value.Dispose();
			}
			pins.Clear();
		}
	}

	private sealed class VerifiedFiles : IDisposable
	{
		private readonly List<FileStream> handles = new List<FileStream>();

		internal VerifiedFiles(string root, Dictionary<string, string> entries, List<string> extra = null)
		{
			root = IoName(root, tree: true);
			try
			{
				HashSet<string> hashSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
				Stack<string> stack = new Stack<string>();
				stack.Push(root);
				while (stack.Count > 0)
				{
					string path = stack.Pop();
					RejectLinks(path);
					string[] directories = Directory.GetDirectories(path);
					foreach (string item in directories)
					{
						stack.Push(item);
					}
					string[] files = Directory.GetFiles(path);
					foreach (string text in files)
					{
						RejectLinks(text);
						string text2 = text.Substring(root.Length + 1).Replace('\\', '/');
						if (!entries.TryGetValue(text2, out var value))
						{
							if (extra == null)
							{
								throw new InvalidDataException("发现发行清单以外的程序文件。");
							}
							extra.Add(text2);
							continue;
						}
						if (!hashSet.Add(text2))
						{
							throw new InvalidDataException("程序清单中有重复路径。");
						}
						FileStream fileStream = new FileStream(IoName(text), FileMode.Open, FileAccess.Read, FileShare.Read);
						handles.Add(fileStream);
						if (Digest(fileStream) != value)
						{
							throw new InvalidDataException("程序文件校验失败：" + Path.GetFileName(text));
						}
					}
				}
				if (hashSet.Count != entries.Count)
				{
					throw new InvalidDataException("程序文件缺失。");
				}
			}
			catch
			{
				Dispose();
				throw;
			}
		}

		public void Dispose()
		{
			foreach (FileStream handle in handles)
			{
				handle.Dispose();
			}
			handles.Clear();
		}
	}

	private sealed class MigrationException : IOException
	{
		public MigrationException(string message)
			: base(message)
		{
		}
	}

	public sealed class EntryWindow : MarshalByRefObject
	{
		public byte[] UpdateState { get; private set; }

		public override object InitializeLifetimeService()
		{
			return null;
		}

		public bool Authorize(string parent, string root)
		{
			AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", isEnabled: false);
			AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", isEnabled: false);
			ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
			Application.EnableVisualStyles();
			Dictionary<string, string> core = Manifest(out var release);
			if (!string.Equals(root, SafePath(parent, release), StringComparison.Ordinal))
			{
				throw new InvalidDataException("公开版组件目录与版本不匹配。");
			}
			byte[] array = BetaActivation.Ask();
			if (array == null)
			{
				return false;
			}
			try
			{
				PrepareComponents(parent, root, core, array);
				try
				{
					UpdateState = InvitedUpdates.ForRelease(array);
				}
				catch (CryptographicException)
				{
					UpdateState = null;
				}
				return true;
			}
			finally
			{
				Array.Clear(array, 0, array.Length);
			}
		}
	}

	private static readonly Assembly Self = Assembly.GetExecutingAssembly();

	private static byte[] pendingUpdate;

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
	private static extern bool SetDllDirectory(string directory);

	private static string Digest(Stream stream)
	{
		using SHA256 sHA = SHA256.Create();
		return BitConverter.ToString(sHA.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
	}

	private static string IoName(string path, bool tree = false)
	{
		if ((tree || path.Length >= 240) && path.Length >= 3 && char.IsLetter(path[0]) && path[1] == ':' && path[2] == '\\')
		{
			return "\\\\?\\" + path;
		}
		return path;
	}

	private static void RejectLinks(string path)
	{
		if ((File.GetAttributes(IoName(path)) & FileAttributes.ReparsePoint) != 0)
		{
			throw new InvalidDataException("程序目录中出现了文件链接。");
		}
	}

	private static string SafePath(string root, string relative)
	{
		if (relative.IndexOfAny(new char[2] { ':', '\\' }) >= 0 || Path.IsPathRooted(relative))
		{
			throw new InvalidDataException("程序清单的路径无效。");
		}
		string fullPath = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
		if (!fullPath.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
		{
			throw new InvalidDataException("程序文件超出了安装目录。");
		}
		return fullPath;
	}

	private static Dictionary<string, string> Manifest(out string release, string name = "release.list")
	{
		Dictionary<string, string> dictionary = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
		using Stream stream = Self.GetManifestResourceStream(name);
		release = Digest(stream);
		stream.Position = 0L;
		using StreamReader streamReader = new StreamReader(stream, Encoding.UTF8);
		string text;
		while ((text = streamReader.ReadLine()) != null)
		{
			if (text.Length < 66 || text[64] != '\t')
			{
				throw new InvalidDataException("发行清单不完整。");
			}
			dictionary.Add(text.Substring(65), text.Substring(0, 64));
		}
		return dictionary;
	}

	private static void Extract(string parent, string root, Dictionary<string, string> entries, bool suite, byte[] unlock)
	{
		if (Directory.Exists(root))
		{
			return;
		}
		string text = Path.Combine(parent, ".install-" + Guid.NewGuid().ToString("N"));
		Directory.CreateDirectory(text);
		try
		{
			using (ZipArchive zipArchive = new ZipArchive(new BetaPackageStream(suite, unlock), ZipArchiveMode.Read))
			{
				if (zipArchive.Entries.Count != entries.Count)
				{
					throw new InvalidDataException("内置程序包不完整。");
				}
				foreach (ZipArchiveEntry entry in zipArchive.Entries)
				{
					if (!entries.ContainsKey(entry.FullName))
					{
						throw new InvalidDataException("内置程序包与发行清单不符。");
					}
					string path = SafePath(text, entry.FullName);
					Directory.CreateDirectory(IoName(Path.GetDirectoryName(path)));
					using Stream stream = entry.Open();
					using FileStream destination = new FileStream(IoName(path), FileMode.CreateNew, FileAccess.Write, FileShare.None);
					stream.CopyTo(destination);
				}
			}
			using (new VerifiedFiles(text, entries))
			{
			}
			Directory.Move(text, root);
		}
		finally
		{
			if (Directory.Exists(text))
			{
				RemoveStage(IoName(text, tree: true));
			}
		}
	}

	private static void RemoveStage(string directory)
	{
		RejectLinks(directory);
		string[] files = Directory.GetFiles(directory);
		foreach (string path in files)
		{
			File.Delete(path);
		}
		string[] directories = Directory.GetDirectories(directory);
		foreach (string text in directories)
		{
			if ((File.GetAttributes(text) & FileAttributes.ReparsePoint) != 0)
			{
				Directory.Delete(text);
			}
			else
			{
				RemoveStage(text);
			}
		}
		Directory.Delete(directory);
	}

	private static VerifiedFiles OpenCache(string root, Dictionary<string, string> entries)
	{
		string fileName = Path.GetFileName(root);
		string directoryName = Path.GetDirectoryName(root);
		bool flag = Path.GetFileName(directoryName) == "联合工作台组件";
		string text = (flag ? Path.GetDirectoryName(directoryName) : directoryName);
		if (Path.GetFileName(text) != "程序缓存" || fileName.Length != 64 || fileName.Trim("0123456789abcdef".ToCharArray()).Length != 0)
		{
			throw new InvalidDataException("组件缓存位置不正确。");
		}
		RejectLinks(text);
		RejectLinks(directoryName);
		List<string> list = new List<string>();
		VerifiedFiles verifiedFiles = new VerifiedFiles(root, entries, list);
		if (list.Count == 0)
		{
			return verifiedFiles;
		}
		try
		{
			string text2 = Path.Combine(text, "隔离-" + Guid.NewGuid().ToString("N"));
			using FolderPins folderPins = new FolderPins();
			folderPins.PinAncestors(root);
			Directory.CreateDirectory(text2);
			folderPins.Pin(text2);
			string path = Path.Combine(text2, "来源.txt");
			using StreamWriter streamWriter = new StreamWriter(new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read), Encoding.UTF8);
			streamWriter.WriteLine((flag ? "联合工作台组件/" : "") + fileName);
			int num = 0;
			foreach (string item in list)
			{
				if (item.IndexOfAny(new char[4] { '\\', ':', '\r', '\n' }) >= 0)
				{
					throw new InvalidDataException("程序缓存包含异常路径。");
				}
				string text3 = root;
				string[] array = item.Split('/');
				int num2 = 0;
				while (num2 < array.Length)
				{
					string text4 = array[num2];
					switch (text4)
					{
					default:
						if (!(text4.TrimEnd(' ', '.') != text4))
						{
							text3 = Path.Combine(text3, text4);
							if (num2 != array.Length - 1)
							{
								folderPins.Pin(text3);
							}
							num2++;
							break;
						}
						goto case "";
					case "":
					case ".":
					case "..":
						throw new InvalidDataException("程序缓存包含异常路径。");
					}
				}
				RejectLinks(text3);
				string text5 = (++num).ToString("D6") + ".isolated";
				streamWriter.WriteLine(text5 + "\t" + item);
				streamWriter.Flush();
				File.Move(IoName(text3, tree: true), IoName(Path.Combine(text2, text5), tree: true));
			}
		}
		catch (Exception ex)
		{
			if (!(ex is IOException) && !(ex is UnauthorizedAccessException))
			{
				throw;
			}
			throw new IOException("组件缓存有额外文件，暂时无法隔离。请关闭所有朗夜帧窗口和占用缓存的程序后重试。工程和原素材已保留。");
		}
		finally
		{
			verifiedFiles.Dispose();
		}
		return new VerifiedFiles(root, entries);
	}

	private static void QueueProject(string local, string file)
	{
		if (file.Length < 4 || !char.IsLetter(file[0]) || file[1] != ':' || (file[2] != '\\' && file[2] != '/') || file.IndexOf(':', 2) >= 0 || file.IndexOfAny(Path.GetInvalidPathChars()) >= 0 || !string.Equals(Path.GetExtension(file), ".lyzproj", StringComparison.OrdinalIgnoreCase))
		{
			throw new ArgumentException("请选择本机的朗夜帧工程文件。");
		}
		file = Path.GetFullPath(file);
		if (!File.Exists(file))
		{
			throw new FileNotFoundException("找不到这个工程文件，请确认磁盘已连接。");
		}
		string text = Path.Combine(local, "LangyeStudio");
		Directory.CreateDirectory(text);
		RejectLinks(text);
		string text2 = Path.Combine(text, "OpenProjects");
		Directory.CreateDirectory(text2);
		RejectLinks(text2);
		string text3 = Path.Combine(text2, Guid.NewGuid().ToString("D"));
		long num = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000;
		string value = "{\"file\":\"" + file.Replace("\\", "\\\\") + "\",\"time\":" + num.ToString(CultureInfo.InvariantCulture) + "}";
		using (FileStream stream = new FileStream(text3 + ".tmp", FileMode.CreateNew, FileAccess.Write, FileShare.None))
		{
			using StreamWriter streamWriter = new StreamWriter(stream, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
			streamWriter.Write(value);
		}
		File.Move(text3 + ".tmp", text3 + ".json");
	}

	[STAThread]
	private static int Main(string[] args)
	{
		AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", isEnabled: false);
		AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", isEnabled: false);
		bool flag = args.Length == 1 && args[0] == "--verify";
		try
		{
			if (!SetDllDirectory(""))
			{
				return 2;
			}
			BetaPackageStream.Check(flag);
			if (flag)
			{
				return 0;
			}
			BetaProfile();
		}
		catch (Exception ex)
		{
			if (!flag)
			{
				MessageBox.Show(ex.Message, "朗夜帧公开版", MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
			}
			return 2;
		}
		string environmentVariable = Environment.GetEnvironmentVariable("LOCALAPPDATA");
		if (args.Length > 0 && args[0] == "--open-project")
		{
			if (args.Length != 2)
			{
				return 2;
			}
			try
			{
				QueueProject(environmentVariable, args[1]);
			}
			catch (Exception ex2)
			{
				MessageBox.Show(ex2.Message, "朗夜帧 · 打开工程", MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
				return 2;
			}
		}
		string text;
		using (SHA256 sHA = SHA256.Create())
		{
			text = BitConverter.ToString(sHA.ComputeHash(Encoding.UTF8.GetBytes(environmentVariable)), 0, 8);
		}
		bool createdNew;
		using EventWaitHandle eventWaitHandle = new EventWaitHandle(initialState: false, EventResetMode.AutoReset, "Local\\LangyePublicSession-" + text + "-show", out createdNew);
		if (!createdNew)
		{
			eventWaitHandle.Set();
			return 0;
		}
		int num = Run();
		return (num == 75) ? Run(useActive: true) : num;
	}

	private static int Run(bool useActive = false)
	{
		try
		{
			string fullPath = Path.GetFullPath(Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "朗夜帧剪辑室-防篡改内测"));
			Directory.CreateDirectory(fullPath);
			string path = Path.Combine(fullPath, "工作数据位置.txt");
			string[] array = (File.Exists(path) ? File.ReadAllLines(path) : new string[0]);
			string path2;
			if (array.Length > 1 && !useActive)
			{
				path2 = array[1];
			}
			else
			{
				path2 = ((array.Length > 0) ? array[0] : fullPath);
			}
			path2 = Path.GetFullPath(path2);
			if (!string.Equals(path2, fullPath, StringComparison.OrdinalIgnoreCase) && (!File.Exists(Path.Combine(path2, ".朗夜帧工作区")) || File.ReadAllText(Path.Combine(path2, ".朗夜帧工作区")) != fullPath))
			{
				throw new IOException("工作数据磁盘未连接，请接回所选磁盘。");
			}
			RejectLinks(path2);
			string text = Path.Combine(path2, "程序缓存");
			Directory.CreateDirectory(text);
			RejectLinks(fullPath);
			RejectLinks(text);
			Dictionary<string, string> entries = Manifest(out var release);
			string text2 = SafePath(text, release);
			string text3;
			using (MemoryStream stream = new MemoryStream(Encoding.UTF8.GetBytes(text2.ToUpperInvariant())))
			{
				text3 = Digest(stream);
			}
			using (Mutex mutex = new Mutex(initiallyOwned: false, "Local\\LangyePublicRelease-" + text3))
			{
				bool flag;
				try
				{
					flag = mutex.WaitOne(60000);
				}
				catch (AbandonedMutexException)
				{
					flag = true;
				}
				if (!flag)
				{
					throw new IOException("另一份程序正在准备首次启动，请稍后重试。");
				}
				try
				{
					AppDomainSetup appDomainSetup = new AppDomainSetup();
					appDomainSetup.ApplicationBase = Path.GetDirectoryName(Self.Location);
					appDomainSetup.TargetFrameworkName = ".NETFramework,Version=v4.8";
					AppDomainSetup info = appDomainSetup;
					AppDomain appDomain = AppDomain.CreateDomain("朗夜帧 · 邮箱核验", null, info);
					try
					{
						EntryWindow entryWindow = (EntryWindow)appDomain.CreateInstanceFromAndUnwrap(Self.Location, typeof(EntryWindow).FullName);
						if (!entryWindow.Authorize(text, text2))
						{
							return 1;
						}
						pendingUpdate = entryWindow.UpdateState;
					}
					finally
					{
						AppDomain.Unload(appDomain);
					}
				}
				finally
				{
					mutex.ReleaseMutex();
				}
			}
			using (OpenCache(text2, entries))
			{
				using (new FileStream(Path.Combine(fullPath, "工作空间使用锁"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
				{
					if (array.Length > 1 && !useActive)
					{
						string text4 = Path.Combine(text2, "程序");
						ProcessStartInfo processStartInfo = new ProcessStartInfo(Path.Combine(text4, "runtime", "node.exe"), "work-storage.mjs --migrate-work");
						processStartInfo.WorkingDirectory = text4;
						processStartInfo.CreateNoWindow = true;
						processStartInfo.UseShellExecute = false;
						processStartInfo.EnvironmentVariables.Remove("NODE_OPTIONS");
						processStartInfo.EnvironmentVariables.Remove("NODE_PATH");
						processStartInfo.RedirectStandardError = true;
						processStartInfo.StandardErrorEncoding = Encoding.UTF8;
						using Process process = Process.Start(processStartInfo);
						string text5 = process.StandardError.ReadToEnd();
						process.WaitForExit();
						if (process.ExitCode == 75)
						{
							return 75;
						}
						if (process.ExitCode != 0)
						{
							throw new MigrationException("工作数据迁移未完成。请保留原位置和目标位置的文件。\r\n" + text5);
						}
					}
					Environment.SetEnvironmentVariable("LANGYE_WORK_ROOT", path2);
					Environment.SetEnvironmentVariable("PYTHONDONTWRITEBYTECODE", "1");
					if (!SetDllDirectory(text2))
					{
						throw new IOException("无法载入窗口运行库。");
					}
					Environment.SetEnvironmentVariable("LANGYE_RELEASE_EXE", Self.Location);
					LabelBetaWindow();
					Assembly assembly = Assembly.LoadFrom(Path.Combine(text2, "StudioWindow.dll"));
					assembly.GetType("OwnerStudio", throwOnError: true).GetMethod("OpenWindow", BindingFlags.Static | BindingFlags.Public).Invoke(null, null);
				}
			}
			return 0;
		}
		catch (Exception ex2)
		{
			MessageBox.Show("工作台已停止启动。\r\n" + ex2.GetBaseException().Message + ((ex2 is MigrationException) ? "" : "\r\n请使用朗夜帧官网提供的原版程序。文件校验失败时，可关闭工作台后移走“程序缓存”文件夹再启动。工程单独保存在“工程数据”。"), "朗夜帧公开版 · 启动检查", MessageBoxButtons.OK, MessageBoxIcon.Exclamation);
			return 2;
		}
	}

	internal static string UpdateFolder(string home)
	{
		RejectLinks(home);
		return PrivateDir(PrivateDir(PrivateDir(home, "独立数据"), "Temp"), "公开版更新");
	}

	private static void LabelBetaWindow()
	{
		EventHandler label = null;
		label = (object param0, EventArgs param1) =>
		{
			foreach (Form openForm in Application.OpenForms)
			{
				if (!openForm.IsDisposed && !(openForm.GetType().Name != "OwnerStudio"))
				{
					Application.Idle -= label;
					string title = "朗夜帧公开版 · V" + Self.GetName().Version.ToString(3) + " · 公开版";
					openForm.TextChanged += (object sender, EventArgs args) =>
					{
						if (sender is Form form2 && form2.Text.Contains("正式版"))
						{
							form2.Text = title;
						}
					};
					openForm.Text = title;
					byte[] state = pendingUpdate;
					pendingUpdate = null;
					InvitedUpdates.Attach(openForm, state);
					break;
				}
			}
		};
		Application.Idle += label;
	}

	private static string PrivateDir(string parent, string folder)
	{
		string text = SafePath(parent.TrimEnd(Path.DirectorySeparatorChar), folder);
		Directory.CreateDirectory(text);
		RejectLinks(text);
		return text;
	}

	private static void BetaProfile()
	{
		string directoryName = Path.GetDirectoryName(Self.Location);
		RejectLinks(directoryName);
		if (File.Exists(Path.Combine(directoryName, "程序", "LangyeStudio.exe")) || File.Exists(Path.Combine(directoryName, "LangyeUpdate.exe")) || File.Exists(Path.Combine(directoryName, "LangyeStudio.exe")))
		{
			throw new IOException("请把公开版包单独解压到新文件夹，勿与其他版本放在一起。");
		}
		if (directoryName.Length > 110 || new Uri(directoryName).IsUnc)
		{
			throw new IOException("请把公开版安装包放在本机较短的路径，例如 D:\\朗夜帧公开版。");
		}
		Environment.CurrentDirectory = directoryName;
		string parent = PrivateDir(directoryName, "独立数据");
		string text = PrivateDir(parent, "Local");
		string parent2 = PrivateDir(text, "朗夜帧剪辑室-防篡改内测");
		string value = PrivateDir(parent, "Temp");
		string[] array = new string[23]
		{
			"NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "ELECTRON_RUN_AS_NODE", "LANGYE_PREVIEW_PROFILE", "LANGYE_RELEASE_EXE", "LANGYE_WORK_ROOT", "LANGYE_DESKTOP_MODE", "LANGYE_TEST_ROOT",
			"LANGYE_LICENSE_MOCK", "LANGYE_BOARD_SEEDANCE_FILE", "LANGYE_PORTABLE_SUITE", "LANGYE_PORT", "LANGYE_DESK_HOST", "LANGYE_DESK_SECRET", "LANGYE_DIRECTOR_RUNTIME", "LANGYE_OPENCODE_HOST", "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
			"WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "PYTHONPATH", "PYTHONHOME"
		};
		foreach (string variable in array)
		{
			Environment.SetEnvironmentVariable(variable, null);
		}
		Environment.SetEnvironmentVariable("LOCALAPPDATA", text);
		Environment.SetEnvironmentVariable("APPDATA", PrivateDir(parent, "Roaming"));
		Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", PrivateDir(parent2, "窗口数据"));
		string[] array2 = new string[3] { "TEMP", "TMP", "TMPDIR" };
		foreach (string variable2 in array2)
		{
			Environment.SetEnvironmentVariable(variable2, value);
		}
	}

	private static void InstallComponents(string parent, string root, Dictionary<string, string> core, byte[] unlock)
	{
		Dictionary<string, string> dictionary = Manifest(out var _, "suite.list");
		string text = PrivateDir(parent, "联合工作台组件");
		string text2 = SafePath(text, "7f2850ce28e0ee5e0d37eb14537a52c697696db9e120626227537721e254fc8c");
		bool flag = Directory.Exists(text2);
		Extract(parent, root, core, suite: false, unlock);
		if (!flag)
		{
			Extract(text, text2, dictionary, suite: true, unlock);
			return;
		}
		string path = Path.Combine(text2, ".ready");
		if (File.Exists(path))
		{
			RejectLinks(path);
			dictionary.Add(".ready", "631c4565f20758cb1fe04720db5745b3fbe23908e18b21282b8c04c933e6b0aa");
		}
		using (OpenCache(text2, dictionary))
		{
		}
	}

	private static void PrepareComponents(string parent, string root, Dictionary<string, string> core, byte[] unlock)
	{
		bool flag = !Directory.Exists(root) || !Directory.Exists(Path.Combine(parent, "联合工作台组件", "7f2850ce28e0ee5e0d37eb14537a52c697696db9e120626227537721e254fc8c"));
		Form dialog = new Form();
		try
		{
			dialog.Text = "朗夜帧公开版";
			dialog.AutoScaleDimensions = new SizeF(96f, 96f);
			dialog.AutoScaleMode = AutoScaleMode.Dpi;
			dialog.ClientSize = new Size(458, 138);
			dialog.BackColor = Color.FromArgb(18, 21, 30);
			dialog.ForeColor = Color.FromArgb(232, 239, 255);
			dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
			dialog.StartPosition = FormStartPosition.CenterScreen;
			dialog.Icon = Icon.ExtractAssociatedIcon(Self.Location);
			Form form = dialog;
			Form form2 = dialog;
			bool flag2 = (dialog.ControlBox = false);
			bool maximizeBox = (form2.MinimizeBox = flag2);
			form.MaximizeBox = maximizeBox;
			Label label = new Label();
			label.Bounds = new Rectangle(26, 26, 412, 52);
			label.Font = new Font("Microsoft YaHei UI", 11f);
			label.Text = (flag ? "正在准备剪辑台和联合工作台…\n首次解压和校验需要一点时间，请保留全部文件。" : "正在检查公开版组件，马上进入剪辑台…");
			Label value = label;
			ProgressBar progressBar = new ProgressBar();
			progressBar.Bounds = new Rectangle(30, 94, 394, 7);
			progressBar.Style = ProgressBarStyle.Marquee;
			progressBar.MarqueeAnimationSpeed = 34;
			ProgressBar value2 = progressBar;
			dialog.Controls.Add(value);
			dialog.Controls.Add(value2);
			bool complete = false;
			Exception failure = null;
			dialog.FormClosing += (object o, FormClosingEventArgs ev) =>
			{
				if (!complete)
				{
					ev.Cancel = true;
				}
			};
			dialog.Shown += async (object param0, EventArgs param1) =>
			{
				try
				{
					int num = default;
					_ = num;
					_ = 0;
					try
					{
						await Task.Run(() =>
						{
							InstallComponents(parent, root, core, unlock);
						});
					}
					catch (Exception ex)
					{
						failure = ex;
					}
				}
				finally
				{
					complete = true;
					dialog.Close();
				}
			};
			dialog.ShowDialog();
			if (failure != null)
			{
				ExceptionDispatchInfo.Capture(failure).Throw();
			}
		}
		finally
		{
			if (dialog != null)
			{
				((IDisposable)dialog).Dispose();
			}
		}
	}
}
