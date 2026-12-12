using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Web.WebView2.Core;

namespace VolnaDesktop;

internal static class Program
{
    private const string DefaultUrl = "https://hunterxxx225.github.io/volna-messenger/";

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string className, string windowName);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int cmd);

    [STAThread]
    private static void Main(string[] args)
    {
        bool local = HasArg(args, "--local");
        bool check = HasArg(args, "--check");
        string dir = AppContext.BaseDirectory;
        var ini = ReadIni(Path.Combine(dir, "volna.ini"));

        string url = ini.TryGetValue("url", out string configured) && !string.IsNullOrWhiteSpace(configured)
            ? configured.Trim()
            : (local ? "http://localhost:8765/" : DefaultUrl);
        string profile = ini.TryGetValue("profile", out string p) ? p.Trim() : "";

        if (!Uri.TryCreate(url, UriKind.Absolute, out Uri parsed)
            || (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
        {
            url = DefaultUrl;
        }

        string runtime = "";
        try { runtime = CoreWebView2Environment.GetAvailableBrowserVersionString() ?? ""; } catch { }

        if (check)
        {
            File.WriteAllText(
                Path.Combine(dir, "volna-check.txt"),
                "url=" + url + Environment.NewLine +
                "webview2=" + (runtime.Length > 0 ? runtime : "(не найден)") + Environment.NewLine,
                Encoding.UTF8);
            return;
        }

        if (runtime.Length == 0)
        {
            MessageBox.Show(
                "Не найден компонент WebView2.\n\n" +
                "Установите Microsoft Edge WebView2 Runtime и запустите «Волну» снова.",
                "Волна", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        using var mutex = new Mutex(true, "VolnaDesktopApp", out bool created);
        if (!created)
        {
            IntPtr existing = FindWindow(null, "Волна");
            if (existing != IntPtr.Zero)
            {
                ShowWindow(existing, 9);
                SetForegroundWindow(existing);
            }
            return;
        }

        try { SetCurrentProcessExplicitAppUserModelID("Volna.Messenger"); } catch { }
        ApplicationConfiguration.Initialize();
        try { Application.SetColorMode(SystemColorMode.Dark); } catch { }
        Application.Run(new MainForm(url, profile));
    }

    private static bool HasArg(string[] args, string name)
    {
        foreach (string arg in args)
            if (string.Equals(arg, name, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private static Dictionary<string, string> ReadIni(string path)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!File.Exists(path)) return result;
        foreach (string raw in File.ReadAllLines(path, Encoding.UTF8))
        {
            string line = raw.Trim();
            int eq = line.IndexOf('=');
            if (line.Length == 0 || line.StartsWith("#") || eq < 0) continue;
            string key = line.Substring(0, eq).Trim();
            string value = line.Substring(eq + 1).Trim();
            if (key.Length > 0) result[key] = value;
        }
        return result;
    }
}
