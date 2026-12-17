using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

internal static class PortableUpdater
{
	private static int Main(string[] args)
	{
		if (args.Length != 3) return 1;
		string executable = Path.GetFullPath(args[1]);
		string download = Path.GetFullPath(args[2]);
		if (!executable.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
			!download.EndsWith(".exe.download", StringComparison.OrdinalIgnoreCase) ||
			!String.Equals(Path.GetDirectoryName(executable), Path.GetDirectoryName(download), StringComparison.OrdinalIgnoreCase) ||
			!File.Exists(executable) || !File.Exists(download)) return 1;

		string backup = executable + "." + Guid.NewGuid().ToString("N") + ".bak";
		try
		{
			using (Process launcher = Process.GetProcessById(Int32.Parse(args[0])))
			{
				if (launcher.HasExited || (File.GetAttributes(executable) & FileAttributes.ReadOnly) != 0) return 1;
				Console.WriteLine("READY");
				Console.Out.Flush();
				if (!launcher.WaitForExit(120000))
					throw new TimeoutException("Launcher did not exit");
			}
		}
		catch (Exception error)
		{
			Log(executable, error);
			return 1;
		}

		try
		{
			ReplaceWhenUnlocked(download, executable, backup);
			StartLauncher(executable);
		}
		catch (Exception error)
		{
			Log(executable, error);
			try
			{
				if (File.Exists(backup))
				{
					if (File.Exists(executable)) File.Replace(backup, executable, download, true);
					else File.Move(backup, executable);
				}
				DeleteTemporaryFile(download, executable);
				StartLauncher(executable);
			}
			catch (Exception rollbackError)
			{
				Log(executable, rollbackError);
			}
			return 1;
		}

		DeleteTemporaryFile(backup, executable);
		return 0;
	}

	private static void DeleteTemporaryFile(string path, string executable)
	{
		try { File.Delete(path); }
		catch (Exception error) { Log(executable, error); }
	}

	private static void ReplaceWhenUnlocked(string download, string executable, string backup)
	{
		Stopwatch timer = Stopwatch.StartNew();
		while (true)
		{
			try
			{
				using (File.Open(executable, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) {}
				File.Replace(download, executable, backup, true);
				return;
			}
			catch (Exception error)
			{
				if (!(error is IOException || error is UnauthorizedAccessException) ||
					timer.Elapsed.TotalMinutes >= 2 || File.Exists(backup) ||
					!File.Exists(download) || !File.Exists(executable)) throw;
				Thread.Sleep(500);
			}
		}
	}

	private static void StartLauncher(string executable)
	{
		var info = new ProcessStartInfo(executable) {
			WorkingDirectory = Path.GetDirectoryName(executable),
			UseShellExecute = false
		};
		using (Process child = Process.Start(info))
		{
			if (child == null || child.WaitForExit(2500))
				throw new InvalidOperationException("Launcher exited immediately after startup");
		}
	}

	private static void Log(string executable, Exception error)
	{
		try
		{
			File.AppendAllText(executable + ".update.log", DateTime.Now.ToString("s") + " " + error + Environment.NewLine);
		}
		catch (IOException) {}
		catch (UnauthorizedAccessException) {}
	}
}
