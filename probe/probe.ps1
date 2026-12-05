# UI probe: drives the installed Cinema build on the runner's real Windows desktop.
# Every click, hover and keystroke here is Win32 injected input (SendInput with
# absolute coordinates), not a DOM event. The renderer is only read, by
# probe/measure-driver.js, to learn where the controls are and to count the
# clicks that actually arrive on them.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$out = 'C:\probe\out'
New-Item -ItemType Directory -Force $out | Out-Null
$results = Join-Path $out 'results.txt'
function Say([string]$s) { Write-Host $s; Add-Content -Path $results -Value $s -Encoding utf8 }

Add-Type -AssemblyName System.Drawing, System.Windows.Forms

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class Ui {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);

  static int SZ = Marshal.SizeOf(typeof(INPUT));

  static void Abs(int x, int y, uint extra) {
    int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    INPUT[] a = new INPUT[1];
    a[0].type = 0;
    a[0].mi.dx = (int)Math.Round(x * 65535.0 / Math.Max(1, w - 1));
    a[0].mi.dy = (int)Math.Round(y * 65535.0 / Math.Max(1, h - 1));
    a[0].mi.dwFlags = 0x0001u | 0x8000u | extra;
    SendInput(1, a, SZ);
  }

  // Injected absolute moves: the system treats these as real pointer motion, so
  // the page gets genuine mousemove/mouseover, which SetCursorPos alone does not
  // reliably produce.
  public static void MoveTo(int x, int y) {
    Abs(x, y, 0);
    Thread.Sleep(70);
    Abs(x + 3, y + 2, 0);
    Thread.Sleep(60);
    Abs(x, y, 0);
    Thread.Sleep(90);
  }

  public static void Click(int x, int y) {
    MoveTo(x, y);
    Thread.Sleep(120);
    Abs(x, y, 0x0002u);
    Thread.Sleep(80);
    Abs(x, y, 0x0004u);
    Thread.Sleep(130);
  }

  public static void DoubleClick(int x, int y) {
    Click(x, y);
    Thread.Sleep(90);
    Abs(x, y, 0x0002u);
    Thread.Sleep(50);
    Abs(x, y, 0x0004u);
    Thread.Sleep(150);
  }

  public static void Down(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; SendInput(1, a, SZ); Thread.Sleep(40); }
  public static void Up(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.dwFlags = 2; SendInput(1, a, SZ); Thread.Sleep(40); }

  public static void Text(string s) {
    foreach (char c in s) {
      INPUT[] a = new INPUT[2];
      a[0].type = 1; a[0].ki.wScan = c; a[0].ki.dwFlags = 4;
      a[1].type = 1; a[1].ki.wScan = c; a[1].ki.dwFlags = 6;
      SendInput(2, a, SZ);
      Thread.Sleep(55);
    }
  }
}
'@

$script:hwnd = [IntPtr]::Zero
$script:bx = 0
$script:by = 0

function Get-WinRect {
  $r = New-Object Ui+RECT
  [void][Ui]::GetWindowRect($script:hwnd, [ref]$r)
  return @{ L = $r.Left; T = $r.Top; W = ($r.Right - $r.Left); H = ($r.Bottom - $r.Top) }
}
function RectStr($r) { return ("{0}x{1} at {2},{3}" -f $r.W, $r.H, $r.L, $r.T) }

function Get-State {
  for ($i = 0; $i -lt 25; $i++) {
    try {
      $raw = Get-Content (Join-Path $out 'latest.json') -Raw -ErrorAction Stop
      if ($raw) { return ($raw | ConvertFrom-Json) }
    } catch { }
    Start-Sleep -Milliseconds 120
  }
  return $null
}

function ClickCount($st, [string]$key) {
  if ($null -eq $st -or $null -eq $st.clicks) { return 0 }
  $v = $st.clicks.$key
  if ($null -eq $v) { return 0 }
  return [int]$v
}

# The frameless window still carries a resize border, so the client area starts
# a few pixels inside the window rect. Measure it once instead of guessing.
function Calibrate([int]$iw, [int]$ih) {
  $r = Get-WinRect
  $script:bx = [int](($r.W - $iw) / 2)
  $script:by = [int](($r.H - $ih) / 2)
  Say ("client offset: window {0} vs page {1}x{2} -> border {3},{4}" -f (RectStr $r), $iw, $ih, $script:bx, $script:by)
}

function Px-Point($css) {
  if ($null -eq $css) { return $null }
  $r = Get-WinRect
  return @{ X = [int]($r.L + $script:bx + [double]$css[0] + [double]$css[2] / 2); Y = [int]($r.T + $script:by + [double]$css[1] + [double]$css[3] / 2) }
}

function Shot([string]$name) {
  $r = Get-WinRect
  $w = [Math]::Max(1, $r.W); $h = [Math]::Max(1, $r.H)
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  [void][Ui]::PrintWindow($script:hwnd, $hdc, 2)
  $g.ReleaseHdc($hdc)
  $g.Dispose()
  $lit = 0; $total = 0
  for ($y = 0; $y -lt $h; $y += 9) { for ($x = 0; $x -lt $w; $x += 9) { $c = $bmp.GetPixel($x, $y); $total++; if (($c.R + $c.G + $c.B) -gt 36) { $lit++ } } }
  $frac = 0; if ($total -gt 0) { $frac = [Math]::Round(100.0 * $lit / $total, 1) }
  $how = 'PrintWindow'
  if ($frac -lt 3) {
    $bmp.Dispose()
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.L, $r.T, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    $g.Dispose()
    $lit = 0; $total = 0
    for ($y = 0; $y -lt $h; $y += 9) { for ($x = 0; $x -lt $w; $x += 9) { $c = $bmp.GetPixel($x, $y); $total++; if (($c.R + $c.G + $c.B) -gt 36) { $lit++ } } }
    $frac = 0; if ($total -gt 0) { $frac = [Math]::Round(100.0 * $lit / $total, 1) }
    $how = 'screen copy'
  }
  $path = Join-Path $out ($name + '.png')
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Say ("shot {0}: {1}x{2}, lit {3}%, via {4}" -f $name, $w, $h, $frac, $how)
}

function Resize-Win([int]$w, [int]$h, [switch]$Force) {
  $flags = 0x0004 -bor 0x0010
  if ($Force) { $flags = $flags -bor 0x0400 }   # SWP_NOSENDCHANGING: skip the app's min-size clamp
  [void][Ui]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $h, $flags)
  Start-Sleep -Milliseconds 1600
  return (Get-WinRect)
}

function Find-Exe {
  $deadline = (Get-Date).AddSeconds(90)
  do {
    $found = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Recurse -Include 'Cinema.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.FullName }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $deadline)
  return $null
}

function Launch-App([string]$exe, [string]$tag) {
  $t0 = Get-Date
  $p = Start-Process -FilePath $exe -PassThru -RedirectStandardOutput (Join-Path $out ("boot-" + $tag + ".out")) -RedirectStandardError (Join-Path $out ("boot-" + $tag + ".err"))
  $t0ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    $p.Refresh()
    if ($p.MainWindowHandle -ne 0) { break }
    Start-Sleep -Milliseconds 40
  }
  $p.Refresh()
  if ($p.MainWindowHandle -eq 0) { throw 'the app opened no window' }
  $tWin = ((Get-Date) - $t0).TotalMilliseconds
  $script:hwnd = $p.MainWindowHandle
  Say ("[{0}] window handle {1} visible after {2} ms" -f $tag, $script:hwnd, [Math]::Round($tWin))
  $rows = $null
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    $st = Get-State
    if ($st -and $st.rowsReady) { $rows = [int64]$st.rowsReady; break }
    Start-Sleep -Milliseconds 200
  }
  $tRows = 'never'
  if ($rows) { $tRows = $rows - $t0ms }
  Say ("[{0}] home rows populated after {1} ms (wall clock from launch)" -f $tag, $tRows)
  return @{ Proc = $p; tWin = [Math]::Round($tWin); tRows = $tRows }
}

try {
  $exe = Find-Exe
  if (-not $exe) { throw 'Cinema.exe is not installed' }
  Say ("installed exe: {0}" -f $exe)

  $repo = (Get-Location).Path
  $mock = Start-Process -FilePath 'node' -ArgumentList 'mock\server.js' -WorkingDirectory $repo -PassThru -RedirectStandardOutput (Join-Path $out 'mock.out') -RedirectStandardError (Join-Path $out 'mock.err')
  $up = $false
  for ($i = 0; $i -lt 80; $i++) {
    try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 8099); $c.Close(); $up = $true; break } catch { Start-Sleep -Milliseconds 400 }
  }
  if (-not $up) { throw 'the mock provider never started' }
  Say 'mock provider listening on 127.0.0.1:8099'

  $env:NOVA_SERVER = 'http://127.0.0.1:8099'
  $env:NOVA_USERNAME = 'test'
  $env:NOVA_PASSWORD = 'test'
  $env:NOVA_USERDATA = 'C:\probe\ud'
  $env:NOVA_E2E_DRIVER = (Join-Path $repo 'probe\measure-driver.js')
  $env:PROBE_OUT = $out
  Say ("screen: {0}x{1}" -f [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width, [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height)

  $warm = Launch-App $exe 'warmup'
  Start-Sleep -Seconds 4
  Stop-Process -Id $warm.Proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
  Remove-Item (Join-Path $out 'latest.json') -ErrorAction SilentlyContinue

  $run = Launch-App $exe 'measured'
  [void][Ui]::SetForegroundWindow($script:hwnd)
  Start-Sleep -Seconds 3
  $st = Get-State
  Calibrate ([int]$st.iw) ([int]$st.ih)

  $sizes = @(@(1000, 600, $false), @(1040, 660, $false), @(1000, 600, $true))
  foreach ($sz in $sizes) {
    $want = "{0}x{1}" -f $sz[0], $sz[1]
    if ($sz[2]) { $want = $want + 'f' }
    try {
      if ($sz[2]) { $r = Resize-Win $sz[0] $sz[1] -Force } else { $r = Resize-Win $sz[0] $sz[1] }
      $st = Get-State
      Say ("[{0}] asked for {1}x{2}; window rect {3}; page viewport {4}x{5}" -f $want, $sz[0], $sz[1], (RectStr $r), $st.iw, $st.ih)
      Shot ("home_" + $want)

      # hover: injected pointer onto the first home poster
      $st = Get-State
      $pt = Px-Point $st.rects.poster0
      if ($pt) {
        [Ui]::MoveTo($pt.X, $pt.Y)
        Start-Sleep -Milliseconds 3500
        $st = Get-State
        Say ("[{0}] poster0 css rect {1}; hover panel on {2}; panel rect {3}" -f $want, ($st.rects.poster0 -join ','), $st.phOn, ($st.rects.ph -join ','))
        Shot ("hover_" + $want)
        [Ui]::MoveTo(8, 640)
        Start-Sleep -Milliseconds 900
      } else { Say ("[{0}] no home poster to hover" -f $want) }

      # search: real click in the field, then real keystrokes
      $st = Get-State
      $sp = Px-Point $st.rects.search
      if ($sp) { [Ui]::Click($sp.X, $sp.Y); Start-Sleep -Milliseconds 700 }
      [Ui]::Text('night')
      Start-Sleep -Milliseconds 2500
      $st = Get-State
      Say ("[{0}] search field reads '{1}'; view {2}" -f $want, $st.searchVal, $st.view)
      Shot ("search_" + $want)
      [Ui]::Down(0x1B); [Ui]::Up(0x1B)
      Start-Sleep -Milliseconds 1800

      # detail sheet: real click on a poster
      $st = Get-State
      $pt = Px-Point $st.rects.poster0
      $pc0 = $st.posterClicks
      if ($pt) {
        Say ("[{0}] clicking poster0 at screen {1},{2}" -f $want, $pt.X, $pt.Y)
        [Ui]::Click($pt.X, $pt.Y)
        Start-Sleep -Milliseconds 3000
        $st = Get-State
        Say ("[{0}] detail sheet open {1}; poster clicks seen by the page {2} (was {3})" -f $want, $st.detailOpen, $st.posterClicks, $pc0)
        if (-not $st.detailOpen) {
          $pt = Px-Point $st.rects.poster0
          if ($pt) { [Ui]::Click($pt.X, $pt.Y); Start-Sleep -Milliseconds 3000; $st = Get-State }
          Say ("[{0}] detail sheet open after a second click {1}; poster clicks {2}" -f $want, $st.detailOpen, $st.posterClicks)
        }
        Shot ("detail_" + $want)
        if ($st.detailOpen) {
          $pp = Px-Point $st.rects.detailPlay
          if ($pp) {
            [Ui]::Click($pp.X, $pp.Y)
            Start-Sleep -Milliseconds 12000
            $st = Get-State
            Say ("[{0}] player open {1}; back button rect {2}" -f $want, $st.playerOpen, ($st.rects.plBack -join ','))
            Shot ("player_" + $want)
            $b0 = ClickCount $st 'plBack'
            $bp = Px-Point $st.rects.plBack
            if ($bp) {
              [Ui]::Click($bp.X, $bp.Y)
              Start-Sleep -Milliseconds 2500
              $st2 = Get-State
              Say ("[{0}] back button: clicks that reached it {1} (was {2}); player still open {3}" -f $want, (ClickCount $st2 'plBack'), $b0, $st2.playerOpen)
              Shot ("back_after_" + $want)
              if ($st2.playerOpen) { [Ui]::Down(0x1B); [Ui]::Up(0x1B); Start-Sleep -Milliseconds 1500 }
            } else { Say ("[{0}] no back button rect" -f $want) }
          } else { Say ("[{0}] no play button in the detail sheet" -f $want) }
        }
        [Ui]::Down(0x1B); [Ui]::Up(0x1B)
        Start-Sleep -Milliseconds 1500
      }
    } catch {
      Say ("[{0}] step failed: {1}" -f $want, $_.Exception.Message)
    }
  }

  # ---- maximize: does the click reach the button, and what does the window do
  $r = Resize-Win 1000 600
  Say ("maximise test start: window rect {0}" -f (RectStr $r))
  $st = Get-State
  Say ("maximise button css rect {0}; title '{1}'; page viewport {2}x{3}" -f ($st.rects.max -join ','), $st.maxTitle, $st.iw, $st.ih)
  $c0 = ClickCount $st 'max'
  $pt = Px-Point $st.rects.max
  if ($pt) {
    [Ui]::MoveTo($pt.X, $pt.Y)
    Start-Sleep -Milliseconds 700
    Shot 'max_before'
    [Ui]::Click($pt.X, $pt.Y)
    Start-Sleep -Milliseconds 2500
    $r1 = Get-WinRect
    $st1 = Get-State
    Say ("after click 1: window rect {0}; clicks that reached the button {1} (was {2}); win:state payloads {3}; button title now '{4}'" -f (RectStr $r1), (ClickCount $st1 'max'), $c0, ($st1.winSeq -join ','), $st1.maxTitle)
    Shot 'max_after1'
    $pt1 = Px-Point $st1.rects.max
    if ($pt1) { [Ui]::Click($pt1.X, $pt1.Y); Start-Sleep -Milliseconds 2500 }
    $r2 = Get-WinRect
    $st2 = Get-State
    Say ("after click 2: window rect {0}; clicks that reached the button {1}; win:state payloads {2}; button title now '{3}'" -f (RectStr $r2), (ClickCount $st2 'max'), ($st2.winSeq -join ','), $st2.maxTitle)
    Shot 'max_after2'
  } else { Say 'maximise button not found in the page' }

  # same intent through a different path: double-click the empty title bar
  $st = Get-State
  $tp = Px-Point @(400, 30, 1, 1)
  [Ui]::DoubleClick($tp.X, $tp.Y)
  Start-Sleep -Milliseconds 2500
  $r3 = Get-WinRect
  $st3 = Get-State
  Say ("title-bar double-click: window rect {0}; win:state payloads {1}; button title '{2}'" -f (RectStr $r3), ($st3.winSeq -join ','), $st3.maxTitle)
  Shot 'max_titlebar'
  $tp2 = Px-Point @(400, 30, 1, 1)
  [Ui]::DoubleClick($tp2.X, $tp2.Y)
  Start-Sleep -Milliseconds 2500
  Say ("title-bar double-click again: window rect {0}" -f (RectStr (Get-WinRect)))

  # ---- category dropdown -----------------------------------------------------
  $st = Get-State
  $nav = Px-Point $st.rects.navMovies
  if ($nav) {
    [Ui]::Click($nav.X, $nav.Y)
    Start-Sleep -Milliseconds 3000
    $st = Get-State
    Say ("movies view: {0} cards, dropdown label '{1}', list open {2}" -f $st.moviePosters, $st.ddLabel, $st.ddOpen)
    Shot 'movies_before_dd'
    $cb = ClickCount $st 'catBtn'
    $dp = Px-Point $st.rects.catBtn
    if ($dp) {
      [Ui]::Click($dp.X, $dp.Y)
      Start-Sleep -Milliseconds 1500
      $st2 = Get-State
      Say ("dropdown button: clicks that reached it {0} (was {1}); list open {2}; options {3}" -f (ClickCount $st2 'catBtn'), $cb, $st2.ddOpen, $st2.ddOpts)
      Shot 'dropdown_open'
      $op = Px-Point $st2.rects.ddOpt0
      if ($op -and $st2.ddOpen) {
        [Ui]::Click($op.X, $op.Y)
        Start-Sleep -Milliseconds 2500
        $st3 = Get-State
        Say ("after choosing the first option: list open {0}; label '{1}'" -f $st3.ddOpen, $st3.ddLabel)
        Shot 'dropdown_chosen'
      }
    } else { Say 'category dropdown button not found' }
    $st = Get-State
    $hp = Px-Point $st.rects.navHome
    if ($hp) { [Ui]::Click($hp.X, $hp.Y); Start-Sleep -Milliseconds 2500 }
  } else { Say 'movies nav button not found' }

  # ---- hover panel: chevron then play ----------------------------------------
  $st = Get-State
  $pt = Px-Point $st.rects.poster0
  if ($pt) {
    [Ui]::MoveTo($pt.X, $pt.Y)
    Start-Sleep -Milliseconds 3500
    $st = Get-State
    $c0 = ClickCount $st 'phOpen'
    $op = Px-Point $st.rects.phOpen
    if ($op) {
      [Ui]::Click($op.X, $op.Y)
      Start-Sleep -Milliseconds 3000
      $st2 = Get-State
      Say ("hover chevron: clicks that reached it {0} (was {1}); detail sheet open {2}" -f (ClickCount $st2 'phOpen'), $c0, $st2.detailOpen)
      Shot 'hover_chevron_result'
      [Ui]::Down(0x1B); [Ui]::Up(0x1B); Start-Sleep -Milliseconds 1800
    } else { Say 'hover chevron not found (panel not open)' }

    $st = Get-State
    $pt = Px-Point $st.rects.poster0
    if ($pt) { [Ui]::MoveTo($pt.X, $pt.Y); Start-Sleep -Milliseconds 3000 }
    $st = Get-State
    $c1 = ClickCount $st 'phPlay'
    $pl = Px-Point $st.rects.phPlay
    if ($pl) {
      [Ui]::Click($pl.X, $pl.Y)
      Start-Sleep -Milliseconds 11000
      $st3 = Get-State
      Say ("hover play: clicks that reached it {0} (was {1}); player open {2}" -f (ClickCount $st3 'phPlay'), $c1, $st3.playerOpen)
      Shot 'hover_play_result'
      $bp = Px-Point $st3.rects.plBack
      if ($bp) { [Ui]::Click($bp.X, $bp.Y); Start-Sleep -Milliseconds 2500 }
      [Ui]::Down(0x1B); [Ui]::Up(0x1B); Start-Sleep -Milliseconds 1500
    } else { Say 'hover play button not found' }
  } else { Say 'no home poster for the hover panel tests' }

  Say ("timings (measured run): window visible {0} ms, home rows populated {1} ms after launch" -f $run.tWin, $run.tRows)
  Say ("window rect at the end: {0}" -f (RectStr (Get-WinRect)))

  Say '--- app boot marks ---'
  if (Test-Path (Join-Path $out 'marks.log')) { Get-Content (Join-Path $out 'marks.log') | ForEach-Object { Say $_ } }
  Say '--- driver timeline ---'
  if (Test-Path (Join-Path $out 'timeline.log')) { Get-Content (Join-Path $out 'timeline.log') | ForEach-Object { Say $_ } }

  Stop-Process -Id $run.Proc.Id -Force -ErrorAction SilentlyContinue
  Stop-Process -Id $mock.Id -Force -ErrorAction SilentlyContinue
  Say 'probe finished'
} catch {
  Say ("PROBE FAILED: " + $_.Exception.Message)
  Say ($_.ScriptStackTrace)
  if (Test-Path (Join-Path $out 'marks.log')) { Get-Content (Join-Path $out 'marks.log') | ForEach-Object { Say $_ } }
  throw
}
