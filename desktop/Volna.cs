using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// «Волна» для ПК: открывает мессенджер в отдельном окне без вкладок и адресной строки.
// Рядом можно положить volna.ini:
//   url=https://hunterxxx225.github.io/volna-messenger/
//   browser=C:\Program Files\Google\Chrome\Application\chrome.exe
//   profile=default   (по умолчанию — отдельный профиль приложения)
class VolnaApp
{
    const string DefaultUrl = "https://hunterxxx225.github.io/volna-messenger/";

    [STAThread]
    static void Main(string[] args)
    {
        bool check = HasArg(args, "--check");
        bool local = HasArg(args, "--local");

        string url = null, browser = null, profile = null;
        string dir = AppDomain.CurrentDomain.BaseDirectory;

        string ini = Path.Combine(dir, "volna.ini");
        if (File.Exists(ini))
        {
            foreach (var raw in File.ReadAllLines(ini, Encoding.UTF8))
            {
                var line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#") || line.IndexOf('=') < 0) continue;
                string key = line.Substring(0, line.IndexOf('=')).Trim().ToLowerInvariant();
                string val = line.Substring(line.IndexOf('=') + 1).Trim();
                if (key == "url") url = val;
                else if (key == "browser") browser = val;
                else if (key == "profile") profile = val;
            }
        }
        if (url == null) url = local ? "http://localhost:8765/" : DefaultUrl;

        string exe = (browser != null && File.Exists(browser)) ? browser : FindBrowser();

        if (check)
        {
            File.WriteAllText(Path.Combine(dir, "volna-check.txt"),
                "browser=" + (exe ?? "(не найден)") + Environment.NewLine +
                "url=" + url + Environment.NewLine +
                "profile=" + (profile ?? "(свой)") + Environment.NewLine,
                Encoding.UTF8);
            return;
        }

        if (exe == null)
        {
            MessageBox.Show("Не найден Microsoft Edge или Google Chrome.\nУстановите любой из них — приложение откроется в нём.",
                "Волна", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        string profileDir;
        if (profile != null && profile.ToLowerInvariant() == "default") profileDir = null;
        else if (profile != null && profile.Length > 0) profileDir = profile;
        else profileDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Volna", "profile");

        var sb = new StringBuilder();
        sb.Append("--app=\"").Append(url).Append("\" ");
        sb.Append("--window-size=1180,820 --no-first-run --no-default-browser-check");
        if (profileDir != null)
        {
            try { Directory.CreateDirectory(profileDir); } catch { }
            sb.Append(" --user-data-dir=\"").Append(profileDir).Append("\"");
        }

        bool created;
        using (var mutex = new Mutex(true, "VolnaDesktopApp", out created))
        {
            if (!created) return;
            try
            {
                var psi = new ProcessStartInfo(exe, sb.ToString());
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            catch (Exception e)
            {
                MessageBox.Show("Не удалось запустить окно: " + e.Message, "Волна",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    static bool HasArg(string[] args, string name)
    {
        foreach (var a in args)
            if (string.Equals(a, name, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    static string FindBrowser()
    {
        string[] candidates = new string[]
        {
            @"C:\Program Files\Google\Chrome\Application\chrome.exe",
            @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        };
        foreach (var c in candidates)
            if (File.Exists(c)) return c;

        try
        {
            using (var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe"))
            {
                if (key != null)
                {
                    var p = key.GetValue(null) as string;
                    if (!string.IsNullOrEmpty(p) && File.Exists(p)) return p;
                }
            }
        }
        catch { }
        return null;
    }
}
