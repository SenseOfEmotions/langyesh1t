using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

internal sealed class BetaPackageStream : Stream
{
	private struct AuthInfo
	{
		internal int Size;

		internal int Version;

		internal IntPtr Nonce;

		internal int NonceLength;

		internal IntPtr AAD;

		internal int AADLength;

		internal IntPtr Tag;

		internal int TagLength;

		internal IntPtr MacContext;

		internal int MacLength;

		internal int ProcessedAAD;

		internal ulong ProcessedData;

		internal int Flags;
	}

	private const int Chunk = 4194304;

	private const int NonceSize = 12;

	private const int TagSize = 16;

	private const int Extra = 28;

	private readonly string label;

	private readonly long length;

	private long current = -1L;

	private long position;

	private readonly byte[] clear;

	private readonly byte[] cipher;

	private readonly byte[] nonce = new byte[12];

	private readonly byte[] tag = new byte[16];

	private readonly Stream input;

	private IntPtr algorithm;

	private IntPtr key;

	private bool disposed;

	public override bool CanRead => !disposed;

	public override bool CanSeek => !disposed;

	public override bool CanWrite => false;

	public override long Length => length;

	public override long Position
	{
		get
		{
			return position;
		}
		set
		{
			Seek(value, SeekOrigin.Begin);
		}
	}

	[DllImport("bcrypt.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
	private static extern int BCryptOpenAlgorithmProvider(out IntPtr alg, string name, string provider, int flags);

	[DllImport("bcrypt.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
	private static extern int BCryptSetProperty(IntPtr alg, string name, byte[] value, int length, int flags);

	[DllImport("bcrypt.dll")]
	private static extern int BCryptGenerateSymmetricKey(IntPtr alg, out IntPtr result, IntPtr buffer, int bufferSize, byte[] secret, int secretLength, int flags);

	[DllImport("bcrypt.dll")]
	private static extern int BCryptDecrypt(IntPtr h, byte[] data, int length, ref AuthInfo auth, IntPtr iv, int ivSize, [Out] byte[] output, int outputSize, out int written, int flags);

	[DllImport("bcrypt.dll")]
	private static extern int BCryptDestroyKey(IntPtr h);

	[DllImport("bcrypt.dll")]
	private static extern int BCryptCloseAlgorithmProvider(IntPtr h, int flags);

	private static void Success(int status)
	{
		if (status != 0)
		{
			throw new CryptographicException("公开版组件验证失败，请从原公开版安装包完整解压。");
		}
	}

	private static string PathOf(bool suite)
	{
		string text = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "程序");
		string text2 = Path.Combine(text, suite ? "工作台组件.lyb" : "剪辑组件.lyb");
		if (!File.Exists(text2) || (File.GetAttributes(text) & FileAttributes.ReparsePoint) != 0 || (File.GetAttributes(text2) & FileAttributes.ReparsePoint) != 0)
		{
			throw new IOException("未找到完整的加密组件，请将压缩包完整解压。");
		}
		return text2;
	}

	private static long Expected(long bytes)
	{
		checked
		{
			return bytes + unchecked(checked(bytes + 4194304 - 1) / 4194304) * 28;
		}
	}

	internal static void Check(bool scan)
	{
		bool[] array = new bool[2] { false, true };
		foreach (bool flag in array)
		{
			using FileStream fileStream = File.OpenRead(PathOf(flag));
			if (fileStream.Length != Expected(flag ? 996752026 : 984025369))
			{
				throw new IOException("公开版组件不完整，请将压缩包完整解压。");
			}
			if (!scan)
			{
				continue;
			}
			using SHA256 sHA = SHA256.Create();
			string text = BitConverter.ToString(sHA.ComputeHash(fileStream)).Replace("-", "").ToLowerInvariant();
			if (text != (flag ? "7c86f95f9083a127bb9b086810661d7220e80fdc5b546518875d9545a821667f" : "775002f9123c2076dd4dea1b66dd4a54d678626cb09401ad5c4928c91ea0ef63"))
			{
				throw new InvalidDataException("公开版组件校验未通过。");
			}
		}
	}

	internal BetaPackageStream(bool suite, byte[] secret)
		: this(File.OpenRead(PathOf(suite)), suite ? 996752026 : 984025369, suite ? "suite" : "core", secret)
	{
	}

	internal static byte[] UpdateRecord(string component, byte[] secret, byte[] record)
	{
		if (record == null || record.Length <= 28 || record.Length > 4194332 || (!(component == "announcement") && !Regex.IsMatch(component ?? "", "\\Asetup/[a-f0-9]{64}\\z")))
		{
			throw new InvalidDataException();
		}
		int num = record.Length - 28;
		using BetaPackageStream betaPackageStream = new BetaPackageStream(new MemoryStream(record, writable: false), num, component, secret);
		byte[] array = new byte[num];
		if (betaPackageStream.Read(array, 0, num) != num)
		{
			throw new InvalidDataException();
		}
		return array;
	}

	private BetaPackageStream(Stream file, long size, string component, byte[] secret)
	{
		length = size;
		input = file;
		label = string.Join("|", "LYP1", "2a546be7da15fb752c3193a067572379", component, length.ToString(CultureInfo.InvariantCulture)) + "|";
		try
		{
			if (input.Length != Expected(length) || secret == null || secret.Length != 32)
			{
				throw new InvalidDataException();
			}
			int num = (int)Math.Min(4194304L, length);
			clear = new byte[num];
			cipher = new byte[num];
			Success(BCryptOpenAlgorithmProvider(out algorithm, "AES", null, 0));
			byte[] bytes = Encoding.Unicode.GetBytes("ChainingModeGCM\0");
			Success(BCryptSetProperty(algorithm, "ChainingMode", bytes, bytes.Length, 0));
			Success(BCryptGenerateSymmetricKey(algorithm, out key, IntPtr.Zero, 0, secret, secret.Length, 0));
		}
		catch
		{
			Dispose();
			throw;
		}
	}

	private void All(byte[] dst, int size)
	{
		int num;
		for (int i = 0; i < size; i += num)
		{
			num = input.Read(dst, i, size - i);
			if (num == 0)
			{
				throw new EndOfStreamException();
			}
		}
	}

	private void Load(long index)
	{
		if (current == index)
		{
			return;
		}
		current = -1L;
		input.Position = checked(index * 4194332);
		int num = (int)Math.Min(4194304L, length - index * 4194304);
		All(nonce, 12);
		All(cipher, num);
		All(tag, 16);
		byte[] bytes = Encoding.ASCII.GetBytes(label + index.ToString(CultureInfo.InvariantCulture));
		GCHandle gCHandle = default;
		GCHandle gCHandle2 = default;
		GCHandle gCHandle3 = default;
		try
		{
			gCHandle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
			gCHandle2 = GCHandle.Alloc(nonce, GCHandleType.Pinned);
			gCHandle3 = GCHandle.Alloc(tag, GCHandleType.Pinned);
			AuthInfo auth = new AuthInfo
			{
				Size = Marshal.SizeOf(typeof(AuthInfo)),
				Version = 1,
				Nonce = gCHandle2.AddrOfPinnedObject(),
				NonceLength = nonce.Length,
				AAD = gCHandle.AddrOfPinnedObject(),
				AADLength = bytes.Length,
				Tag = gCHandle3.AddrOfPinnedObject(),
				TagLength = tag.Length
			};
			Success(BCryptDecrypt(key, cipher, num, ref auth, IntPtr.Zero, 0, clear, num, out var written, 0));
			if (written != num)
			{
				throw new InvalidDataException();
			}
			current = index;
		}
		finally
		{
			if (gCHandle2.IsAllocated)
			{
				gCHandle2.Free();
			}
			if (gCHandle3.IsAllocated)
			{
				gCHandle3.Free();
			}
			if (gCHandle.IsAllocated)
			{
				gCHandle.Free();
			}
		}
	}

	public override int Read(byte[] buffer, int offset, int count)
	{
		if (disposed)
		{
			throw new ObjectDisposedException("BetaPackageStream");
		}
		if (buffer == null || offset < 0 || count < 0 || offset > buffer.Length - count)
		{
			throw new ArgumentException();
		}
		int num = 0;
		while (count > 0 && position < length)
		{
			Load(position / 4194304);
			int num2 = (int)(position % 4194304);
			int num3 = Math.Min(count, (int)Math.Min(4194304 - num2, length - position));
			Buffer.BlockCopy(clear, num2, buffer, offset, num3);
			position += num3;
			num += num3;
			count -= num3;
			offset += num3;
		}
		return num;
	}

	protected override void Dispose(bool closing)
	{
		if (!disposed)
		{
			disposed = true;
			if (key != IntPtr.Zero)
			{
				BCryptDestroyKey(key);
			}
			if (algorithm != IntPtr.Zero)
			{
				BCryptCloseAlgorithmProvider(algorithm, 0);
			}
			if (clear != null)
			{
				Array.Clear(clear, 0, clear.Length);
			}
			if (closing)
			{
				input.Dispose();
			}
		}
		base.Dispose(closing);
	}

	public override void Flush()
	{
	}

	public override void SetLength(long value)
	{
		throw new NotSupportedException();
	}

	public override void Write(byte[] buffer, int offset, int count)
	{
		throw new NotSupportedException();
	}

	public override long Seek(long value, SeekOrigin origin)
	{
		long num = checked(origin switch
		{
			SeekOrigin.Begin => value, 
			SeekOrigin.Current => position + value, 
			SeekOrigin.End => length + value, 
			_ => throw new ArgumentException(), 
		});
		if (num < 0)
		{
			throw new IOException();
		}
		return position = num;
	}
}
