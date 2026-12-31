using System;

internal sealed class BetaFailure : Exception
{
	internal bool EnterCode;

	internal BetaFailure(string message, bool enter = false)
		: base(message)
	{
		EnterCode = enter;
	}
}
