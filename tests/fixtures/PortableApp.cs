using System;
using System.IO;
using System.Threading;

internal static class PortableApp
{
	private static void Main(string[] args)
	{
		if (args.Length != 0)
		{
			Console.ReadLine();
			return;
		}

		File.WriteAllText("started", Environment.CurrentDirectory);
		Thread.Sleep(3000);
	}
}
