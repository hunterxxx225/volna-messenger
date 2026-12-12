using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace VolnaDesktop;

public sealed class MainForm : Form
{
    private readonly WebView2 web = new WebView2();
    private readonly string startUrl;
    private readonly string profileDir;
    private readonly string statePath;
    private bool closingAfterFailure;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    private sealed class WindowStateData
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public bool Maximized { get; set; }
    }

    public MainForm(string url, string profile)
    {
        startUrl = url;
        Text = "Волна";
        BackColor = Color.FromArgb(14, 22, 33);
        MinimumSize = new Size(860, 600);
        Width = 1180;
        Height = 820;
        StartPosition = FormStartPosition.CenterScreen;
        KeyPreview = true;

        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string root = Path.Combine(local, "Volna");
        Directory.CreateDirectory(root);
        statePath = Path.Combine(root, "window.json");

        profileDir = string.IsNullOrWhiteSpace(profile) || profile.Equals("default", StringComparison.OrdinalIgnoreCase)
            ? Path.Combine(root, "WebView2")
            : Path.GetFullPath(profile);
        Directory.CreateDirectory(profileDir);

        LoadWindowState();

        web.Dock = DockStyle.Fill;
        try { web.DefaultBackgroundColor = Color.FromArgb(14, 22, 33); } catch { }
        Controls.Add(web);

        Shown += OnShown;
        FormClosing += OnFormClosing;
        KeyDown += OnKeyDown;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDarkTitleBar();
    }

    private void ApplyDarkTitleBar()
    {
        try
        {
            int dark = 1;
            if (DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)) != 0)
                DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));

            int caption = 0x002B2117;
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            int captionText = 0x00F1EDE9;
            DwmSetWindowAttribute(Handle, 36, ref captionText, sizeof(int));
        }
        catch { }
    }

    private async void OnShown(object sender, EventArgs e)
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        BeginInvoke(new Action(ApplyDarkTitleBar));
        try
        {
            CoreWebView2Environment environment =
                await CoreWebView2Environment.CreateAsync(null, profileDir);
            await web.EnsureCoreWebView2Async(environment);

            CoreWebView2 core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.IsZoomControlEnabled = true;
            core.Settings.IsSwipeNavigationEnabled = false;
            core.Settings.UserAgent += " VolnaDesktop/1.1";

            core.PermissionRequested += (_, args) =>
            {
                switch (args.PermissionKind)
                {
                    case CoreWebView2PermissionKind.Microphone:
                    case CoreWebView2PermissionKind.Camera:
                    case CoreWebView2PermissionKind.Notifications:
                    case CoreWebView2PermissionKind.ClipboardRead:
                        args.State = CoreWebView2PermissionState.Allow;
                        break;
                    default:
                        args.State = CoreWebView2PermissionState.Default;
                        break;
                }
            };

            core.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                OpenLink(args.Uri);
            };

            core.DownloadStarting += (_, args) =>
            {
                if (string.IsNullOrWhiteSpace(args.ResultFilePath))
                {
                    string downloads = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                    Directory.CreateDirectory(downloads);
                    args.ResultFilePath = Path.Combine(downloads, "volna-download");
                }
            };

            core.ProcessFailed += (_, args) =>
            {
                if (closingAfterFailure) return;
                closingAfterFailure = true;
                MessageBox.Show(
                    "Окно «Волны» перестало работать (" + args.ProcessFailedKind + ").\n" +
                    "Приложение будет перезапущено.",
                    "Волна", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            };

            core.Navigate(startUrl);
        }
        catch (Exception ex)
        {
            if (closingAfterFailure) return;
            closingAfterFailure = true;
            MessageBox.Show(
                "Не удалось открыть окно «Волны»:\n" + ex.Message +
                "\n\nПроверьте, установлен ли Microsoft Edge WebView2 Runtime.",
                "Волна", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private void OpenLink(string raw)
    {
        if (!Uri.TryCreate(raw, UriKind.Absolute, out Uri uri)) return;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
        {
            return;
        }

        Uri start = new Uri(startUrl);
        if (string.Equals(uri.Host, start.Host, StringComparison.OrdinalIgnoreCase))
        {
            web.CoreWebView2?.Navigate(uri.AbsoluteUri);
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }
        catch { }
    }

    private void LoadWindowState()
    {
        try
        {
            if (!File.Exists(statePath)) return;
            var data = JsonSerializer.Deserialize<WindowStateData>(File.ReadAllText(statePath));
            if (data == null || data.Width < 400 || data.Height < 300) return;

            var bounds = new Rectangle(data.X, data.Y, data.Width, data.Height);
            bool visible = Screen.AllScreens.Any(screen => screen.WorkingArea.IntersectsWith(bounds));
            if (!visible) return;

            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            if (data.Maximized) WindowState = FormWindowState.Maximized;
        }
        catch { }
    }

    private void SaveWindowState()
    {
        try
        {
            Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var data = new WindowStateData
            {
                X = bounds.X,
                Y = bounds.Y,
                Width = bounds.Width,
                Height = bounds.Height,
                Maximized = WindowState == FormWindowState.Maximized
            };
            File.WriteAllText(statePath, JsonSerializer.Serialize(data));
        }
        catch { }
    }

    private void OnFormClosing(object sender, FormClosingEventArgs e)
    {
        SaveWindowState();
    }

    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Control && e.KeyCode == Keys.R)
        {
            web.CoreWebView2?.Reload();
            e.Handled = true;
        }
        else if (e.KeyCode == Keys.F5)
        {
            web.CoreWebView2?.Reload();
            e.Handled = true;
        }
        else if (e.Control && e.Shift && e.KeyCode == Keys.I)
        {
            e.Handled = true;
        }
    }
}
