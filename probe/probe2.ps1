# Second probe: speed at scale, and the back button's hit area.
# Same rule as the first: every click, hover and keystroke is Win32 injected
# input; the renderer is only read for geometry and counts.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$out = 'C:\probe\out2'
New-Item -ItemType Directory -Force $out | Out-Null
$results = Join-Path $out 'results.txt'
function Say([string]$s) { Write-Host $s; Add-Content -Path $results -Value $s -Encoding utf8 }

Add-Type -AssemblyName System.Drawing, System.Windows.Forms

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class Ui2 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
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

  public static void MoveTo(int x, int y) {
    Abs(x, y, 0); Thread.Sleep(70);
    Abs(x + 3, y + 2, 0); Thread.Sleep(60);
    Abs(x, y, 0); Thread.Sleep(90);
  }
  public static void Click(int x, int y) {
    MoveTo(x, y); Thread.Sleep(120);
    Abs(x, y, 0x0002u); Thread.Sleep(80);
    Abs(x, y, 0x0004u); Thread.Sleep(140);
  }
  public static void Press(int x, int y) { MoveTo(x, y); Thread.Sleep(120); Abs(x, y, 0x0002u); Thread.Sleep(120); }
  public static void Release(int x, int y) { Abs(x, y, 0x0004u); Thread.Sleep(150); }
  public static void Drag(int x1, int y1, int x2, int y2) {
    Press(x1, y1);
    for (int i = 1; i <= 6; i++) {
      int x = x1 + (x2 - x1) * i / 6, y = y1 + (y2 - y1) * i / 6;
      Abs(x, y, 0); Thread.Sleep(60);
    }
    Thread.Sleep(150);
    Release(x2, y2);
  }
  public static void Down(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; SendInput(1, a, SZ); Thread.Sleep(40); }
  public static void Up(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.dwFlags = 2; SendInput(1, a, SZ); Thread.Sleep(40); }
}
'@

$script:hwnd = [IntPtr]::Zero
$script:bx = 8
$script:by = 4

function Get-WinRect {
  $r = New-Object Ui2+RECT
  [void][Ui2]::GetWindowRect($script:hwnd, [ref]$r)
  return @{ L = $r.Left; T = $r.Top; W = ($r.Right - $r.Left); H = ($r.Bottom - $r.Top) }
}
function RectStr($r) { return ("{0}x{1} at {2},{3}" -f $r.W, $r.H, $r.L, $r.T) }

function Get-State {
  for ($i = 0; $i -lt 40; $i++) {
    try {
      $raw = Get-Content (Join-Path $out 'latest.json') -Raw -ErrorAction Stop
      if ($raw) { return ($raw | ConvertFrom-Json) }
    } catch { }
    Start-Sleep -Milliseconds 80
  }
  return $null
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
  [void][Ui2]::PrintWindow($script:hwnd, $hdc, 2)
  $g.ReleaseHdc($hdc)
  $g.Dispose()
  $path = Join-Path $out ($name + '.png')
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Say ("shot {0}" -f $name)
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

# Wait for a state condition, returning elapsed ms from $t0
function Wait-Until([scriptblock]$test, [int]$timeoutSec, [int64]$t0) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    $st = Get-State
    if ($st -and (& $test $st)) { return @{ ms = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0); st = $st } }
    Start-Sleep -Milliseconds 60
  }
  return @{ ms = -1; st = (Get-State) }
}

function Launch-App([string]$exe, [string]$tag) {
  $t0ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $p = Start-Process -FilePath $exe -PassThru -RedirectStandardOutput (Join-Path $out ("boot-" + $tag + ".out")) -RedirectStandardError (Join-Path $out ("boot-" + $tag + ".err"))
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    $p.Refresh()
    if ($p.MainWindowHandle -ne 0) { break }
    Start-Sleep -Milliseconds 30
  }
  $p.Refresh()
  if ($p.MainWindowHandle -eq 0) { throw 'the app opened no window' }
  $tWin = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0ms
  $script:hwnd = $p.MainWindowHandle
  $w = Wait-Until { param($s) $s.rowsReady } 300 $t0ms
  Say ("[{0}] window visible {1} ms; home rows populated {2} ms" -f $tag, $tWin, $w.ms)
  return @{ Proc = $p; tWin = $tWin; tRows = $w.ms }
}

try {
  $exe = Find-Exe
  if (-not $exe) { throw 'Cinema.exe is not installed' }
  Say ("installed exe: {0}" -f $exe)

  $repo = (Get-Location).Path
  $env:MOCK_PORT = '8100'
  $env:MOCK_TITLES = '20000'
  $env:MOCK_SERIES = '1000'
  $env:MOCK_CHANNELS = '300'
  $mock = Start-Process -FilePath 'node' -ArgumentList 'probe\mock-big.js' -WorkingDirectory $repo -PassThru -RedirectStandardOutput (Join-Path $out 'mock.out') -RedirectStandardError (Join-Path $out 'mock.err')
  $up = $false
  for ($i = 0; $i -lt 120; $i++) {
    try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 8100); $c.Close(); $up = $true; break } catch { Start-Sleep -Milliseconds 400 }
  }
  if (-not $up) { throw 'the big mock never started' }
  Say ("big mock: 20000 films, 1000 series, 300 channels on 127.0.0.1:8100")

  $env:NOVA_SERVER = 'http://127.0.0.1:8100'
  $env:NOVA_USERNAME = 'test'
  $env:NOVA_PASSWORD = 'test'
  $env:NOVA_USERDATA = 'C:\probe\ud-big'
  $env:NOVA_E2E_DRIVER = (Join-Path $repo 'probe\measure-driver.js')
  $env:PROBE_OUT = $out
  $env:PROBE_INTERVAL = '80'

  $cold = Launch-App $exe 'cold'
  Start-Sleep -Seconds 6
  Stop-Process -Id $cold.Proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
  Remove-Item (Join-Path $out 'latest.json') -ErrorAction SilentlyContinue

  $warm = Launch-App $exe 'warm'
  [void][Ui2]::SetForegroundWindow($script:hwnd)
  Start-Sleep -Seconds 3
  $st = Get-State
  $script:bx = [int](($st.iw - $st.iw) / 2)
  $r0 = Get-WinRect
  $script:bx = [int](($r0.W - $st.iw) / 2)
  $script:by = [int](($r0.H - $st.ih) / 2)
  Say ("window {0}; page {1}x{2}; border {3},{4}" -f (RectStr $r0), $st.iw, $st.ih, $script:bx, $script:by)
  Shot 'home_big'

  # nav tab -> screen painted
  $nav = Px-Point $st.rects.navMovies
  $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [Ui2]::Click($nav.X, $nav.Y)
  $w = Wait-Until { param($s) ($s.view -eq 'view-movies' -and $s.moviePosters -ge 20) } 180 $t0
  Say ("nav Movies: click to 20 cards painted {0} ms (view {1}, cards {2})" -f $w.ms, $w.st.view, $w.st.moviePosters)
  Shot 'movies_big'

  $st = Get-State
  $nav = Px-Point $st.rects.navHome
  $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [Ui2]::Click($nav.X, $nav.Y)
  $w = Wait-Until { param($s) ($s.view -eq 'view-home' -and $s.posters -ge 12) } 120 $t0
  Say ("nav Home: click to home rows painted {0} ms (view {1}, posters {2})" -f $w.ms, $w.st.view, $w.st.posters)

  # back to Movies and time a category switch too
  $st = Get-State
  $nav = Px-Point $st.rects.navMovies
  [Ui2]::Click($nav.X, $nav.Y)
  $w = Wait-Until { param($s) ($s.view -eq 'view-movies' -and $s.moviePosters -ge 20) } 180 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  Start-Sleep -Seconds 2
  $st = Get-State
  $dp = Px-Point $st.rects.catBtn
  if ($dp) {
    [Ui2]::Click($dp.X, $dp.Y)
    Start-Sleep -Milliseconds 1200
    $st2 = Get-State
    $op = Px-Point $st2.rects.ddOpt0
    if ($op -and $st2.ddOpen) {
      $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      [Ui2]::Click($op.X, $op.Y)
      $w2 = Wait-Until { param($s) ($s.moviePosters -ge 20 -and -not $s.ddOpen) } 120 $t0
      Say ("category switch: click to a filtered grid painted {0} ms (cards {1}, label {2})" -f $w2.ms, $w2.st.moviePosters, $w2.st.ddLabel)
      Shot 'movies_filtered'
    }
  }
  $st = Get-State
  $nav = Px-Point $st.rects.navHome
  [Ui2]::Click($nav.X, $nav.Y)
  Start-Sleep -Seconds 3

  # ---- back button hit area --------------------------------------------------
  function Open-Player {
    $s = Get-State
    $hp = Px-Point $s.rects.navHome
    if ($hp) { [Ui2]::Click($hp.X, $hp.Y); Start-Sleep -Milliseconds 2000 }
    $s = Get-State
    $mp = Px-Point $s.rects.heroMore
    if (-not $mp) { return $false }
    [Ui2]::Click($mp.X, $mp.Y)
    Start-Sleep -Milliseconds 3000
    $s = Get-State
    $pp = Px-Point $s.rects.detailPlay
    if (-not $pp) { return $false }
    [Ui2]::Click($pp.X, $pp.Y)
    $w = Wait-Until { param($x) $x.playerOpen } 30 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    Start-Sleep -Milliseconds 1500
    return ($w.ms -ge 0)
  }
  function Close-Player {
    $s = Get-State
    if ($s.playerOpen) { [Ui2]::Down(0x1B); [Ui2]::Up(0x1B); Start-Sleep -Milliseconds 1200 }
    [Ui2]::Down(0x1B); [Ui2]::Up(0x1B); Start-Sleep -Milliseconds 1200
  }

  if (Open-Player) {
    $s = Get-State
    $b = $s.rects.plBack
    Say ("back button css rect {0} (x,y,w,h)" -f ($b -join ','))
    $cx = [int]($r0.L + $script:bx + [double]$b[0] + [double]$b[2] / 2)
    $cy = [int]($r0.T + $script:by + [double]$b[1] + [double]$b[3] / 2)
    $right = [int]($r0.L + $script:bx + [double]$b[0] + [double]$b[2])
    $bottom = [int]($r0.T + $script:by + [double]$b[1] + [double]$b[3])

    # control: dead centre of the button
    [Ui2]::Click($cx, $cy)
    Start-Sleep -Milliseconds 2000
    $s2 = Get-State
    Say ("click on the button centre: player still open {0}" -f $s2.playerOpen)
    Close-Player

    # a few pixels outside the round edge, still inside the top bar
    if (Open-Player) {
      $s = Get-State
      $before = Get-WinRect
      $ox = $right + 6
      [Ui2]::Click($ox, $cy)
      Start-Sleep -Milliseconds 2000
      $s2 = Get-State
      $after = Get-WinRect
      Say ("click 6 px right of the button edge at {0},{1}: player still open {2}; window {3} -> {4}" -f $ox, $cy, $s2.playerOpen, (RectStr $before), (RectStr $after))
      Close-Player
    }

    # does that same point start a window drag?
    if (Open-Player) {
      $s = Get-State
      $before = Get-WinRect
      $ox = $right + 6
      [Ui2]::Drag($ox, $cy, $ox + 40, $cy + 30)
      Start-Sleep -Milliseconds 1500
      $after = Get-WinRect
      Say ("drag started 6 px right of the button edge: window {0} -> {1} (moved {2})" -f (RectStr $before), (RectStr $after), ([Math]::Abs($after.L - $before.L) + [Math]::Abs($after.T - $before.T)))
      Shot 'after_drag_outside'
      Close-Player
    }

    # and from inside the button: no drag expected
    if (Open-Player) {
      $s = Get-State
      $before = Get-WinRect
      [Ui2]::Drag($cx, $cy, $cx + 40, $cy + 30)
      Start-Sleep -Milliseconds 1500
      $after = Get-WinRect
      Say ("drag started on the button centre: window {0} -> {1} (moved {2})" -f (RectStr $before), (RectStr $after), ([Math]::Abs($after.L - $before.L) + [Math]::Abs($after.T - $before.T)))
      Close-Player
    }
  } else { Say 'could not open the player for the back button tests' }

  # ---- hover panel detail (what the panel actually has in it) ----------------
  $s = Get-State
  $hp = Px-Point $s.rects.navHome
  if ($hp) { [Ui2]::Click($hp.X, $hp.Y); Start-Sleep -Milliseconds 2500 }
  $s = Get-State
  $card = Px-Point $s.rects.card0
  if ($card) {
    [Ui2]::MoveTo($card.X, $card.Y)
    Start-Sleep -Milliseconds 4000
    $s = Get-State
    Say ("hover panel on {0}; art background '{1}'; still background '{2}'; still class '{3}'" -f $s.phOn, $s.phArtBg, $s.phStillBg, $s.phStillClass)
    Shot 'hover_big'
  }

  Say '--- app boot marks ---'
  if (Test-Path (Join-Path $out 'marks.log')) { Get-Content (Join-Path $out 'marks.log') | ForEach-Object { Say $_ } }
  Say '--- driver timeline ---'
  if (Test-Path (Join-Path $out 'timeline.log')) { Get-Content (Join-Path $out 'timeline.log') | ForEach-Object { Say $_ } }

  Stop-Process -Id $warm.Proc.Id -Force -ErrorAction SilentlyContinue
  Stop-Process -Id $mock.Id -Force -ErrorAction SilentlyContinue
  Say 'probe2 finished'
} catch {
  Say ("PROBE2 FAILED: " + $_.Exception.Message)
  Say ($_.ScriptStackTrace)
  throw
}
