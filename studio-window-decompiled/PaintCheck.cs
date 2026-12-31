using System;
using System.Threading.Tasks;

internal sealed class PaintCheck
{
	public enum Result
	{
		Wait,
		Repaint,
		Stop
	}

	private int failures;

	private bool redrawn;

	internal void Reset()
	{
		failures = 0;
		redrawn = false;
	}

	internal static Task<bool?> ConfirmAsync(bool? windowBlank, Func<Task<bool?>> frame)
	{
		if (windowBlank != false)
		{
			return frame();
		}
		return Task.FromResult((bool?)false);
	}

	internal Result Observe(bool? blank)
	{
		if (blank != true)
		{
			failures = 0;
			if (blank == false)
			{
				redrawn = false;
			}
			return Result.Wait;
		}
		if (++failures < 3)
		{
			return Result.Wait;
		}
		failures = 0;
		if (redrawn)
		{
			return Result.Stop;
		}
		redrawn = true;
		return Result.Repaint;
	}

	internal static bool IsBackground(uint pixel, uint background)
	{
		if (pixel != background)
		{
			return pixel == 0;
		}
		return true;
	}
}
