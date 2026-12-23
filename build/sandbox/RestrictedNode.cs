using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;

// Loaded in a short-lived Windows PowerShell process. Never run guest code here.
public static class RestrictedNode {
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int size;
        public IntPtr reserved, desktop, title;
        public int x, y, width, height, cols, rows, fill, flags;
        public short show, reservedSize;
        public IntPtr reserved2, input, output, error, attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Info { public IntPtr process, thread; public int pid, tid; }
    [StructLayout(LayoutKind.Sequential)]
    struct Capabilities { public IntPtr sid, capabilities; public int count, reserved; }
    [StructLayout(LayoutKind.Sequential)]
    struct JobLimits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minSet, maxSet;
        public uint processes;
        public UIntPtr affinity;
        public uint priority, scheduling;
        public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes;
        public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
    }

    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, ref JobLimits limits, int size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);

    [DllImport("userenv.dll", CharSet=CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name, string display, string desc, IntPtr caps, int n, out IntPtr sid);
    [DllImport("userenv.dll", CharSet=CharSet.Unicode)]
    static extern int DeleteAppContainerProfile(string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr key, IntPtr value, IntPtr size, IntPtr old, IntPtr length);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool CreateProcess(string file, StringBuilder args, IntPtr pa, IntPtr ta, bool inherit,
        int flags, IntPtr env, string cwd, ref Startup startup, out Info info);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr h, int mask, int flags);
    [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr h, int ms);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr h, out int code);

    static void Check(bool ok) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    // Attribute storage must remain live until CreateProcess returns. The launcher
    // exits after this single invocation and Windows releases its allocations.
    static void Set(IntPtr list, int key, object value) {
        int bytes = Marshal.SizeOf(value);
        IntPtr p = Marshal.AllocHGlobal(bytes);
        Marshal.StructureToPtr(value, p, false);
        Check(UpdateProcThreadAttribute(list, 0, (IntPtr)key, p, (IntPtr)bytes, IntPtr.Zero, IntPtr.Zero));
    }
    public static int Run(string exe, bool syntaxOnly) {
        IntPtr sid;
        var name = "Sage." + Guid.NewGuid().ToString("N");
        Marshal.ThrowExceptionForHR(CreateAppContainerProfile(name, name, name, IntPtr.Zero, 0, out sid));
        try { return Launch(exe, syntaxOnly, sid); }
        finally { Marshal.ThrowExceptionForHR(DeleteAppContainerProfile(name)); }
    }
    static int Launch(string exe, bool syntaxOnly, IntPtr sid) {
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
        var list = Marshal.AllocHGlobal(size);
        Check(InitializeProcThreadAttributeList(list, 2, 0, ref size));
        Set(list, 0x20009, new Capabilities { sid = sid }); // SECURITY_CAPABILITIES, no network

        Set(list, 0x2000e, 1); // CHILD_PROCESS_POLICY: restricted
        var si = new Startup { size = Marshal.SizeOf(typeof(Startup)), attributes = list,
            desktop = Marshal.StringToHGlobalUni(@"winsta0\default"), flags = 0x101, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
        foreach (var h in new [] { si.input, si.output, si.error }) Check(SetHandleInformation(h, 1, 1));
        var cwd = Environment.SystemDirectory;
        var args = new StringBuilder("node --permission --no-addons --max-old-space-size=256 ");
        var snapshot = Environment.GetEnvironmentVariable("SAGE_SNAPSHOT");
        if (String.IsNullOrEmpty(snapshot)) {
            args.Append(syntaxOnly ? "--check -" : "-");
        } else {
            // Only the disposable copy receives a grant. Never modify project ACLs.
            cwd = Path.GetFullPath(snapshot);
            var entry = Environment.GetEnvironmentVariable("SAGE_ENTRY") ?? "";
            if (!Path.GetFileName(cwd).StartsWith("sage-check-") ||
                !System.Text.RegularExpressions.Regex.IsMatch(entry, @"\A[\w./-]*\z") ||
                (entry != "-" && entry.StartsWith("-")) || entry.StartsWith("/") || entry.Contains(".."))
                throw new InvalidOperationException("Invalid sandbox entry");
            var acl = Directory.GetAccessControl(cwd);
            acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
            Directory.SetAccessControl(cwd, acl);
            // The copy contains no links. Avoid Node probing ancestors outside its ACL.
            args.Append("--preserve-symlinks --preserve-symlinks-main ");
            args.Append("\"--allow-fs-read=").Append(cwd).Append("\" ");
            if (Environment.GetEnvironmentVariable("SAGE_WORKSPACE") == "1") {
                var dist = Path.Combine(cwd, "dist");
                if ((File.GetAttributes(dist) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("Invalid output directory");
                var writable = Directory.GetAccessControl(dist);
                writable.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), FileSystemRights.Write,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
                Directory.SetAccessControl(dist, writable);
                args.Append("\"--allow-fs-write=").Append(dist).Append("\" ");
            }
            if (Environment.GetEnvironmentVariable("SAGE_TEST") == "1") args.Append("--test --test-isolation=none ");
            else if (String.IsNullOrEmpty(entry)) throw new InvalidOperationException("Missing entry");
            args.Append(entry);
        }
        Info info;
        // Bound total committed memory, including external buffers. Kill the
        // guest if cancellation or a crash closes the launcher's job handle.
        var job = CreateJobObject(IntPtr.Zero, null);
        Check(job != IntPtr.Zero);
        var limits = new JobLimits { flags = 0x2100, processMemory = (UIntPtr)(512 * 1024 * 1024) };
        Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)));
        Check(CreateProcess(exe, args, IntPtr.Zero, IntPtr.Zero, true,
            0x00080004, IntPtr.Zero, cwd, ref si, out info)); // suspended
        try {
            Check(AssignProcessToJobObject(job, info.process));
            Check(ResumeThread(info.thread) != UInt32.MaxValue);
        } catch {
            TerminateProcess(info.process, 1);
            throw;
        }
        Check(WaitForSingleObject(info.process, -1) == 0);
        int code;
        Check(GetExitCodeProcess(info.process, out code));
        return code;
    }
}
