// Statistique Réseaux — Windows tray launcher.
// Starts the local server without a console window, shows an icon next to the clock,
// turns new alerts into Windows notifications, and manages "start with Windows".
// Built with the C# compiler that ships with Windows (.NET Framework 4): npm run build:exe
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Reflection;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StatsPrivees
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            bool silent = Array.IndexOf(args, "--silent") >= 0;
            bool created;
            // One instance per port: a portable copy started with another PORT does not collide.
            using (Mutex mutex = new Mutex(true, "StatsPrivees.Tray.v1." + Tray.Port(), out created))
            {
                if (!created)
                {
                    bool replaced = !silent && Upgrade.OtherVersionRunning()
                        && (Array.IndexOf(args, "--replace") >= 0 || Upgrade.Ask())
                        && Upgrade.Replace(mutex);
                    if (!replaced)
                    {
                        // Already running: bring its window to the front (or open it).
                        if (!silent) AppWindow.Open("/");
                        return;
                    }
                }
                Upgrade.Remember();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new Tray(silent));
                GC.KeepAlive(mutex);
            }
        }
    }

    /// <summary>
    /// Statistique Réseaux in its own window, like an installed app: Microsoft Edge (or Chrome) in
    /// "app" mode, with no tabs and no address bar, and a profile of its own (separate from
    /// the user's browser). One window: if it is open, it is brought to the front.
    /// </summary>
    static class AppWindow
    {
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
        const int SW_RESTORE = 9;

        /// <summary>Profile folder of the window (per port, so a test copy keeps its own window).</summary>
        public static string ProfileDir()
        {
            return Path.Combine(Bundle.Home(), "fenetre-" + Tray.Port());
        }

        public static string FindBrowser()
        {
            string x86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] candidates =
            {
                Path.Combine(x86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(local, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(x86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
            };
            foreach (string c in candidates)
            {
                try { if (File.Exists(c)) return c; } catch { }
            }
            return null;
        }

        /// <summary>Brings the open window to the front. False when it is not open.</summary>
        public static bool Focus()
        {
            string profile = ProfileDir();
            try
            {
                using (ManagementObjectSearcher s = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='msedge.exe' OR Name='chrome.exe'"))
                {
                    foreach (ManagementObject o in s.Get())
                    {
                        string cmd = o["CommandLine"] as string;
                        if (cmd == null || cmd.IndexOf(profile, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        try
                        {
                            Process p = Process.GetProcessById(Convert.ToInt32(o["ProcessId"]));
                            IntPtr h = p.MainWindowHandle;
                            if (h == IntPtr.Zero) continue;
                            if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
                            SetForegroundWindow(h);
                            return true;
                        }
                        catch { }
                    }
                }
            }
            catch { }
            return false;
        }

        public static void Open(string path)
        {
            if (Focus()) return;
            string url = Tray.BaseUrl() + path;
            string browser = FindBrowser();
            if (browser == null)
            {
                Tray.OpenBrowser(url); // no Edge/Chrome: a normal browser tab
                return;
            }
            try
            {
                string profile = ProfileDir();
                Directory.CreateDirectory(profile);
                ProcessStartInfo psi = new ProcessStartInfo(browser,
                    "--app=\"" + url + "\" --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --disable-background-mode --window-size=1280,860");
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            catch
            {
                Tray.OpenBrowser(url);
            }
        }
    }

    /// <summary>
    /// One-file version (npm run build:onefile): the whole app (Node.js included) is a zip inside
    /// this exe. On first launch it is unpacked to %LOCALAPPDATA%\StatsPrivees\app\&lt;id&gt; and the
    /// data lives in %LOCALAPPDATA%\StatsPrivees\data, whatever folder the exe was sent to.
    /// A new exe (new id) unpacks next to the old one, then removes it; the data stays.
    /// </summary>
    static class Bundle
    {
        const string ZipName = "StatsPrivees.app.zip";
        const string IdName = "StatsPrivees.app.id";

        /// <summary>%LOCALAPPDATA%\StatsPrivees, or STATS_HOME (tests).</summary>
        public static string Home()
        {
            string custom = Environment.GetEnvironmentVariable("STATS_HOME");
            if (!string.IsNullOrEmpty(custom)) return custom;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StatsPrivees");
        }

        public static string DataDir()
        {
            return Path.Combine(Home(), "data");
        }

        public static bool Embedded()
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceInfo(ZipName) != null;
        }

        public static string Id()
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(IdName))
            using (StreamReader r = new StreamReader(s)) return r.ReadToEnd().Trim();
        }

        public static string Target()
        {
            return Path.Combine(Home(), "app", Id());
        }

        public static bool Ready()
        {
            return File.Exists(Path.Combine(Target(), ".ok"));
        }

        /// <summary>Unpacks the app (into a temporary folder, then renamed: never half-written).</summary>
        public static string Unpack()
        {
            string dir = Target();
            if (Ready()) return dir;
            string tmp = dir + ".tmp-" + Process.GetCurrentProcess().Id;
            if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
            Directory.CreateDirectory(tmp);
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(ZipName))
            using (ZipArchive zip = new ZipArchive(s, ZipArchiveMode.Read))
            {
                zip.ExtractToDirectory(tmp);
            }
            File.WriteAllText(Path.Combine(tmp, ".ok"), Id());
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
            Directory.Move(tmp, dir);
            // Older versions of the app (the data folder is elsewhere and is kept).
            foreach (string old in Directory.GetDirectories(Path.Combine(Home(), "app")))
            {
                if (string.Equals(old, dir, StringComparison.OrdinalIgnoreCase)) continue;
                try { Directory.Delete(old, true); } catch { }
            }
            return dir;
        }
    }

    /// <summary>
    /// Opening a new one-file exe while an older one still runs: offer to replace it (otherwise
    /// the new version would only show the old window and never be installed). Data is kept.
    /// </summary>
    static class Upgrade
    {
        /// <summary>Which version runs on this port: "version id" and process id.</summary>
        static string Marker()
        {
            return Path.Combine(Bundle.Home(), "running-" + Tray.Port() + ".txt");
        }

        public static void Remember()
        {
            try
            {
                Directory.CreateDirectory(Bundle.Home());
                File.WriteAllLines(Marker(), new[] { Bundle.Embedded() ? Bundle.Id() : "folder", Process.GetCurrentProcess().Id.ToString() });
            }
            catch { }
        }

        /// <summary>Empty = no marker (older version); null = it could not be read (touch nothing).</summary>
        static string[] Running()
        {
            try { return File.Exists(Marker()) ? File.ReadAllLines(Marker()) : new string[0]; } catch { return null; }
        }

        /// <summary>Only for the one-file exe. No marker = a version older than this check.</summary>
        public static bool OtherVersionRunning()
        {
            if (!Bundle.Embedded()) return false;
            string[] r = Running();
            return r != null && (r.Length == 0 || r[0] != Bundle.Id());
        }

        public static bool Ask()
        {
            return MessageBox.Show("Une autre version de Statistique Réseaux est déjà ouverte.\n\nLa fermer et ouvrir celle-ci ? Tes données sont conservées.",
                "Statistique Réseaux", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        }

        static List<Process> OldLaunchers()
        {
            List<Process> list = new List<Process>();
            int self = Process.GetCurrentProcess().Id;
            string[] r = Running();
            int pid;
            if (r.Length > 1 && int.TryParse(r[1], out pid))
            {
                try
                {
                    Process p = Process.GetProcessById(pid);
                    if (pid != self && p.ProcessName.StartsWith("StatsPrivees", StringComparison.OrdinalIgnoreCase)) list.Add(p);
                }
                catch { }
            }
            // Versions from before the marker: only the launcher of a one-file server (node.exe
            // unpacked under Home\app), so portable or project copies are never touched.
            if (r.Length == 0)
            {
                try
                {
                    string unpacked = Path.Combine(Bundle.Home(), "app") + Path.DirectorySeparatorChar;
                    using (ManagementObjectSearcher s = new ManagementObjectSearcher("SELECT ParentProcessId, ExecutablePath FROM Win32_Process WHERE Name='node.exe'"))
                    {
                        foreach (ManagementObject o in s.Get())
                        {
                            string exe = o["ExecutablePath"] as string;
                            if (exe == null || !exe.StartsWith(unpacked, StringComparison.OrdinalIgnoreCase)) continue;
                            try
                            {
                                Process p = Process.GetProcessById(Convert.ToInt32(o["ParentProcessId"]));
                                if (p.Id != self && p.ProcessName.StartsWith("StatsPrivees", StringComparison.OrdinalIgnoreCase)) list.Add(p);
                            }
                            catch { }
                        }
                    }
                }
                catch { }
            }
            return list;
        }

        /// <summary>Stops the old tray, then its server (which saves first). True when we took over.</summary>
        public static bool Replace(Mutex mutex)
        {
            foreach (Process p in OldLaunchers())
            {
                try { p.Kill(); p.WaitForExit(5000); } catch { }
            }
            try
            {
                if (!mutex.WaitOne(8000)) return false;
            }
            catch (AbandonedMutexException) { } // the old owner was stopped: the mutex is ours
            Tray.Post("/api/shutdown");
            for (int i = 0; i < 40 && Tray.Answers(); i++) Thread.Sleep(250);
            if (Tray.Answers())
            {
                MessageBox.Show("L’ancienne version ne s’arrête pas. Redémarre l’ordinateur, puis ouvre de nouveau ce fichier.",
                    "Statistique Réseaux", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            Tray.MoveAutostartHere();
            return true;
        }
    }

    class Tray : ApplicationContext
    {
        /// <summary>After a replacement: "start with Windows" must launch this exe, not the old one.</summary>
        public static void MoveAutostartHere()
        {
            if (!AutostartEnabled()) return;
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, true))
                    k.SetValue(RunName, "\"" + Application.ExecutablePath + "\" --silent");
            }
            catch { }
        }

        public static bool Answers()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(BaseUrl() + "/api/status");
                req.Timeout = 1000;
                using (req.GetResponse()) return true;
            }
            catch { return false; }
        }

        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string RunName = "StatsPrivees";

        readonly NotifyIcon icon;
        readonly ToolStripMenuItem autoItem;
        readonly System.Windows.Forms.Timer pollTimer = new System.Windows.Forms.Timer();
        readonly System.Windows.Forms.Timer readyTimer = new System.Windows.Forms.Timer();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly SynchronizationContext ui;
        string appDir;
        /// <summary>null = the app's own data folder (appDir\data); set in the one-file version.</summary>
        string dataDir;
        readonly bool silent;
        readonly object logLock = new object();

        Process server;
        bool ownServer;
        bool quitting;
        int readyTicks;
        long seenAlert = -1;
        string balloonUrl = "/#/alertes";
        readonly List<DateTime> crashes = new List<DateTime>();

        public static int Port()
        {
            int port;
            if (!int.TryParse(Environment.GetEnvironmentVariable("PORT"), out port) || port < 1 || port > 65535) port = 4321;
            return port;
        }

        public static string BaseUrl()
        {
            return "http://127.0.0.1:" + Port();
        }

        public static void OpenBrowser(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        public Tray(bool silent)
        {
            this.silent = silent;
            appDir = Path.GetDirectoryName(Application.ExecutablePath);

            ContextMenuStrip menu = new ContextMenuStrip();
            ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            ToolStripMenuItem open = new ToolStripMenuItem("Ouvrir Statistique Réseaux", null, delegate { AppWindow.Open("/"); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            menu.Items.Add(open);
            menu.Items.Add(new ToolStripMenuItem("Tout actualiser", null, delegate { RefreshAll(); }));
            menu.Items.Add(new ToolStripMenuItem("Alertes", null, delegate { AppWindow.Open("/#/alertes"); }));
            menu.Items.Add(new ToolStripMenuItem("Ouvrir dans le navigateur", null, delegate { OpenBrowser(BaseUrl() + "/"); }));
            menu.Items.Add(new ToolStripSeparator());
            autoItem = new ToolStripMenuItem("Démarrer avec Windows", null, delegate { ToggleAutostart(); });
            menu.Items.Add(autoItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Quitter", null, delegate { Quit(); }));
            menu.Opening += delegate { autoItem.Checked = AutostartEnabled(); };

            icon = new NotifyIcon();
            try { icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { icon.Icon = SystemIcons.Application; }
            icon.Text = "Statistique Réseaux";
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += delegate { AppWindow.Open("/"); };
            icon.BalloonTipClicked += delegate { AppWindow.Open(balloonUrl); };
            icon.Visible = true;

            pollTimer.Interval = 30000;
            pollTimer.Tick += delegate { Poll(); };
            readyTimer.Interval = 300;
            readyTimer.Tick += delegate { CheckReady(); };
            SystemEvents.SessionEnding += delegate { Quit(); };

            Start();
        }

        // ---------- server process ----------
        void Start()
        {
            if (Ping())
            {
                // A server is already running (for example started with start.bat): just watch it.
                ownServer = false;
                OnReady();
                return;
            }
            // One-file version: the app is inside this exe, unpacked on first launch.
            if (!File.Exists(Path.Combine(appDir, "server.js")) && Bundle.Embedded())
            {
                dataDir = Bundle.DataDir();
                if (Bundle.Ready())
                {
                    appDir = Bundle.Target();
                }
                else
                {
                    icon.Text = "Statistique Réseaux : préparation…";
                    icon.ShowBalloonTip(6000, "Statistique Réseaux", "Première ouverture : préparation de l’app (quelques secondes)…", ToolTipIcon.Info);
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        string done = null;
                        string error = null;
                        try { done = Bundle.Unpack(); } catch (Exception e) { error = e.Message; }
                        ui.Post(delegate
                        {
                            if (done == null)
                            {
                                MessageBox.Show("Statistique Réseaux n’a pas pu se préparer dans " + Bundle.Home() + " :\n\n" + error,
                                    "Statistique Réseaux", MessageBoxButtons.OK, MessageBoxIcon.Error);
                                Quit();
                                return;
                            }
                            appDir = done;
                            icon.Text = "Statistique Réseaux";
                            Start();
                        }, null);
                    });
                    return;
                }
            }
            string node = FindNode();
            if (node == null)
            {
                MessageBox.Show("Node.js est introuvable sur cet ordinateur.\n\nInstalle la version LTS depuis https://nodejs.org puis relance Statistique Réseaux.",
                    "Statistique Réseaux", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Quit();
                return;
            }
            SpawnServer(node);
            readyTicks = 0;
            readyTimer.Start();
        }

        string FindNode()
        {
            string bundled = Path.Combine(appDir, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in path.Split(';'))
            {
                try
                {
                    string candidate = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            return File.Exists(pf) ? pf : null;
        }

        void SpawnServer(string node)
        {
            string logPath = Path.Combine(dataDir ?? Path.Combine(appDir, "data"), "app.log");
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(logPath));
                if (File.Exists(logPath) && new FileInfo(logPath).Length > 1000000) File.Delete(logPath);
            }
            catch { }

            ProcessStartInfo psi = new ProcessStartInfo(node, "server.js");
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            // One-file version: data outside the unpacked app; the exe the user really has (for
            // "start with Windows" from Réglages).
            if (dataDir != null) psi.EnvironmentVariables["DATA_DIR"] = dataDir;
            psi.EnvironmentVariables["STATS_EXE"] = Application.ExecutablePath;

            server = new Process();
            server.StartInfo = psi;
            server.EnableRaisingEvents = true;
            DataReceivedEventHandler log = delegate (object s, DataReceivedEventArgs e)
            {
                if (e.Data == null) return;
                lock (logLock)
                {
                    try { File.AppendAllText(logPath, DateTime.Now.ToString("s") + " " + e.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                }
            };
            server.OutputDataReceived += log;
            server.ErrorDataReceived += log;
            server.Exited += delegate { if (!quitting) ui.Post(delegate { OnServerExit(); }, null); };
            server.Start();
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
            ownServer = true;
        }

        void CheckReady()
        {
            if (Ping())
            {
                readyTimer.Stop();
                OnReady();
            }
            else if (++readyTicks > 100)
            {
                readyTimer.Stop();
                icon.ShowBalloonTip(10000, "Statistique Réseaux ne démarre pas", "Détails dans " + Path.Combine(dataDir ?? Path.Combine(appDir, "data"), "app.log"), ToolTipIcon.Error);
            }
        }

        void OnReady()
        {
            Poll();
            pollTimer.Start();
            if (!silent) AppWindow.Open("/");
        }

        void OnServerExit()
        {
            if (quitting) return;
            if (Ping()) { ownServer = false; return; } // another instance took over
            DateTime now = DateTime.Now;
            crashes.Add(now);
            crashes.RemoveAll(delegate (DateTime d) { return (now - d).TotalMinutes > 2; });
            if (crashes.Count >= 3)
            {
                pollTimer.Stop();
                icon.Text = "Statistique Réseaux : arrêté";
                icon.ShowBalloonTip(10000, "Statistique Réseaux s’est arrêté", "Il a planté plusieurs fois. Détails dans data\\app.log. Relance l’app pour réessayer.", ToolTipIcon.Error);
                return;
            }
            string node = FindNode();
            if (node != null) SpawnServer(node);
        }

        // ---------- polling: tooltip + alerts as Windows notifications ----------
        void Poll()
        {
            try
            {
                Dictionary<string, object> st = GetJson("/api/status");
                bool busy = st.ContainsKey("refreshingAll") && st["refreshingAll"] is bool && (bool)st["refreshingAll"];
                long unread = ToLong(st, "unreadAlerts");
                string text = busy ? "Statistique Réseaux : relevé en cours" : "Statistique Réseaux : suivi actif";
                if (unread > 0) text += " · " + unread + " alerte" + (unread > 1 ? "s" : "");
                icon.Text = text.Length > 63 ? text.Substring(0, 63) : text;

                long last = ToLong(st, "lastAlertId");
                if (seenAlert < 0) { seenAlert = last; return; }
                if (last <= seenAlert) return;
                Dictionary<string, object> data = GetJson("/api/alerts?after=" + seenAlert);
                seenAlert = last;
                List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
                IEnumerable list = data.ContainsKey("items") ? data["items"] as IEnumerable : null;
                if (list != null) foreach (object o in list) { Dictionary<string, object> d = o as Dictionary<string, object>; if (d != null) items.Add(d); }
                if (items.Count == 0) return;
                Dictionary<string, object> first = items[0]; // newest first
                string title = items.Count > 1 ? items.Count + " nouvelles alertes" : Str(first, "title");
                string body = items.Count > 1 ? Str(first, "title") + "…" : Str(first, "body");
                string accountId = Str(first, "accountId");
                balloonUrl = items.Count == 1 && accountId != "" ? "/#/compte/" + Uri.EscapeDataString(accountId) : "/#/alertes";
                icon.ShowBalloonTip(10000, title, body == "" ? " " : body, ToolTipIcon.Info);
            }
            catch
            {
                icon.Text = "Statistique Réseaux : serveur injoignable";
            }
        }

        static long ToLong(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return 0;
            try { return Convert.ToInt64(v); } catch { return 0; }
        }

        static string Str(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }

        // ---------- HTTP ----------
        bool Ping()
        {
            try { GetJson("/api/status"); return true; } catch { return false; }
        }

        Dictionary<string, object> GetJson(string path)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(BaseUrl() + path);
            req.Timeout = 3000;
            req.Headers["x-stats-tray"] = "1";
            using (WebResponse res = req.GetResponse())
            using (StreamReader r = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            {
                return json.Deserialize<Dictionary<string, object>>(r.ReadToEnd());
            }
        }

        public static bool Post(string path)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(BaseUrl() + path);
                req.Method = "POST";
                req.Timeout = 5000;
                req.ContentType = "application/json";
                byte[] body = Encoding.UTF8.GetBytes("{}");
                using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
                using (req.GetResponse()) { }
                return true;
            }
            catch { return false; }
        }

        void RefreshAll()
        {
            if (Post("/api/refresh-all"))
                icon.ShowBalloonTip(4000, "Statistique Réseaux", "Relevé de tous les comptes lancé.", ToolTipIcon.Info);
            else
                icon.ShowBalloonTip(6000, "Statistique Réseaux", "Le serveur ne répond pas.", ToolTipIcon.Warning);
        }

        // ---------- start with Windows ----------
        static bool AutostartEnabled()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, false))
                    return k != null && k.GetValue(RunName) != null;
            }
            catch { return false; }
        }

        void ToggleAutostart()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (AutostartEnabled()) k.DeleteValue(RunName, false);
                    else k.SetValue(RunName, "\"" + Application.ExecutablePath + "\" --silent");
                }
                bool on = AutostartEnabled();
                autoItem.Checked = on;
                icon.ShowBalloonTip(4000, "Statistique Réseaux", on ? "Statistique Réseaux démarrera avec Windows." : "Statistique Réseaux ne démarrera plus avec Windows.", ToolTipIcon.Info);
            }
            catch
            {
                icon.ShowBalloonTip(6000, "Statistique Réseaux", "Windows a refusé de modifier le démarrage automatique.", ToolTipIcon.Warning);
            }
        }

        // ---------- quit ----------
        void Quit()
        {
            if (quitting) return;
            quitting = true;
            pollTimer.Stop();
            readyTimer.Stop();
            icon.Visible = false;
            if (ownServer && server != null)
            {
                try
                {
                    if (!server.HasExited)
                    {
                        Post("/api/shutdown"); // writes pending readings, then exits
                        if (!server.WaitForExit(6000)) server.Kill();
                    }
                }
                catch { }
            }
            icon.Dispose();
            ExitThread();
        }
    }
}
