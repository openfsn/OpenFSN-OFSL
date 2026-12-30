$ErrorActionPreference = 'Stop'
$reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.UTF8Encoding]::new($false), $false)
$request = $reader.ReadToEnd() | ConvertFrom-Json
$reader.Dispose()

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class OfslWindowsCommandJob
{
    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes
    {
        public int Length;
        public IntPtr SecurityDescriptor;
        public int InheritHandle;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public int Size;
        public IntPtr Reserved;
        public IntPtr Desktop;
        public IntPtr Title;
        public int X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags;
        public short ShowWindow, Reserved2Size;
        public IntPtr Reserved2, StdInput, StdOutput, StdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo Startup;
        public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimitInformation
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimitInformation
    {
        public BasicLimitInformation Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicAccountingInformation
    {
        public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimitInformation info, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(IntPtr job, int kind, out BasicAccountingInformation info, uint size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CreatePipe(out IntPtr read, out IntPtr write, ref SecurityAttributes attributes, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value,
        IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupInfoEx startup, out ProcessInformation information);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool NeedCurrentDirectoryForExePath(string name);

    private sealed class Failure : Exception
    {
        public readonly string Kind;
        public readonly string Phase;
        public readonly int NativeCode;
        public Failure(string kind, string phase, int nativeCode) { Kind = kind; Phase = phase; NativeCode = nativeCode; }
    }

    private sealed class OutputState
    {
        public long Total;
        public int Exceeded;
        public int Failed;
    }

    private static void Check(bool ok, string kind, string phase)
    {
        if (!ok) throw new Failure(kind, phase, Marshal.GetLastWin32Error());
    }

    private static uint Active(IntPtr job)
    {
        BasicAccountingInformation info;
        Check(QueryInformationJobObject(job, 1, out info, (uint)Marshal.SizeOf(typeof(BasicAccountingInformation)), IntPtr.Zero),
            "CLEANUP", "query");
        return info.ActiveProcesses;
    }

    private static void Close(ref IntPtr handle)
    {
        if (handle == IntPtr.Zero) return;
        CloseHandle(handle);
        handle = IntPtr.Zero;
    }

    private static string Quote(string value)
    {
        if (value.Length == 0) return "\"\"";
        if (value.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return value;
        StringBuilder text = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value)
        {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') text.Append('\\', slashes * 2 + 1);
            else text.Append('\\', slashes);
            slashes = 0;
            text.Append(c);
        }
        text.Append('\\', slashes * 2);
        text.Append('"');
        return text.ToString();
    }

    private static string FindExecutable(string executable, string cwd, string[] environment)
    {
        if (String.IsNullOrEmpty(executable) || executable == ".") return null;
        bool hasDirectory = executable.IndexOfAny(new char[] { '\\', '/', ':' }) >= 0;
        List<string> directories = new List<string>();
        if (hasDirectory || NeedCurrentDirectoryForExePath("")) directories.Add("");
        if (!hasDirectory)
        {
            string path = "";
            foreach (string entry in environment)
                if (entry.StartsWith("PATH=", StringComparison.OrdinalIgnoreCase)) { path = entry.Substring(5); break; }
            StringBuilder part = new StringBuilder();
            char quote = '\0';
            foreach (char c in path + ";")
            {
                if ((c == '"' || c == '\'') && (quote == '\0' || quote == c)) quote = quote == '\0' ? c : '\0';
                else if (c == ';' && quote == '\0')
                {
                    if (part.Length != 0) directories.Add(part.ToString());
                    part.Length = 0;
                }
                else part.Append(c);
            }
        }
        string file = Path.GetFileName(executable);
        int dot = file.IndexOf('.');
        bool hasExtension = dot >= 0 && dot < file.Length - 1;
        string separator = executable.EndsWith(".", StringComparison.Ordinal) ? "" : ".";
        List<string> names = new List<string>();
        if (hasExtension) names.Add(executable);
        names.Add(executable + separator + "com");
        names.Add(executable + separator + "exe");
        foreach (string directory in directories)
            foreach (string name in names)
                try
                {
                    string candidate = Path.GetFullPath(Path.Combine(cwd, directory, name));
                    if (File.Exists(candidate)) return candidate;
                }
                catch (ArgumentException) { }
                catch (NotSupportedException) { }
                catch (PathTooLongException) { }
        return null;
    }

    private static Thread Pump(IntPtr handle, Stream destination, long limit, OutputState state)
    {
        Thread thread = new Thread(delegate()
        {
            try
            {
                using (FileStream input = new FileStream(new SafeFileHandle(handle, true), FileAccess.Read, 4096, false))
                {
                    byte[] buffer = new byte[4096];
                    int count;
                    while ((count = input.Read(buffer, 0, buffer.Length)) != 0)
                    {
                        destination.Write(buffer, 0, count);
                        destination.Flush();
                        if (Interlocked.Add(ref state.Total, count) > limit) { Interlocked.Exchange(ref state.Exceeded, 1); break; }
                    }
                }
            }
            catch (IOException error)
            {
                int code = error.HResult & 0xffff;
                if (code != 109 && code != 232) Interlocked.Exchange(ref state.Failed, 1);
            }
            catch { Interlocked.Exchange(ref state.Failed, 1); }
        });
        thread.IsBackground = true;
        thread.Start();
        return thread;
    }

    private static void Footer(Stream output, byte[] marker, uint pid, long status, string failure, string phase, int nativeCode)
    {
        string meta = pid.ToString() + "|" + status.ToString() + "|" + failure + "|" + phase + "|" + nativeCode.ToString();
        byte[] bytes = Encoding.UTF8.GetBytes(meta);
        output.Write(bytes, 0, bytes.Length);
        byte[] length = BitConverter.GetBytes(bytes.Length);
        output.Write(length, 0, length.Length);
        output.Write(marker, 0, marker.Length);
        output.Flush();
    }

    public static void Run(string executable, string[] args, string cwd, string[] environment,
        long timeout, long maxBuffer, bool windowsHide, long initializationDeadline, int cleanupMs, string markerText)
    {
        Stream stdout = Console.OpenStandardOutput();
        Stream stderr = Console.OpenStandardError();
        byte[] marker = Convert.FromBase64String(markerText);
        IntPtr job = IntPtr.Zero, attributes = IntPtr.Zero, handles = IntPtr.Zero, jobs = IntPtr.Zero, env = IntPtr.Zero;
        IntPtr inputRead = IntPtr.Zero, inputWrite = IntPtr.Zero, outputRead = IntPtr.Zero, outputWrite = IntPtr.Zero;
        IntPtr errorRead = IntPtr.Zero, errorWrite = IntPtr.Zero;
        ProcessInformation process = new ProcessInformation();
        Thread outputPump = null, errorPump = null;
        OutputState outputState = new OutputState();
        bool listInitialized = false, launched = false;
        string failure = "", phase = "";
        int nativeCode = 0;
        long status = 0;
        try
        {
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Failure("SETUP", "job", Marshal.GetLastWin32Error());
            ExtendedLimitInformation limits = new ExtendedLimitInformation();
            limits.Basic.LimitFlags = 0x00002000;
            Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimitInformation))), "SETUP", "limits");

            SecurityAttributes security = new SecurityAttributes();
            security.Length = Marshal.SizeOf(typeof(SecurityAttributes));
            security.InheritHandle = 1;
            Check(CreatePipe(out inputRead, out inputWrite, ref security, 0), "SETUP", "stdin");
            Check(CreatePipe(out outputRead, out outputWrite, ref security, 0), "SETUP", "stdout");
            Check(CreatePipe(out errorRead, out errorWrite, ref security, 0), "SETUP", "stderr");
            Check(SetHandleInformation(outputRead, 1, 0), "SETUP", "stdout-handle");
            Check(SetHandleInformation(errorRead, 1, 0), "SETUP", "stderr-handle");
            Close(ref inputWrite);

            IntPtr attributeSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref attributeSize);
            if (attributeSize == IntPtr.Zero) throw new Failure("SETUP", "attributes-size", Marshal.GetLastWin32Error());
            attributes = Marshal.AllocHGlobal(attributeSize);
            Check(InitializeProcThreadAttributeList(attributes, 2, 0, ref attributeSize), "SETUP", "attributes");
            listInitialized = true;
            handles = Marshal.AllocHGlobal(IntPtr.Size * 3);
            Marshal.WriteIntPtr(handles, 0, inputRead);
            Marshal.WriteIntPtr(handles, IntPtr.Size, outputWrite);
            Marshal.WriteIntPtr(handles, IntPtr.Size * 2, errorWrite);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x00020002), handles,
                new IntPtr(IntPtr.Size * 3), IntPtr.Zero, IntPtr.Zero), "SETUP", "handle-list");
            jobs = Marshal.AllocHGlobal(IntPtr.Size);
            Marshal.WriteIntPtr(jobs, job);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x0002000d), jobs,
                new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero), "SETUP", "job-list");

            Array.Sort(environment, StringComparer.OrdinalIgnoreCase);
            byte[] block = Encoding.Unicode.GetBytes(String.Join("\0", environment) + "\0\0");
            env = Marshal.AllocHGlobal(block.Length);
            Marshal.Copy(block, 0, env, block.Length);
            StringBuilder command = new StringBuilder(Quote(executable));
            foreach (string arg in args) command.Append(' ').Append(Quote(arg));
            StartupInfoEx startup = new StartupInfoEx();
            startup.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx));
            startup.Startup.Flags = 0x00000100 | (windowsHide ? 0x00000001 : 0);
            startup.Startup.ShowWindow = 0;
            startup.Startup.StdInput = inputRead;
            startup.Startup.StdOutput = outputWrite;
            startup.Startup.StdError = errorWrite;
            startup.Attributes = attributes;
            if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= initializationDeadline)
                throw new Failure("INITIALIZATION", "deadline", 0);
            string application = FindExecutable(executable, cwd, environment);
            if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= initializationDeadline)
                throw new Failure("INITIALIZATION", "deadline", 0);
            if (application == null) throw new Failure("SPAWN", "resolve", 2);
            Check(CreateProcess(application, command, IntPtr.Zero, IntPtr.Zero, true,
                0x00080000 | 0x00000400 | 0x00000004, env, cwd, ref startup, out process), "SPAWN", "create");
            launched = true;
            Close(ref inputRead);
            Close(ref outputWrite);
            Close(ref errorWrite);
            outputPump = Pump(outputRead, stdout, maxBuffer, outputState); outputRead = IntPtr.Zero;
            errorPump = Pump(errorRead, stderr, maxBuffer, outputState); errorRead = IntPtr.Zero;
            if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= initializationDeadline)
                throw new Failure("INITIALIZATION", "deadline", 0);
            Stopwatch execution = Stopwatch.StartNew();
            if (ResumeThread(process.Thread) == UInt32.MaxValue)
                throw new Failure("SETUP", "resume", Marshal.GetLastWin32Error());
            while (true)
            {
                if (Volatile.Read(ref outputState.Failed) != 0) throw new Failure("SUPERVISOR", "output", 0);
                if (Volatile.Read(ref outputState.Exceeded) != 0) throw new Failure("BUFFER", "output", 0);
                if (Active(job) == 0) break;
                if (timeout > 0 && execution.ElapsedMilliseconds >= timeout) throw new Failure("TIMEOUT", "execution", 0);
                int wait = timeout > 0 ? (int)Math.Min(20L, Math.Max(1L, timeout - execution.ElapsedMilliseconds)) : 20;
                Thread.Sleep(wait);
            }
        }
        catch (Failure error) { failure = error.Kind; phase = error.Phase; nativeCode = error.NativeCode; }
        catch { failure = "SUPERVISOR"; phase = "exception"; }
        finally
        {
            Close(ref inputRead); Close(ref inputWrite); Close(ref outputWrite); Close(ref errorWrite);
            if (launched)
            {
                try
                {
                    if (failure.Length != 0) Check(TerminateJobObject(job, 1), "CLEANUP", "terminate");
                    Stopwatch cleanup = Stopwatch.StartNew();
                    while (Active(job) != 0)
                    {
                        if (cleanup.ElapsedMilliseconds >= cleanupMs) throw new Failure("CLEANUP", "deadline", 0);
                        Thread.Sleep(20);
                    }
                    int remaining = (int)Math.Max(0, cleanupMs - cleanup.ElapsedMilliseconds);
                    if (outputPump != null && !outputPump.Join(remaining)) throw new Failure("CLEANUP", "stdout", 0);
                    remaining = (int)Math.Max(0, cleanupMs - cleanup.ElapsedMilliseconds);
                    if (errorPump != null && !errorPump.Join(remaining)) throw new Failure("CLEANUP", "stderr", 0);
                    if (Volatile.Read(ref outputState.Failed) != 0 && failure.Length == 0) { failure = "SUPERVISOR"; phase = "output"; }
                    if (Volatile.Read(ref outputState.Exceeded) != 0 && failure.Length == 0) { failure = "BUFFER"; phase = "output"; }
                    if (failure.Length == 0)
                    {
                        uint exitCode;
                        Check(GetExitCodeProcess(process.Process, out exitCode), "SUPERVISOR", "exit-code");
                        status = exitCode;
                    }
                }
                catch (Failure error) { failure = error.Kind == "SUPERVISOR" ? error.Kind : "CLEANUP"; phase = error.Phase; nativeCode = error.NativeCode; }
                catch { failure = "CLEANUP"; phase = "exception"; }
            }
            Close(ref outputRead); Close(ref errorRead); Close(ref process.Thread); Close(ref process.Process);
            if (listInitialized) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
            if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
            if (env != IntPtr.Zero) Marshal.FreeHGlobal(env);
            if (job != IntPtr.Zero && !CloseHandle(job)) { failure = "CLEANUP"; phase = "close-job"; nativeCode = Marshal.GetLastWin32Error(); }
            Footer(stdout, marker, process.ProcessId, status, failure, phase, nativeCode);
        }
    }
}
'@

$null = Add-Type -TypeDefinition $source -Language CSharp
[OfslWindowsCommandJob]::Run([string]$request.executable, [string[]]@($request.args),
    [string]$request.cwd, [string[]]@($request.environment),
    [long]$request.timeout, [long]$request.maxBuffer, [bool]$request.windowsHide,
    [long]$request.initializationDeadline, [int]$request.cleanupMs, [string]$request.marker)
