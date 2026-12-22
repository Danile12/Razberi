using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;

internal sealed partial class PocketWindow {
    [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr window);
    [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr window);
    bool clipboardOn, screenKey=false, mini, selecting, initialized;
    Rectangle original;
    FormWindowState previousWindow;
    string pendingShot;
    readonly Timer alarmTimer = new Timer { Interval=15000 };
    readonly string alarmFile = Path.Combine(Program.Home,"reminders.json");
    readonly string clipFlag = Path.Combine(Program.Home,"clipboard.enabled");
    readonly JavaScriptSerializer toolsJson = new JavaScriptSerializer {MaxJsonLength=32000000};
    class Alarm { public long at {get;set;} public string id {get;set;} }
    Alarm[] alarms = new Alarm[0];
    bool reminderClick;

    void SetupTools() {
        trayMenu.Items.Insert(2,new ToolStripMenuItem("Снимок области",null,(s,e)=>TakeShot()));
        trayIcon.BalloonTipClicked += (s,e)=>{
            if (!reminderClick) return;
            OpenWindow(false);
            if (pageReady) Post("reminders");
        };
        try {
            if (File.Exists(alarmFile)) alarms = toolsJson.Deserialize<Alarm[]>(File.ReadAllText(alarmFile));
        } catch { alarms = new Alarm[0]; }
        alarmTimer.Tick += (s,e)=>NotifyDue();
        alarmTimer.Start();
        FormClosed += (s,e)=>{
            if (screenKey) UnregisterHotKey(Handle,2);
            if (clipboardOn) RemoveClipboardFormatListener(Handle);
            alarmTimer.Dispose();
        };
    }
    void NotifyDue() {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var due = alarms.Where(a=>a.at<=now).ToArray();
        if (due.Length == 0) return;
        alarms=alarms.Where(a=>a.at>now).ToArray();
        try { File.WriteAllText(alarmFile,toolsJson.Serialize(alarms)); } catch(IOException) {}
        reminderClick=true;
        trayIcon.ShowBalloonTip(10000,"Разбери потом","Время напоминания. Записей: "+due.Length,ToolTipIcon.Info);
        Post("due");
    }
    void Post(string text) {
        if (pageReady && !quitting && !IsDisposed) view.CoreWebView2.PostWebMessageAsString(text);
    }
    void MiniWindow() {
        if (!mini) {
            previousWindow=WindowState;
            WindowState=FormWindowState.Normal;
            original=Bounds;
            mini=true;
            MinimumSize=new Size(340,225);
            var area=Screen.FromPoint(Cursor.Position).WorkingArea;
            int width=Math.Min(560,area.Width);
            Bounds=new Rectangle(area.Left+(area.Width-width)/2,area.Top+area.Height/4,width,260);
            TopMost=true;
        }
        Post("mini");
    }
    void ExpandWindow() {
        if (!mini) return;
        mini=false;
        TopMost=false;
        MinimumSize=new Size(360,480);
        Bounds=original;
        if (previousWindow==FormWindowState.Maximized) WindowState=previousWindow;
        Post("expand");
    }
    protected override void OnVisibleChanged(EventArgs e) {
        base.OnVisibleChanged(e);
        if (!Visible && !quitting && pageReady) {
            ExpandWindow();
            Post("lock");
        }
    }
    void ClipboardChanged() {
        if(!clipboardOn || !pageReady) return;
        try {
            var data=Clipboard.GetDataObject();
            if(data==null || data.GetDataPresent("ExcludeClipboardContentFromMonitorProcessing") ||
               data.GetDataPresent("CanIncludeInClipboardHistory") || !data.GetDataPresent(DataFormats.UnicodeText)) return;
            string text=data.GetData(DataFormats.UnicodeText) as string;
            if(!string.IsNullOrWhiteSpace(text) && text.Length<=16000) Post("clip:"+text);
        } catch(ExternalException) {}
    }
    async void TakeShot() {
        if(selecting || quitting) return;
        selecting=true;
        bool restore=Visible;
        try {
            if(restore) Hide();
            await Task.Delay(250);
            if(IsDisposed || quitting)return;
            var rect=SystemInformation.VirtualScreen;
            using(var image=new Bitmap(rect.Width,rect.Height)) {
                using(var g=Graphics.FromImage(image))g.CopyFromScreen(rect.Left,rect.Top,0,0,rect.Size);
                using(var crop=new CropWindow(rect,image)) {
                    if(crop.ShowDialog()!=DialogResult.OK)return;
                    using(var part=image.Clone(crop.Selection,PixelFormat.Format32bppArgb))
                    using(var stream=new MemoryStream()) {
                        part.Save(stream,ImageFormat.Png);
                        pendingShot="shot:"+Convert.ToBase64String(stream.ToArray());
                    }
                }
            }
            if(!initialized) Initialize(this,EventArgs.Empty);
            SendShot();
        } catch(Exception) {MessageBox.Show("Не удалось сделать снимок экрана.");}
        finally { selecting=false; if(restore && !IsDisposed)OpenWindow(false); }
    }
    void SendShot() {
        if(pageReady && pendingShot!=null) {
            Post(pendingShot);
            pendingShot=null;
        }
    }
    bool ToolsCommand(string message) {
        if(!message.StartsWith("desk:",StringComparison.Ordinal))return false;
        string cmd=message.Substring(5);
        if(cmd=="mini"){OpenWindow(false);MiniWindow();}
        else if(cmd=="dismiss")Hide();
        else if(cmd=="expand")ExpandWindow();
        else if(cmd=="screen")TakeShot();
        else if(cmd.StartsWith("clipboard:")) {
            if(cmd=="clipboard:on" && !clipboardOn) clipboardOn=AddClipboardFormatListener(Handle);
            if(cmd!="clipboard:on" && clipboardOn){RemoveClipboardFormatListener(Handle);clipboardOn=false;}
            try {
                if(clipboardOn)File.WriteAllText(clipFlag,"");
                else File.Delete(clipFlag);
            } catch(IOException) {}
        } else if(cmd.StartsWith("alarms:")) {
            try {
                long now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                alarms=toolsJson.Deserialize<Alarm[]>(cmd.Substring(7)).Where(a=>a.at>now ||
                    alarms.Any(old=>old.id==a.id && old.at==a.at)).ToArray();
                File.WriteAllText(alarmFile,toolsJson.Serialize(alarms));
                NotifyDue();
            } catch(Exception) { Post("alarm-error"); }
        } else if(cmd.StartsWith("net:")) RequestHttps(cmd.Substring(4));
        return true;
    }
}

internal sealed class CropWindow : Form {
    readonly Bitmap image;
    Point start;
    bool dragging;
    public Rectangle Selection;
    public CropWindow(Rectangle bounds,Bitmap image) {
        this.image=image;
        FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual;
        Bounds=bounds;
        TopMost=true;
        ShowInTaskbar=false;
        DoubleBuffered=true;
        Cursor=Cursors.Cross;
        KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Escape) DialogResult=DialogResult.Cancel;};
        MouseDown+=(s,e)=>{
            if(e.Button!=MouseButtons.Left){DialogResult=DialogResult.Cancel;return;}
            dragging=true;start=e.Location;Capture=true;
        };
        MouseMove+=(s,e)=>{
            if(!dragging)return;
            Selection=Rectangle.Intersect(ClientRectangle,new Rectangle(Math.Min(e.X,start.X),Math.Min(e.Y,start.Y),
                Math.Abs(e.X-start.X),Math.Abs(e.Y-start.Y)));
            Invalidate();
        };
        MouseUp+=(s,e)=>{if(Selection.Width>2 && Selection.Height>2)DialogResult=DialogResult.OK;};
    }
    protected override void OnPaint(PaintEventArgs e) {
        e.Graphics.DrawImageUnscaled(image,0,0);
        using(var shade=new SolidBrush(Color.FromArgb(110,0,0,0)))e.Graphics.FillRectangle(shade,ClientRectangle);
        if(Selection.Width>0 && Selection.Height>0) {
            e.Graphics.DrawImage(image,Selection,Selection,GraphicsUnit.Pixel);
            e.Graphics.DrawRectangle(Pens.Gold,Selection);
        } else e.Graphics.DrawString("Выделите область • Esc — отмена",SystemFonts.MessageBoxFont,Brushes.White,24,24);
    }
}
