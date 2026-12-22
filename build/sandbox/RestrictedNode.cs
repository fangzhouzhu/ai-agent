using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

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
        var args = new StringBuilder("node --permission --no-addons " + (syntaxOnly ? "--check " : "") + "-");
        Info info;
        Check(CreateProcess(exe, args, IntPtr.Zero, IntPtr.Zero, true,
            0x00080000, IntPtr.Zero, Environment.SystemDirectory, ref si, out info));
        Check(WaitForSingleObject(info.process, -1) == 0);
        int code;
        Check(GetExitCodeProcess(info.process, out code));
        return code;
    }
}
