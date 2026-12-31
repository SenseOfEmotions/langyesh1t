using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class BetaDevice
{
	private const string Name = "Langye.Public.Windows.Device.v1";

	private static readonly CngProvider Store = CngProvider.MicrosoftSoftwareKeyStorageProvider;

	private static CngKey Device(bool create)
	{
		if (create && !CngKey.Exists("Langye.Public.Windows.Device.v1", Store))
		{
			CngKeyCreationParameters cngKeyCreationParameters = new CngKeyCreationParameters();
			cngKeyCreationParameters.ExportPolicy = CngExportPolicies.None;
			cngKeyCreationParameters.KeyUsage = CngKeyUsages.Signing;
			cngKeyCreationParameters.Provider = Store;
			CngKeyCreationParameters creationParameters = cngKeyCreationParameters;
			try
			{
				return CngKey.Create(CngAlgorithm.ECDsaP256, "Langye.Public.Windows.Device.v1", creationParameters);
			}
			catch (CryptographicException)
			{
				if (!CngKey.Exists("Langye.Public.Windows.Device.v1", Store))
				{
					throw;
				}
			}
		}
		return CngKey.Open("Langye.Public.Windows.Device.v1", Store);
	}

	public static bool Exists()
	{
		return CngKey.Exists("Langye.Public.Windows.Device.v1", Store);
	}

	public static string Sign(string action, string nonce, string code)
	{
		return SignForRelease(action, nonce, code, "2a546be7da15fb752c3193a067572379");
	}

	internal static void CheckSourceRelease(string release)
	{
		if (release == null || release.Length != 32 || release == "2a546be7da15fb752c3193a067572379" || !Regex.IsMatch(release, "\\A[0-9a-f]{32}\\z"))
		{
			throw new FormatException();
		}
	}

	internal static string SignSourceOpen(string release, string nonce)
	{
		CheckSourceRelease(release);
		return SignForRelease("open", nonce, "", release);
	}

	private static string SignForRelease(string action, string nonce, string code, string release)
	{
		if (release != "2a546be7da15fb752c3193a067572379" && action != "open")
		{
			throw new FormatException();
		}
		if (!Regex.IsMatch(nonce, "\\A[0-9a-f]{64}\\z"))
		{
			throw new FormatException();
		}
		bool flag = action == "enroll";
		if (!flag && action != "open" && action != "session")
		{
			throw new FormatException();
		}
		bool num;
		if (!flag)
		{
			num = code.Length != 0;
		}
		else
		{
			if (code.Length == 0)
			{
				goto IL_008d;
			}
			num = code.Length > 800;
		}
		if (!num)
		{
			using CngKey cngKey = Device(flag);
			using ECDsaCng eCDsaCng = new ECDsaCng(cngKey);
			using SHA256 sHA = SHA256.Create();
			if (cngKey.ExportPolicy != CngExportPolicies.None || eCDsaCng.KeySize != 256)
			{
				throw new CryptographicException();
			}
			byte[] array = cngKey.Export(CngKeyBlobFormat.EccPublicBlob);
			if (array.Length != 72 || BitConverter.ToInt32(array, 4) != 32)
			{
				throw new CryptographicException();
			}
			string text = BitConverter.ToString(sHA.ComputeHash(Encoding.UTF8.GetBytes(code))).Replace("-", "").ToLowerInvariant();
			string s = string.Join("\n", "LANGYE-PUBLIC/1", action, release, nonce, text);
			eCDsaCng.HashAlgorithm = CngAlgorithm.Sha256;
			byte[] array2 = eCDsaCng.SignData(Encoding.UTF8.GetBytes(s));
			if (array2.Length != 64)
			{
				throw new CryptographicException();
			}
			return new JavaScriptSerializer().Serialize(new
			{
				pub = Convert.ToBase64String(array, 8, 64),
				proof = Convert.ToBase64String(array2),
				release = release,
				nonce = nonce,
				code = code
			});
		}
		goto IL_008d;
		IL_008d:
		throw new FormatException();
	}
}
