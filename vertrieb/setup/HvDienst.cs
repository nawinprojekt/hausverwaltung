// Hausverwaltung mit Wissen – Dienst-Wächter
// Läuft als Windows-Dienst, startet den Server (runtime\node.exe app\server\server.js), schreibt dessen Ausgabe
// nach protokoll\dienst.log und startet ihn neu, wenn er endet. Das Setup übersetzt diese Datei vor Ort.
// Aufruf:  HvDienst.exe <Ordner>            als Dienst (durch Windows)
//          HvDienst.exe <Ordner> --konsole  zum Ausprobieren im Fenster
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace HvDienst
{
    // Job-Objekt: endet der Wächter (auch durch Abschuss), nimmt Windows den Server mit.
    static class Job
    {
        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string name);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint len);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        struct JOBOBJECT_BASIC_LIMIT_INFORMATION { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        struct IO_COUNTERS { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION { public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
        static IntPtr handle = IntPtr.Zero;
        public static void Anhaengen(Process p)
        {
            try
            {
                if (handle == IntPtr.Zero)
                {
                    handle = CreateJobObject(IntPtr.Zero, null);
                    var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                    info.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                    int len = System.Runtime.InteropServices.Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                    IntPtr mem = System.Runtime.InteropServices.Marshal.AllocHGlobal(len);
                    System.Runtime.InteropServices.Marshal.StructureToPtr(info, mem, false);
                    SetInformationJobObject(handle, 9, mem, (uint)len); // JobObjectExtendedLimitInformation
                    System.Runtime.InteropServices.Marshal.FreeHGlobal(mem);
                }
                AssignProcessToJobObject(handle, p.Handle);
            }
            catch { }
        }
    }

    public class Waechter
    {
        readonly string root, logDatei, pidDatei, pauseDatei;
        Process p;
        Thread t;
        volatile bool halt;
        int pause = 5000;
        readonly object schloss = new object();

        public Waechter(string root)
        {
            this.root = root;
            Directory.CreateDirectory(Path.Combine(root, "protokoll"));
            logDatei = Path.Combine(root, "protokoll", "dienst.log");
            pidDatei = Path.Combine(root, "protokoll", "dienst.pid");
            pauseDatei = Path.Combine(root, "protokoll", "pause");
        }

        public void Log(string s)
        {
            lock (schloss)
            {
                try
                {
                    var fi = new FileInfo(logDatei);
                    if (fi.Exists && fi.Length > 5 * 1024 * 1024) { File.Copy(logDatei, logDatei + ".alt", true); File.Delete(logDatei); }
                    File.AppendAllText(logDatei, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + s + "\r\n", Encoding.UTF8);
                }
                catch { }
            }
        }

        // dienst.env im Ordner: Zeilen NAME=WERT. NODE=<Pfad> ersetzt runtime\node.exe (zum Testen);
        // alles andere bekommt der Server als Umgebungsvariable.
        Dictionary<string, string> Umgebung()
        {
            var d = new Dictionary<string, string>();
            var f = Path.Combine(root, "dienst.env");
            if (!File.Exists(f)) return d;
            foreach (var z in File.ReadAllLines(f))
            {
                var i = z.IndexOf('=');
                if (i <= 0 || z.TrimStart().StartsWith("#")) continue;
                d[z.Substring(0, i).Trim()] = z.Substring(i + 1).Trim();
            }
            return d;
        }

        public void Start()
        {
            halt = false;
            t = new Thread(Lauf) { IsBackground = true };
            t.Start();
        }

        void Lauf()
        {
            while (!halt)
            {
                var seit = DateTime.Now;
                try
                {
                    Starten();
                    p.WaitForExit();
                    Log("Server beendet (Code " + p.ExitCode + ")");
                }
                catch (Exception e) { Log("Start fehlgeschlagen: " + e.Message); }
                if (halt) break;
                if (File.Exists(pauseDatei)) { Log("Pause (Update läuft)"); while (!halt && File.Exists(pauseDatei)) Thread.Sleep(1000); if (halt) break; pause = 5000; Log("Pause beendet"); continue; }
                if ((DateTime.Now - seit).TotalSeconds > 120) pause = 5000;
                Log("Neustart in " + (pause / 1000) + " s");
                Thread.Sleep(pause);
                pause = Math.Min(pause * 2, 60000);
            }
        }

        void Starten()
        {
            var env = Umgebung();
            var node = env.ContainsKey("NODE") ? env["NODE"] : Path.Combine(root, "runtime", "node.exe");
            var skript = Path.Combine(root, "app", "server", "server.js");
            if (!File.Exists(node)) throw new Exception("node.exe fehlt: " + node);
            if (!File.Exists(skript)) throw new Exception("server.js fehlt: " + skript);
            var psi = new ProcessStartInfo(node, "\"" + skript + "\"")
            {
                WorkingDirectory = Path.Combine(root, "app", "server"),
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.EnvironmentVariables["HV_CONFIG"] = Path.Combine(root, "daten", "config.json");
            foreach (var kv in env) if (kv.Key != "NODE") psi.EnvironmentVariables[kv.Key] = kv.Value;
            p = Process.Start(psi);
            Job.Anhaengen(p);
            p.OutputDataReceived += (s, e) => { if (e.Data != null) Log(e.Data); };
            p.ErrorDataReceived += (s, e) => { if (e.Data != null) Log("FEHLER " + e.Data); };
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            try { File.WriteAllText(pidDatei, p.Id.ToString()); } catch { }
            Log("Server gestartet (PID " + p.Id + ")");
        }

        public void Stop()
        {
            halt = true;
            try { if (p != null && !p.HasExited) { p.Kill(); p.WaitForExit(10000); } } catch { }
            try { if (File.Exists(pidDatei)) File.Delete(pidDatei); } catch { }
            Log("Dienst gestoppt");
        }
    }

    public class Dienst : ServiceBase
    {
        readonly string root;
        Waechter w;
        public Dienst(string root) { this.root = root; ServiceName = "HausverwaltungMitWissen"; CanStop = true; CanShutdown = true; }
        protected override void OnStart(string[] args) { w = new Waechter(root); w.Log("Dienst startet"); w.Start(); }
        protected override void OnStop() { if (w != null) w.Stop(); }
        protected override void OnShutdown() { if (w != null) w.Stop(); }
    }

    static class Programm
    {
        static int Main(string[] a)
        {
            if (a.Length < 1) { Console.WriteLine("Aufruf: HvDienst.exe <Ordner> [--konsole]"); return 2; }
            var root = Path.GetFullPath(a[0]);
            if (a.Length > 1 && a[1] == "--konsole")
            {
                var w = new Waechter(root);
                w.Log("Konsolenmodus");
                w.Start();
                Console.WriteLine("Server laeuft unter Aufsicht. Eingabetaste beendet.");
                if (Console.ReadLine() == null) Thread.Sleep(Timeout.Infinite);
                w.Stop();
                return 0;
            }
            ServiceBase.Run(new Dienst(root));
            return 0;
        }
    }
}
