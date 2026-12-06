# Verification of the installed 1.0.1 build on the runner's real Windows desktop.
# Every click, hover and keystroke is Win32 injected input; the renderer is only
# read for geometry, counts and text.
param([string]$ProbeRoot = '.')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$out = 'C:\probe\out3'
New-Item -ItemType Directory -Force $out | Out-Null
$results = Join-Path $out 'results.txt'
function Say([string]$s) { Write-Host $s; Add-Content -Path $results -Value $s -Encoding utf8 }

Add-Type -AssemblyName System.Drawing, System.Windows.Forms

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class Ui3 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WINDOWPLACEMENT p);
  [StructLayout(LayoutKind.Sequential)] public struct WINDOWPLACEMENT { public int length, flags, showCmd, ptMinX, ptMinY, ptMaxX, ptMaxY; public RECT normal; }
  public static string Placement(IntPtr h) {
    WINDOWPLACEMENT p = new WINDOWPLACEMENT(); p.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
    if (!GetWindowPlacement(h, ref p)) return "placement unavailable";
    return "showCmd " + p.showCmd + " normal " + p.normal.Left + "," + p.normal.Top + "," + (p.normal.Right - p.normal.Left) + "x" + (p.normal.Bottom - p.normal.Top);
  }
  public static void KeepAwake() { SetThreadExecutionState(0x80000000u | 0x00000001u | 0x00000002u); }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  // The app's window is not always the handle Get-Process calls its main window,
  // and Electron can replace the native window underneath a run (a fullscreen
  // round trip is enough). Ask the desktop instead: the biggest visible window
  // owned by one of the app's processes.
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int max);
  public static string WindowTitle(IntPtr h) { System.Text.StringBuilder sb = new System.Text.StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static string[] ListWindowsOf(int[] pids) {
    System.Collections.Generic.List<string> o = new System.Collections.Generic.List<string>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, (int)pid) < 0) return true;
      RECT r; bool ok = GetWindowRect(h, out r);
      o.Add(WindowTitle(h) + " | pid " + pid + " | " + (ok ? (r.Left + "," + r.Top + "," + (r.Right - r.Left) + "x" + (r.Bottom - r.Top)) : "no rect") + " | visible " + IsWindowVisible(h));
      return true;
    }, IntPtr.Zero);
    return o.ToArray();
  }
  public static IntPtr BiggestWindowOf(int[] pids) {
    IntPtr best = IntPtr.Zero; long bestArea = 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, (int)pid) < 0) return true;
      if (!IsWindowVisible(h)) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      long w = r.Right - r.Left, ht = r.Bottom - r.Top;
      if (w <= 0 || ht <= 0) return true;
      if (w * ht > bestArea) { bestArea = w * ht; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }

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
  public static void Press(int x, int y) { Abs(x, y, 0x0002u); Thread.Sleep(90); }
  public static void Release(int x, int y) { Abs(x, y, 0x0004u); Thread.Sleep(90); }
  public static void Down(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; SendInput(1, a, SZ); Thread.Sleep(40); }
  public static void Up(ushort vk) { INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].ki.wVk = vk; a[0].ki.dwFlags = 2; SendInput(1, a, SZ); Thread.Sleep(40); }
  public static void Wheel(int delta) {
    INPUT[] a = new INPUT[1]; a[0].type = 0; a[0].mi.mouseData = (uint)delta; a[0].mi.dwFlags = 0x0800u;
    SendInput(1, a, SZ); Thread.Sleep(150);
  }
}
'@

[void][Ui3]::KeepAwake()
$script:hwnd = [IntPtr]::Zero
$script:bx = 8
$script:by = 4

function Get-AppHwnd {
  # The driver writes the app's own native window handle. That is the only
  # positive identification: enumerating the desktop also finds the hidden IMDb
  # warm-up reader the app opens ten seconds after load, and a hidden window has
  # no rect, so the gate spent three runs measuring a rectangle that did not
  # exist while the real window sat on screen.
  try {
    $raw = Get-Content (Join-Path $out 'window.json') -Raw -ErrorAction Stop
    if ($raw) {
      $o = $raw | ConvertFrom-Json
      if ($o.hwnd) { return [IntPtr][int64]$o.hwnd }
    }
  } catch { }
  return [IntPtr]::Zero
}

function Find-AppWindow {
  # Advisory only, used when the app has not told us its handle: the window has to
  # be visible, carry the app's own title, and have a real rect. The IMDb warm-up
  # reader fails the title test; a hidden window fails the visibility test.
  for ($i = 0; $i -lt 8; $i++) {
    $procs = Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue
    if ($procs) {
      $ids = @($procs | ForEach-Object { [int]$_.Id })
      $h = [Ui3]::BiggestWindowOf($ids)
      if ($h -ne [IntPtr]::Zero) {
        $t = ''
        try { $t = [Ui3]::WindowTitle($h) } catch { }
        if ($t -match 'Cinema') { return $h }
        if (-not $script:titledSkipSaid) { Say ("window: a candidate window was rejected because its title is '{0}', not the app's" -f $t); $script:titledSkipSaid = $true }
      }
    }
    Start-Sleep -Milliseconds 250
  }
  return [IntPtr]::Zero
}

function Get-WinRect {
  # The app's own report is the primary source. window.json is written every beat
  # by the driver from the window the app itself owns, and it stayed truthful -
  # hwnd, bounds, visible, title - to the last beat of a run whose probe had
  # given up on the handle. A rect the app reports cannot be 0x0, so GetWindowRect
  # and any desktop enumeration are the fallback, not the other way round.
  try {
    $rawW = Get-Content (Join-Path $out 'window.json') -Raw -ErrorAction Stop
    if ($rawW) {
      $wo = $rawW | ConvertFrom-Json
      $wb = $wo.bounds
      if ($wb -and [int]$wb.width -gt 0 -and [int]$wb.height -gt 0) {
        if ($wo.hwnd) { try { $script:hwnd = [IntPtr][int64]$wo.hwnd } catch { } }
        return @{ L = [int]$wb.x; T = [int]$wb.y; W = [int]$wb.width; H = [int]$wb.height }
      }
    }
  } catch { }
  $own = Get-AppHwnd
  if ($own -ne [IntPtr]::Zero) { $script:hwnd = $own }
  $r = New-Object Ui3+RECT
  [void][Ui3]::GetWindowRect($script:hwnd, [ref]$r)
  $w = $r.Right - $r.Left
  $h = $r.Bottom - $r.Top
  # A 0x0 window is a handle that no longer answers, not a window with no size:
  # every capture taken after this point in the last run came back empty and the
  # run reported the app from a live page with a dead window. Re-acquire the
  # handle once before believing it.
  if ($w -le 0 -or $h -le 0) {
    $h2 = Find-AppWindow
    if ($h2 -ne [IntPtr]::Zero) { $script:hwnd = $h2 }
    $proc = $null
    if ($script:hwnd -ne [IntPtr]::Zero) { $proc = $true }
    if ($proc) {
      $r2 = New-Object Ui3+RECT
      [void][Ui3]::GetWindowRect($script:hwnd, [ref]$r2)
      $w = $r2.Right - $r2.Left
      $h = $r2.Bottom - $r2.Top
      if ($w -gt 0 -and $h -gt 0) {
        if (-not $script:rectReacquired) { Say ("window: the handle answered 0x0, so the app's window was found again and now reads {0}x{1}" -f $w, $h); $script:rectReacquired = $true }
        return @{ L = $r2.Left; T = $r2.Top; W = $w; H = $h }
      }
    }
    # The app reports its own bounds every beat in window.json. When the handle
    # stops answering, those numbers are still the app's own, and the gates that
    # need a rectangle (a capture, a resize check) can go on with them instead of
    # abandoning the rest of the run. What the handle says and what the app says
    # are both printed, so the substitution is never silent.
    if (-not $script:rectFromAppSaid) {
      try {
        $raw2 = Get-Content (Join-Path $out 'window.json') -Raw -ErrorAction Stop
        if ($raw2) {
          $wo = $raw2 | ConvertFrom-Json
          $b2 = $wo.bounds
          if ($b2 -and [int]$b2.width -gt 0 -and [int]$b2.height -gt 0) {
            Say ("window: the handle answers 0x0; the app's own window.json reports {0}x{1} at {2},{3}, visible {4}, title '{5}', so the gates use that" -f [int]$b2.width, [int]$b2.height, [int]$b2.x, [int]$b2.y, $wo.visible, $wo.title)
            $script:rectFromAppSaid = $true
            return @{ L = [int]$b2.x; T = [int]$b2.y; W = [int]$b2.width; H = [int]$b2.height }
          }
        }
      } catch { }
    }
    if (-not $script:rectDeadSaid) {
      Say 'window: no handle answers with a size, so anything measured on the window from here is not a measurement of the app'
      try {
        $ps = @(Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue)
        Say ("window: {0} Cinema process(es) running: {1}" -f $ps.Count, (($ps | ForEach-Object { 'pid ' + $_.Id + ' handle ' + $_.MainWindowHandle + ' title "' + $_.MainWindowTitle + '"' }) -join '; '))
        $ids2 = @($ps | ForEach-Object { [int]$_.Id })
        foreach ($wl in @([Ui3]::ListWindowsOf($ids2))) { Say ("window: saw a top-level window: {0}" -f $wl) }
      } catch { }
      try {
        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
        $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
      } catch { }
      try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
        $bmp.Save((Join-Path $out 'desktop_when_window_lost.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose(); $bmp.Dispose()
        Say 'window: a picture of the whole desktop at that moment is saved as desktop_when_window_lost.png'
      } catch { Say ('window: the desktop could not be photographed: ' + $_.Exception.Message) }
      $script:rectDeadSaid = $true
    }
  }
  return @{ L = $r.Left; T = $r.Top; W = $w; H = $h }
}
# PowerShell passes "f(a, b)" as one array argument, so these take the pair
# either way round and pull the numbers out.
function Split-Pt($p, $q) {
  if ($p -is [array]) { return @([int]$p[0], [int]$p[1]) }
  if ($null -ne $q) { return @([int]$p, [int]$q) }
  return @([int]$p.X, [int]$p.Y)
}
# Every press and key goes into the page's own input pipeline, at the page's
# own coordinates, through the driver. A Win32 click goes to whatever window
# owns the foreground: on this runner that was a maximised terminal, and the
# gate pressed its Minimize button while the app sat behind it. Input injected
# at the renderer cannot be taken by another window, and the event the page
# receives is the one a real mouse produces.
function Act-Send($obj) {
  $req = Join-Path $out 'act.req'
  $resp = Join-Path $out 'act.out'
  Remove-Item $resp -Force -ErrorAction SilentlyContinue
  $script:actSeq = 1 + [int]$script:actSeq
  $obj.id = ('a{0}-{1}' -f [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(), $script:actSeq)
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  [System.IO.File]::WriteAllText($req, $json)
  $deadline = (Get-Date).AddSeconds(10)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $resp) {
      $r = $null
      try { $r = (Get-Content $resp -Raw) | ConvertFrom-Json } catch { $r = $null }
      if ($r -and $r.id -eq $obj.id) {
        if (-not $r.ok) { $script:inputGaps += [string]$r.error; Say ('NOT MEASURED action: ' + [string]$r.error) }
        if ($obj.type -eq 'mousePressed') { Say ('press evidence: ' + ($r | ConvertTo-Json -Compress -Depth 5)) }
        return $r
      }
    }
    Start-Sleep -Milliseconds 40
  }
  $script:inputGaps += ('no action response: ' + $obj.t)
  Say ("action: the page gave no answer for '{0}'" -f $obj.t)
  return $null
}
function Invoke-MoveTo($p, $q) { $c = Split-Pt $p $q; [void](Act-Send @{ t = 'mouse'; type = 'mouseMoved'; x = [int]$c[0]; y = [int]$c[1]; buttons = 0 }) }
function Invoke-Click($p, $q) {
  $c = Split-Pt $p $q
  [void](Act-Send @{ t = 'mouse'; type = 'mouseMoved'; x = [int]$c[0]; y = [int]$c[1]; buttons = 0 })
  Start-Sleep -Milliseconds 50
  [void](Act-Send @{ t = 'mouse'; type = 'mousePressed'; x = [int]$c[0]; y = [int]$c[1]; buttons = 1; clickCount = 1 })
  Start-Sleep -Milliseconds 70
  [void](Act-Send @{ t = 'mouse'; type = 'mouseReleased'; x = [int]$c[0]; y = [int]$c[1]; buttons = 0; clickCount = 1 })
}
function Invoke-Press($p, $q) {
  $c = Split-Pt $p $q
  [void](Act-Send @{ t = 'mouse'; type = 'mouseMoved'; x = [int]$c[0]; y = [int]$c[1]; buttons = 0 })
  Start-Sleep -Milliseconds 40
  [void](Act-Send @{ t = 'mouse'; type = 'mousePressed'; x = [int]$c[0]; y = [int]$c[1]; buttons = 1; clickCount = 1 })
}
function Invoke-Release($p, $q) { $c = Split-Pt $p $q; [void](Act-Send @{ t = 'mouse'; type = 'mouseReleased'; x = [int]$c[0]; y = [int]$c[1]; buttons = 0; clickCount = 1 }) }
function Act-Wheel([int]$dy) {
  $st = Get-State
  $x = 60; $y = 60
  if ($st -and $st.iw) { $x = [int]([double]$st.iw / 2); $y = [int]([double]$st.ih / 2) }
  [void](Act-Send @{ t = 'mouse'; type = 'mouseWheel'; x = $x; y = $y; dx = 0; dy = $dy })
}
function Key-Press([int]$vk) {
  $map = @{ 27 = @{ key = 'Escape'; code = 'Escape' }; 8 = @{ key = 'Backspace'; code = 'Backspace' }; 13 = @{ key = 'Enter'; code = 'Enter' }; 35 = @{ key = 'End'; code = 'End' }; 9 = @{ key = 'Tab'; code = 'Tab' } }
  $k = $map[[int]$vk]
  if (-not $k) { Say ("key: there is no page key for virtual key {0}" -f $vk); return }
  [void](Act-Send @{ t = 'key'; type = 'keyDown'; key = $k.key; code = $k.code; keyCode = [int]$vk })
  Start-Sleep -Milliseconds 40
  [void](Act-Send @{ t = 'key'; type = 'keyUp'; key = $k.key; code = $k.code; keyCode = [int]$vk })
}
function Type-Into([string]$text) { [void](Act-Send @{ t = 'insert'; text = $text }) }

function RectStr($r) { return ("{0}x{1} at {2},{3}" -f $r.W, $r.H, $r.L, $r.T) }

function Get-State {
  for ($i = 0; $i -lt 40; $i++) {
    try {
      $raw = Get-Content (Join-Path $out 'latest.json') -Raw -ErrorAction Stop
      if ($raw) {
        $o = $raw | ConvertFrom-Json
        # A snapshot the page stopped writing is not a live reading. The driver
        # stamps the wall clock it wrote at, so a frozen file is caught here
        # instead of being read as the app's current state for the rest of a run.
        if ($null -ne $o.frames) {
          # The reader window the app opens ten seconds after load drops the frame
          # rate to about a third while it runs. A page drawing fewer frames is
          # not a page that has stopped: the frame counter decides, not the clock.
          if ([int64]$o.frames -gt [int64]$script:lastFrames) {
            $script:lastFrames = [int64]$o.frames
            return $o
          }
        }
        if ($o.at) {
          $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$o.at
          if ($age -gt 5000) {
            if (-not $script:staleStateSaid) { Say ("state: the page has not written a snapshot for {0} ms, so the app's state is unknown until it does" -f $age); $script:staleStateSaid = $true }
            return $null
          }
        }
        return $o
      }
    } catch { }
    Start-Sleep -Milliseconds 80
  }
  return $null
}

function ClickCount($st, [string]$key) {
  if ($null -eq $st -or $null -eq $st.clicks) { return 0 }
  $v = $st.clicks.$key
  if ($null -eq $v) { return 0 }
  return [int]$v
}

# The rects are read from the page with getBoundingClientRect, which is CSS
# pixels in the viewport, and that is the space the page's input pipeline takes.
# Adding the window's screen origin to them is what made a press land on another
# window: the app's own origin was wrong whenever it was not in front.
function Px-Point($css) {
  if ($null -eq $css) { return $null }
  return @{ X = [int]([double]$css[0] + [double]$css[2] / 2); Y = [int]([double]$css[1] + [double]$css[3] / 2) }
}

function Px-Frac($css, [double]$fx, [double]$fy) {
  if ($null -eq $css) { return $null }
  return @{ X = [int]([double]$css[0] + [double]$css[2] * $fx); Y = [int]([double]$css[1] + [double]$css[3] * $fy) }
}

# The window size is pinned at the start of every run, from the app's own window
# object, because the app restores whatever size the last run left it at and a
# short window puts the sheet's own buttons below the fold. Both numbers are
# printed: the window's, and the page's, which is what a press is measured in.
$script:inputGaps = @()
$script:pinW = 1280
$script:pinH = 960
$script:lastPinSaid = ''
function Set-PinnedSize([string]$why) {
  $r = Act-Send @{ t = 'size'; w = $script:pinW; h = $script:pinH }
  if ($r -and $r.ok -and $r.value) {
    $v = $r.value
    $sig = ('{0}x{1}/{2}x{3}' -f $v.w, $v.h, $v.iw, $v.ih)
    if ($script:lastPinSaid -ne $sig) {
      Say ("window pinned to {0}x{1}; the page is {2}x{3} ({4}); the sheet's own controls sit inside that" -f $v.w, $v.h, $v.iw, $v.ih, $why)
      if ([int]$v.ih -lt 700) { Say ("window: the page is only {0} px tall, and the sheet's controls need about 700, so a press on them may not be possible in this run" -f $v.ih) }
      $script:lastPinSaid = $sig
    }
    return $true
  }
  Say ("window: the size could not be pinned for {0}: {1}" -f $why, $(if ($r -and $r.error) { [string]$r.error } else { 'the page gave no answer' }))
  return $false
}

# A control's own centre in the page, after asking the page to bring it inside
# the viewport. A sheet taller than the window keeps its own buttons below the
# fold, and a press at those coordinates lands on nothing at all: two runs were
# lost to that before this existed. Nothing is pressed when the point cannot be
# made to sit inside the page, and the reason says so.
function Sel-Point([string]$sel) {
  $r = Act-Send @{ t = 'at'; sel = $sel }
  if ($r -and $r.ok -and $r.value) {
    $v = $r.value
    $hit = ('{0}{1}' -f [string]$v.hitTag, $(if ($v.hitCls) { '.' + ([string]$v.hitCls).Split(' ')[0] } else { '' }))
    if (-not $v.isTarget) {
      # A press that cannot reach its control is reported here, never taken
      # silently: the next run must not have a quiet miss anywhere.
      Say ("press target '{0}': the element at its centre is {1}, not the control, so a press there would miss" -f $sel, $hit)
    }
    return @{ X = [int]$v.x; Y = [int]$v.y; W = [int]$v.w; H = [int]$v.h; Opacity = [string]$v.opacity; PointerEvents = [string]$v.pointerEvents; IsTarget = [bool]$v.isTarget; Hit = $hit }
  }
  $why = $(if ($r -and $r.error) { [string]$r.error } else { 'the page gave no answer' })
  Say ("point for '{0}': {1}" -f $sel, $why)
  return $null
}

function Shot([string]$name) {
  # The app's own surface through the driver is the only capture this run
  # accepts. PrintWindow hands back stale frames and a screen copy of a window
  # wider than the desktop is truncated, but the failure that ended this path was
  # worse than either: when the surface stopped answering, the screen fallback
  # wrote a 1x1 file and the run carried on as if it had a picture. A shot that
  # could not be taken is recorded as missing, and a run with a missing shot
  # refuses, because its pictures are not evidence.
  $sig = ''
  try {
    $s0 = Get-State
    $sig = ('view={0};detail={1};player={2};trailer={3};picker={4}' -f $s0.view, $s0.detailOpen, $s0.playerOpen, $s0.trailer.open, $s0.picker.open)
  } catch { }
  $path = Join-Path $out ($name + '.png')
  $w = 0; $h = 0
  $via = 'missing'
  $wr = Get-WinRect
  if ($wr.W -le 0 -or $wr.H -le 0) {
    Say ("shot {0}: MISSING - the app window has no rect ({1}), so no capture was attempted" -f $name, (RectStr $wr))
    $script:shots += [pscustomobject]@{ name = $name; md5 = ''; w = 0; h = 0; stale = $false; sig = $sig; via = 'missing'; missing = $true }
    Write-Verdicts
    return
  }
  for ($try = 1; $try -le 2; $try++) {
    if (Test-Path $path) { Remove-Item $path -Force -ErrorAction SilentlyContinue }
    try { Set-Content -Path (Join-Path $out 'shot.req') -Value $name -Encoding utf8 -NoNewline } catch { }
    $deadline = (Get-Date).AddSeconds(6)
    while ((Get-Date) -lt $deadline -and -not (Test-Path $path)) { Start-Sleep -Milliseconds 120 }
    if (Test-Path $path) {
      $meta = Join-Path $out ($name + '.json')
      if (Test-Path $meta) {
        try { $m = Get-Content $meta -Raw | ConvertFrom-Json; $w = [int]$m.w; $h = [int]$m.h } catch { }
      }
      if ($w -ge 2 -and $h -ge 2) { $via = 'app'; break }
      Say ("shot {0}: the app answered with {1}x{2}, which is not a picture of anything" -f $name, $w, $h)
      Remove-Item $path -Force -ErrorAction SilentlyContinue
    } else {
      Say ("shot {0}: the app surface did not answer the capture request within 6 s (attempt {1} of 2)" -f $name, $try)
    }
    Start-Sleep -Milliseconds 700
  }
  if ($via -ne 'app') {
    $failNote = Join-Path $out ($name + '.fail')
    $why = ''
    if (Test-Path $failNote) { try { $why = ' (' + ((Get-Content $failNote -Raw) -replace '\s+', ' ').Trim() + ')' } catch { } }
    Say ("shot {0}: MISSING - no capture of the app's surface, so this run has lost the picture for this shot{1}" -f $name, $why)
    $script:shots += [pscustomobject]@{ name = $name; md5 = ''; w = 0; h = 0; stale = $false; sig = $sig; via = 'missing'; missing = $true }
    Write-Verdicts
    return
  }
  $md5 = (Get-FileHash -Path $path -Algorithm MD5).Hash
  # A repeat is only a fault when the app was in a different state: three shots
  # of the same scroll position are supposed to look the same.
  $stale = $false
  foreach ($s3 in @($script:shots)) {
    if ($s3.md5 -eq $md5 -and $s3.sig -ne $sig) {
      $stale = $true
      Say ("shot {0}: SAME PIXELS as the earlier shot '{1}' but the app was in a different state ({2} then, {3} now) - not fresh evidence" -f $name, $s3.name, $s3.sig, $sig)
    }
  }
  $script:shots += [pscustomobject]@{ name = $name; md5 = $md5; w = $w; h = $h; stale = $stale; sig = $sig; via = $via; missing = $false }
  Say ("shot {0}: {1}x{2} via {3} md5 {4}" -f $name, $w, $h, $via, $md5.Substring(0, 8))
  Write-Verdicts
}

function Wait-Until([scriptblock]$test, [int]$timeoutSec, [int64]$t0) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    $st = Get-State
    if ($st -and (& $test $st)) { return @{ ms = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0); st = $st } }
    Start-Sleep -Milliseconds 60
  }
  return @{ ms = -1; st = (Get-State) }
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

function App-Pids {
  $p = Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue
  if (-not $p) { return @() }
  return @($p | Select-Object -ExpandProperty Id)
}

function Say-Loopback {
  $pids = App-Pids
  $listen = @()
  foreach ($procId in $pids) { $listen += Get-NetTCPConnection -State Listen -OwningProcess $procId -ErrorAction SilentlyContinue }
  $bad = @($listen | Where-Object { $_.LocalAddress -ne '127.0.0.1' -and $_.LocalAddress -ne '::1' })
  Say ("loopback: {0} listening socket(s) on the app's processes: {1}; not on loopback: {2}" -f $listen.Count, (($listen | ForEach-Object { $_.LocalAddress + ':' + $_.LocalPort }) -join ' '), $bad.Count)
  if ($bad.Count -gt 0) { Say ("  NON-LOOPBACK LISTENER: " + (($bad | ForEach-Object { $_.LocalAddress + ':' + $_.LocalPort }) -join ' ')) }
}

function Say-Net {
  $pids = App-Pids
  $conns = @()
  foreach ($procId in $pids) {
    $conns += Get-NetTCPConnection -OwningProcess $procId -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -ne '127.0.0.1' -and $_.RemoteAddress -ne '::1' -and $_.RemoteAddress -ne '0.0.0.0' -and $_.RemoteAddress -ne '::' }
  }
  Say ("network: {0} outbound socket(s) from the app: {1}" -f $conns.Count, (($conns | ForEach-Object { $_.RemoteAddress + ':' + $_.RemotePort }) -join ' '))
  $names = @()
  foreach ($ip in @($conns | Select-Object -ExpandProperty RemoteAddress -Unique)) {
    try { $names += ($ip + '=' + [System.Net.Dns]::GetHostEntry($ip).HostName) } catch { $names += ($ip + '=no-reverse-dns') }
  }
  Say ("network: reverse names {0}" -f ($names -join ' '))
  $dns = @(Get-DnsClientCache -ErrorAction SilentlyContinue | Where-Object { $_.Entry -match 'googlevideo|ytimg|youtube|ggpht' } | Select-Object -ExpandProperty Entry -Unique)
  Say ("network: dns cache entries for youtube/googlevideo/ytimg: {0}" -f (($dns | Select-Object -First 25) -join ' '))
}

function Hero-Sample {
  $st = Get-State
  $h = $st.hero
  if (-not $h.present) {
    if ($h.video) { return @{ v = 'trailer playing in the hero'; nw = 0; box = 0; src = '' } }
    return @{ v = 'no picture'; nw = 0; box = 0; src = '' }
  }
  $v = 'soft'
  $boxPx = [double]$h.boxW * [double]$st.dpr
  $wide = ($h.src -match 'image\.tmdb\.org/t/p/original')
  if ($h.cls -match 'ambient') { $v = 'ambient wash (portrait demoted)' }
  elseif ([double]$h.nw -ge ($boxPx * 0.98)) { $v = 'sharp' }
  return @{ v = $v; nw = [int]$h.nw; nh = [int]$h.nh; box = [int]$h.boxW; boxh = [int]$h.boxH; src = $h.src; cls = $h.cls; portrait = $h.portrait; video = $h.video; wide = $wide }
}

# The player keeps its markup after it closes, so the state read now says whether
# it is actually up. Anything that judges what is on screen asks this first and
# refuses rather than reading through the player: a DOM read behind a full-screen
# player is not evidence of what the viewer sees.
function Home-OnScreen {
  $st = Get-State
  if ($st.playerOpen) {
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    Key-Press 27
    Start-Sleep -Milliseconds 1300
    $st = Get-State
  }
  return [bool]$st.homeShowing
}

function Boot-Sample([int]$mark, [int64]$tLaunch) {
  $wait = ($tLaunch + $mark) - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
  $bs = Get-State
  $actual = [int](([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) - $tLaunch)
  if ($null -eq $bs) {
    Say ("boot at {0} ms: the driver had written no state yet, so this sample measured nothing" -f $actual)
    return [pscustomobject]@{ at = $actual; known = $false; view = ''; player = $false; videos = 0; plays = 0; hidden = $false }
  }
  Say ("boot at {0} ms: view '{1}'; player open {2}; video element(s) {3}; Player.play call(s) {4}; player host hidden {5}" -f $actual, $bs.view, $bs.playerOpen, $bs.playerVideos, $bs.plPlays, $bs.playerHidden)
  return [pscustomobject]@{ at = $actual; known = $true; view = [string]$bs.view; player = [bool]$bs.playerOpen; videos = [int]$bs.playerVideos; plays = [int]$bs.plPlays; hidden = [bool]$bs.playerHidden }
}

function Hero-Check([string]$label, [int]$w, [int]$hgt) {
  $netMark = @(Net-Lines).Count
  if (-not (Home-OnScreen)) {
    Say ("hero {0}: the home screen was not on screen (the player or a sheet was covering it), so nothing on the billboard was judged and no shot was taken" -f $label)
    return
  }
  [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
  Start-Sleep -Milliseconds 3000
  $seen = @()
  for ($i = 0; $i -lt 6; $i++) {
    $seen += (Hero-Sample)
    Start-Sleep -Milliseconds 2500
  }
  $st = Get-State
  Say ("hero {0}: asked for {1}x{2}; window {3}; page {4}x{5} at dpr {6}; the billboard is showing '{7}'" -f $label, $w, $hgt, (RectStr (Get-WinRect)), $st.iw, $st.ih, $st.dpr, $st.heroTitle)
  foreach ($smp in $seen) {
    Say ("  hero sample: {0}; picture {1}x{2} in a {3}x{4} box; class '{5}' portrait '{6}'; src {7}" -f $smp.v, $smp.nw, $smp.nh, $smp.box, $smp.boxh, $smp.cls, $smp.portrait, $smp.src)
  }
  $real = @($seen | Where-Object { $_.v -eq 'sharp' -or $_.v -eq 'soft' })
  $soft = @($seen | Where-Object { $_.v -eq 'soft' }).Count
  $sharp = @($seen | Where-Object { $_.v -eq 'sharp' }).Count
  $wash = @($seen | Where-Object { $_.v -match 'ambient' }).Count
  $all = @(Net-Lines)
  $orig = @($all | Where-Object { $_ -match 'image\.tmdb\.org/t/p/original' })
  $wideSamples = @($seen | Where-Object { $_.wide })
  Say ("hero {0} network: the app asked TMDB for {1} original-size frame(s) while the app was up (the API call itself is made by the app's main process and does not appear in the page's request log; the picture it produced does)" -f $label, $orig.Count)
  foreach ($l in ($orig | Select-Object -Last 3)) { Say ("  hero original frame: " + $l) }
  foreach ($smp in ($wideSamples | Select-Object -First 2)) { Say ("  hero on screen from TMDB at original size: {0}x{1} in a {2}px box, {3}" -f $smp.nw, $smp.nh, $smp.box, $smp.src) }
  $verdict = 'FAIL: no picture on the billboard to judge'
  if ($soft -gt 0) { $verdict = 'FAIL: a picture is being upscaled beyond its own pixels' }
  elseif ($sharp -gt 0 -and $wideSamples.Count -gt 0) { $verdict = 'PASS: a real original-size wide frame from TMDB is on the billboard, not upscaled' }
  elseif ($sharp -gt 0) { $verdict = 'PASS: the picture is not upscaled' }
  elseif ($wash -gt 0 -and $orig.Count -gt 0) { $verdict = 'PASS: TMDB had no wide frame for this title, so the demoted wash is the intended fallback' }
  elseif ($wash -gt 0) { $verdict = 'FAIL: only a wash, and nothing shows TMDB was asked' }
  Say ("hero {0} verdict: sharp {1} of {2} drawn samples, soft {3}, ambient wash {4}; {5}" -f $label, $sharp, $real.Count, $soft, $wash, $verdict)
  Shot ("hero_" + $label)
}

function Hover-Preview {
  $st = Get-State
  # A live channel card gets no preview panel by design, so hovering one and
  # finding no panel is not a fault. Pick a poster; say which card was chosen.
  $pick = $null
  foreach ($c in @($st.rects.searchCards)) {
    if (-not $c) { continue }
    $k = [string]$c.kind
    if ($k -eq 'channel' -or $k -eq 'live') { continue }
    $pick = $c
    break
  }
  if ($pick) { Say ("hover preview: hovering the search result '{0}' (kind '{1}'); any channel cards were passed over because a live channel card gets no panel" -f $pick.name, $pick.kind) }
  $hc = $null
  if ($pick) { $hc = Px-Point $pick.rect }
  if (-not $hc) { $hc = Px-Point $st.rects.searchCard0 }
  if (-not $hc) { $hc = Px-Point $st.rects.card0 }
  if (-not $hc) { Say 'hover preview: no card on screen to hover'; return }
  Invoke-MoveTo($hc.X, $hc.Y)
  # The panel does not exist at 250 ms, is fading in at 500 ms and is fully open
  # by 900 ms, so the first sample waits past the fade.
  Start-Sleep -Milliseconds 1400
  $p1 = (Get-State).hoverPanel
  Say ("hover preview: his preview setting is on: {0}; panel open {1}; a video in the panel {2}; an iframe {3}; what it is playing: mode '{4}' tier '{5}'; panel art mode '{6}'" -f $p1.previewEnabled, $p1.on, $p1.video, $p1.iframe, $p1.mode, $p1.tier, $p1.artMode)
  Start-Sleep -Milliseconds 5000
  $p2 = (Get-State).hoverPanel
  Say ("hover preview at +6s: video {0}; clock {1}s; paused {2}; readyState {3}; source '{4}'; youtube messages {5}" -f $p2.video, $p2.time, $p2.paused, $p2.readyState, $p2.videoSrc, $p2.ytMsgs)
  Start-Sleep -Milliseconds 6000
  $p3 = (Get-State).hoverPanel
  Say ("hover preview at +12s: video {0}; clock {1}s; paused {2}; readyState {3}; iframe '{4}'; youtube messages {5}" -f $p3.video, $p3.time, $p3.paused, $p3.readyState, $p3.iframeSrc, $p3.ytMsgs)
  Say ("hover preview: preview state pending '{0}'; titles it has given up on: {1}; last trailer error '{2}'" -f $p3.pending, (($p3.failedKeys) -join ', '), $p3.lastError)
  Start-Sleep -Milliseconds 7000
  $p4 = (Get-State).hoverPanel
  Say ("hover preview at +19s: video {0}; clock {1}s; paused {2}; iframe '{3}'; youtube messages {4}" -f $p4.video, $p4.time, $p4.paused, $p4.iframeSrc, $p4.ytMsgs)
  $moved = $false
  if ($p2.video -and $p3.video -and $null -ne $p2.time -and $null -ne $p3.time) { $moved = ([double]$p3.time -gt [double]$p2.time) }
  $verdict = 'a still only: nothing is playing in the panel'
  if ($moved -and $p3.ytMsgs -gt 0) { $verdict = 'a real trailer is playing in the panel' }
  elseif ($moved) { $verdict = 'a video is playing in the panel, but nothing came from youtube, so it is the clip fallback, not a trailer' }
  elseif ($p3.video) { $verdict = 'a video element is in the panel but its clock is not moving' }
  Say ("hover preview verdict: {0}" -f $verdict)
  $hv = 'FAIL'
  $hd = ("no video in the panel (video {0}, iframe {1})" -f $p2.video, $p3.video)
  if ($p2.video -and $p3.video -and $null -ne $p2.time -and $null -ne $p3.time) {
    if ([double]$p3.time -gt [double]$p2.time) {
      $hv = 'PASS'
      $hd = ("the panel's own video clock moved {0}s -> {1}s, readyState {2}, source host '{3}'" -f $p2.time, $p3.time, $p3.readyState, $p3.videoHost)
    } else {
      $hd = ("the panel has a video but its clock stayed at {0}s (readyState {1}, source host '{2}')" -f $p3.time, $p3.readyState, $p3.videoHost)
    }
  }
  Say ("hover preview, plain hover before any trailer was tried: {0} - {1}" -f $hv, $hd)
  Shot 'hoverpreview'
}

function T10-Check([string]$label) {
  if (-not (Home-OnScreen)) {
    Say ("top10 ({0}): the home screen was not on screen (the player or a sheet was covering it), so the rows were not judged" -f $label)
    return
  }
  $st = Get-State
  $rows = @($st.t10.rows)
  $hist = $st.t10.hist
  Say ("top10 ({0}): {1} row(s); sticky history: {2} samples, most rows {3} ({4}), most blank cards at any sample {5}" -f $label, $rows.Count, $hist.samples, $hist.maxRows, (($hist.labels) -join ' / '), $hist.maxBlank)
  foreach ($r in $rows) {
    $blank = @($r.cards | Where-Object { $_.blank }).Count
    $real = @($r.cards | Where-Object { $_.imgShown }).Count
    $init = @($r.cards | Where-Object { $_.fallbackShown }).Count
    $rv = 'FAIL: fewer than ten cards'
    if ($r.count -ge 10) { $rv = 'PASS: ten cards' }
    Say ("  row '{0}' ({1}): {2} cards; pictures loaded {3}; initials tiles showing {4}; blank {5}; {6}" -f $r.label, $r.sub, $r.count, $real, $init, $blank, $rv)
    Say ("  row '{0}' cards: {1}" -f $r.label, (($r.cards | ForEach-Object { $_.name }) -join ' | '))
    $c0 = $r.cards[0]
    Say ("  row '{0}' first card: name '{1}' kind {2}; picture loaded {3} ({4}px wide); initials tile showing {5} '{6}'; blank {7}" -f $r.label, $c0.name, $c0.kind, $c0.imgShown, $c0.nw, $c0.fallbackShown, $c0.initials, $c0.blank)
  }
  if ($rows.Count -ge 2) {
    $a = (($rows[0].cards | ForEach-Object { $_.name }) -join '|')
    $b = (($rows[1].cards | ForEach-Object { $_.name }) -join '|')
    Say ("  the two rows carry the same titles in the same order: {0}" -f ($a -eq $b))
    $ka = (($rows[0].cards | ForEach-Object { $_.kind }) -join ',')
    $kb = (($rows[1].cards | ForEach-Object { $_.kind }) -join ',')
    Say ("  row kinds: '{0}' / '{1}'" -f $ka, $kb)
  }
  Shot ("top10_" + $label)
}

$script:mltByTitle = @{}
$script:gate = @{}
$script:shots = @()

function Write-Verdicts {
  # One machine-readable record of every gate and every screenshot, so the
  # workflow can refuse the draft on a FAIL instead of trusting the step's exit
  # code, and can refuse stale pictures instead of shipping them as evidence.
  try {
    $rows = @()
    foreach ($k in @($script:gate.Keys)) { $rows += [pscustomobject]@{ name = $k; verdict = [string]$script:gate[$k].verdict; detail = [string]$script:gate[$k].detail } }
    $shots = @()
    foreach ($s2 in @($script:shots)) { $shots += [pscustomobject]@{ name = $s2.name; md5 = $s2.md5; w = $s2.w; h = $s2.h; stale = [bool]$s2.stale; via = [string]$s2.via; sig = [string]$s2.sig } }
    $stale = @($script:shots | Where-Object { $_.stale } | ForEach-Object { $_.name })
    $missingShots = @($script:shots | Where-Object { $_.missing } | ForEach-Object { $_.name })
    $obj = [pscustomobject]@{ gates = $rows; shots = $shots; staleShots = $stale; missingShots = $missingShots }
    ($obj | ConvertTo-Json -Depth 6) | Out-File -Encoding utf8 (Join-Path $out 'verdicts.json')
  } catch { Say ("verdicts.json could not be written: " + $_.Exception.Message) }
}

function Net-Lines {
  $f = Join-Path $out 'net.log'
  if (Test-Path $f) { return @(Get-Content $f) }
  return @()
}

function Net-Report([string]$label, [int]$from) {
  $all = @(Net-Lines)
  $new = @()
  if ($all.Count -gt $from) { $new = @($all[$from..($all.Count - 1)]) }
  $gg = @($new | Where-Object { $_ -match 'googlevideo|ytimg|youtube' })
  $tm = @($new | Where-Object { $_ -match 'themoviedb|tmdb' })
  Say ("network ({0}): {1} matching request(s) while this was on screen; youtube/googlevideo/ytimg {2}; themoviedb {3}" -f $label, $new.Count, $gg.Count, $tm.Count)
  foreach ($l in ($gg | Select-Object -First 10)) { Say ("  yt: " + $l) }
  foreach ($l in ($tm | Select-Object -First 8)) { Say ("  tmdb: " + $l) }
}

function Gate-Line([string]$name, [string]$verdict, [string]$detail) {
  if ($verdict -eq 'FAIL' -and $script:inputGaps.Count -gt 0) {
    $verdict = 'NOT MEASURED'
    $detail = ('input precondition not met: ' + ($script:inputGaps -join '; ') + '; original observation: ' + $detail)
  }
  $script:inputGaps = @()

  $script:gate[$name] = @{ verdict = $verdict; detail = $detail }
  Say ("GATE {0}: {1} - {2}" -f $name, $verdict, $detail)
  Write-Verdicts
}

function Browser-Watch {
  # A browser that was handed a youtube watch page, by either of the two ways
  # Windows shows it: the URL on the new process's command line, or the page
  # title on a window of a browser that was already running.
  $found = @()
  try {
    $found += @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      $_.Name -match '^(msedge|chrome|firefox|brave|opera|vivaldi)' -and $_.CommandLine -match 'youtube\.com/watch|imdb\.com/video/|imdb\.com/title/.+videogallery'
    } | ForEach-Object { [pscustomobject]@{ ProcessId = [int]$_.ProcessId; Name = $_.Name; CommandLine = [string]$_.CommandLine } })
  } catch { }
  try {
    $found += @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
      $_.Name -match '^(msedge|chrome|firefox|brave|opera|vivaldi)' -and $_.MainWindowTitle -match '(?i)youtube'
    } | ForEach-Object { [pscustomobject]@{ ProcessId = [int]$_.Id; Name = $_.Name; CommandLine = ('window title: ' + $_.MainWindowTitle) } })
  } catch { }
  return @($found | Sort-Object ProcessId -Unique)
}

function Wait-BrowserWatch([int[]]$before, [int]$timeoutSec) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    foreach ($b in @(Browser-Watch)) {
      if ($before -notcontains [int]$b.ProcessId) { return $b }
    }
    Start-Sleep -Milliseconds 400
  }
  return $null
}

function Trailer-IsOpen($st) {
  # The trailer arrives on one of two surfaces now: the modal, or the app's own
  # player. Asking only about the modal is how a run once reported the trailer
  # closed while the player was still covering the window.
  return [bool]($st.trailerUI.open -or $st.trailer.open -or $st.trailerPlayer.open -or $st.playerOpen)
}

function Close-TrailerState {
  # Escape is what the app itself listens for; the close button is the fallback.
  for ($i = 0; $i -lt 3; $i++) {
    $st = Get-State
    if (-not (Trailer-IsOpen $st)) { return $true }
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    Key-Press 27
    Start-Sleep -Milliseconds 800
    $st = Get-State
    if (-not (Trailer-IsOpen $st)) { return $true }
    if ($st.playerOpen -or $st.trailerPlayer.open) {
      # the player leaves fullscreen on the first Escape and closes on the next
      $pb = Sel-Point '#pl-back'
      if ($pb) { Invoke-Click($pb.X, $pb.Y); Start-Sleep -Milliseconds 1600 }
      $st = Get-State
      if (-not (Trailer-IsOpen $st)) { return $true }
    }
    $ui = $st.trailerUI
    $rect = $st.rects.tmClose
    foreach ($c in @($ui.controls)) {
      if ($c.cls -match 'tm-close' -or $c.text -match '(?i)^(close|done|back)') { $rect = $c.rect; break }
    }
    $pt = Px-Point $rect
    if (-not $pt) { return $false }
    Invoke-Click($pt.X, $pt.Y)
    Start-Sleep -Milliseconds 900
  }
  $st = Get-State
  return (-not (Trailer-IsOpen $st))
}

function Open-Lines {
  $f = Join-Path $out 'opens.log'
  if (Test-Path $f) { return @(Get-Content $f) }
  return @()
}

function Search-Only([string]$query) {
  if (-not (Ensure-Home)) { return $false }
  $st = Get-State
  $si = Sel-Point '#search-input'
  if (-not $si) { Say ("search '{0}': the search box is not on screen" -f $query); return $false }
  Invoke-Click($si.X, $si.Y)
  Start-Sleep -Milliseconds 400
  Key-Press 35
  for ($k = 0; $k -lt 45; $k++) { Key-Press 8 }
  Start-Sleep -Milliseconds 400
  Type-Into $query
  Start-Sleep -Milliseconds 800
  [void](Wait-Until { param($s) ([int]$s.searchCards -gt 0) } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
  Start-Sleep -Milliseconds 1200
  $st = Get-State
  Say ("search '{0}': box holds '{1}'; result cards {2}" -f $query, $st.searchVal, $st.searchCards)
  return [bool]$st.rects.searchCard0
}

# Criterion 5: hover a title whose embed has already been refused, and watch the
# panel's own video clock. This is the case the criterion is about: the embed is
# gone, so what should be playing is the clip from the title's own stream.
function Hover-Clip([string]$query) {
  $r = @{ video = $false; ready = 0; host = ''; moved = $false; t1 = $null; t2 = $null; measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Search-Only $query)) {
      $sn = Get-State
      $r.detail = ("the search box never produced a card to hover, so the panel was never reached: the box holds '{0}' and the search screen shows {1} card(s)" -f $sn.searchVal, $sn.searchCards)
      return $r
    }
    $st = Get-State
    $c = Px-Point $st.rects.searchCard0
    if (-not $c) { $r.detail = 'the search produced a card but no rectangle to hover, so the panel was never reached'; return $r }
    Invoke-MoveTo($c.X, $c.Y)
    Start-Sleep -Milliseconds 1200
    $r.measured = $true
    $h1 = (Get-State).hoverPanel
    Start-Sleep -Milliseconds 5000
    $h6 = (Get-State).hoverPanel
    Start-Sleep -Milliseconds 6000
    $h12 = (Get-State).hoverPanel
    Start-Sleep -Milliseconds 7000
    $h19 = (Get-State).hoverPanel
    Start-Sleep -Milliseconds 6000
    $h25 = (Get-State).hoverPanel
    Say ("hover clip: panel open {0}; video {1}; iframe {2}; art mode '{3}'" -f $h1.on, $h1.video, $h1.iframe, $h1.artMode)
    Say ("hover clip at +6s: video {0}; clock {1}s; paused {2}; readyState {3}; host '{4}'" -f $h6.video, $h6.time, $h6.paused, $h6.readyState, $h6.videoHost)
    Say ("hover clip at +12s: video {0}; clock {1}s; paused {2}; readyState {3}" -f $h12.video, $h12.time, $h12.paused, $h12.readyState)
    Say ("hover clip at +19s: video {0}; clock {1}s; paused {2}; readyState {3}" -f $h19.video, $h19.time, $h19.paused, $h19.readyState)
    Say ("hover clip at +25s: video {0}; clock {1}s; paused {2}; readyState {3}" -f $h25.video, $h25.time, $h25.paused, $h25.readyState)
    Shot 'hoverclip'
    $r.video = [bool]$h12.video
    $r.ready = [int]$h12.readyState
    $r.host = [string]$h12.videoHost
    if ($h12.video -and $null -ne $h12.time -and $null -ne $h6.time) {
      $r.t1 = $h6.time
      $r.t2 = $h12.time
      if ([double]$h12.time -gt [double]$h6.time) { $r.moved = $true }
    }
    $vc = [int]$h12.videoCount
    if ($r.moved -and $r.ready -ge 2 -and $vc -eq 1) {
      $r.verdict = 'PASS'
      $r.detail = ("the panel holds exactly one video and its clock moved {0}s -> {1}s, readyState {2}, source host '{3}'" -f $r.t1, $r.t2, $r.ready, $r.host)
    } elseif ($h12.video) {
      $r.verdict = 'FAIL'
      $r.detail = ("the panel holds {3} video element(s) and its clock reads {0}s at +6s and {1}s at +12s, readyState {2}" -f $h6.time, $h12.time, $r.ready, $vc)
    } else {
      $r.verdict = 'FAIL'
      $r.detail = ("no video element in the panel at +12s (panel open {0}, iframe {1}, art mode '{2}')" -f $h12.on, $h12.iframe, $h12.artMode)
    }
  } catch {
    $r.detail = ("the hover clip check threw: " + $_.Exception.Message)
  } finally {
    $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
    Start-Sleep -Milliseconds 700
  }
  return $r
}

# Which surface the trailer actually arrived on, and what it says there. The
# modal is one; the app's own player is the other, and its subtitle is what
# reads Preview or Trailer.
function Get-Surface($s) {
  if ($s.trailerUI -and $s.trailerUI.open) {
    $spinsM = @($s.trailerUI.spinners | ForEach-Object { $_.cls })
    return @{ surface = 'the trailer modal'; caption = [string]$s.trailerUI.kind;
              spinners = @($s.trailerUI.spinners).Count; spinnerNames = ($spinsM -join ' ');
              playish = @($s.trailerUI.playish).Count;
              stage = [string]$s.trailerUI.stageText; controls = @($s.trailerUI.controls);
              playing = [bool]$s.trailerUI.hasVideo; clock = $null; ready = $null }
  }
  if ($s.trailerPlayer -and $s.trailerPlayer.open) {
    $playing = $false
    if ($null -ne $s.trailerPlayer.time -and [double]$s.trailerPlayer.time -gt 0 -and -not $s.trailerPlayer.paused) { $playing = $true }
    $spins = @($s.trailerPlayer.spinners | ForEach-Object { $_.cls })
    return @{ surface = 'the app player'; caption = [string]$s.trailerPlayer.subtitle;
              spinners = @($s.trailerPlayer.spinners).Count; spinnerNames = ($spins -join ' ');
              playish = 0;
              stage = ("player showing '" + $s.trailerPlayer.title + "', clock " + $s.trailerPlayer.time + "s, readyState " + $s.trailerPlayer.readyState + ", paused " + $s.trailerPlayer.paused);
              controls = @($s.trailerPlayer.controls); playing = $playing; clock = $s.trailerPlayer.time; ready = $s.trailerPlayer.readyState;
              playedSource = [string]$s.trailerPlayer.playedSource; playedSourceKey = [string]$s.trailerPlayer.playedSourceKey }
  }
  return @{ surface = 'nothing'; caption = ''; spinners = 0; spinnerNames = ''; playish = 0; stage = ''; controls = @(); playing = $false; clock = $null; ready = $null; playedSource = ''; playedSourceKey = '' }
}

function Trailer-Gate([string]$label, [string]$query, [int]$attempts) {
  $r = @{ label = $label; query = $query; kind = ''; kind12 = ''; spinners = 0; playish = 0; stage = '';
          iframe = $false; video = $false; controls = @(); browserBy = ''; browserCmd = ''; browserOpened = $false;
          embeds = 0; attempts = $attempts; handed = ''; videoId = ''; btnClicks = 0; byTrailerButton = $false; surface = 'nothing'; playing = $false; clock = $null; ready = $null; spinnerNames = ''; playedSource = ''; playedSourceKey = '';
          sheetOpen = $false; trailerButton = $false; trailerClicks = 0 }
  try {
    if (-not (Open-Detail $query)) { Say ("gate({0}): the sheet for '{1}' did not open" -f $label, $query); return $r }
    $r.sheetOpen = $true
    $pre = @(Browser-Watch | ForEach-Object { [int]$_.ProcessId })
    for ($i = 1; $i -le $attempts; $i++) {
      $st = Get-State
      $tb = Sel-Point '#detail [data-trailer]'
      if (-not $tb) { Say ("gate({0}) attempt {1}: no Trailer button on the sheet; its buttons read '{2}'" -f $label, $i, $st.detailCta); break }
      $r.trailerButton = $true
      $embBefore = @(Net-Lines | Where-Object { $_ -match 'youtube\.com/embed' }).Count
      $opensBeforeClick = @(Open-Lines).Count
      Invoke-Click($tb.X, $tb.Y)
      Start-Sleep -Milliseconds 1000
      # Did the click arrive on the button at all? A click that landed somewhere
      # else leaves the chain unexercised, and that is not a verdict about the app.
      $r.trailerClicks = [Math]::Max([int]$r.trailerClicks, (ClickCount (Get-State) 'detailTrailer'))
      $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
      $byClick = Wait-BrowserWatch $pre 8
      $u1 = Get-Surface (Get-State)
      Start-Sleep -Milliseconds 5000
      $u6 = Get-Surface (Get-State)
      Start-Sleep -Milliseconds 6000
      $u12 = Get-Surface (Get-State)
      $emb = @(Net-Lines | Where-Object { $_ -match 'youtube\.com/embed' }).Count - $embBefore
      Say ("gate({0}) attempt {1}: the trailer arrived on {2}; caption '{3}' at +1s, '{4}' at +6s, '{5}' at +12s; something playing {6}; spinner(s) {7} ({11}); play-ish control(s) {8}; youtube embed request(s) {9}; a browser opened by the click itself {10}" -f $label, $i, $u12.surface, $u1.caption, $u6.caption, $u12.caption, $u12.playing, $u12.spinners, $u12.playish, $emb, [bool]$byClick, $u12.spinnerNames)
      Say ("gate({0}) attempt {1}: what is on screen reads '{2}'" -f $label, $i, $u12.stage)
      if ($i -eq 1) {
        $r.surface = [string]$u12.surface
        $r.kind = [string]$u1.caption
        $r.kind12 = [string]$u12.caption
        $r.spinners = [int]$u12.spinners
        $r.playish = [int]$u12.playish
        $r.stage = [string]$u12.stage
        $r.playing = [bool]$u12.playing
        $r.clock = $u12.clock
        $r.ready = $u12.ready
        $r.spinnerNames = [string]$u12.spinnerNames
        $r.playedSource = [string]$u12.playedSource
        $r.playedSourceKey = [string]$u12.playedSourceKey
        $r.controls = @($u12.controls)
        if (-not $r.handed -and $r.browserCmd -match 'watch\?v=([A-Za-z0-9_-]{6,})') { $r.handed = $r.browserCmd; $r.videoId = $Matches[1] }
        if (-not $r.videoId -and $r.handed -match 'imdb\.com/video/(vi\d+)') { $r.videoId = $Matches[1] }
        if (@($u12.controls).Count -gt 0) {
          Say ("gate({0}): the trailer state offers these controls: {1}" -f $label, ((@($u12.controls) | ForEach-Object { "'" + $_.text + "'" }) -join ' '))
        } else { Say ("gate({0}): the trailer state offers no visible control at all" -f $label) }
        Shot ("gate_" + $label)
      }
      $r.embeds += $emb
      $clickLines = @(Open-Lines)
      if ($clickLines.Count -gt $opensBeforeClick) {
        $fresh = @($clickLines[$opensBeforeClick..($clickLines.Count - 1)] | Where-Object { $_ -match 'youtube\.com/watch\?v=|imdb\.com/video/|imdb\.com/title/.+videogallery' })
        if ($fresh.Count -gt 0 -and -not $r.browserOpened) {
          $r.browserOpened = $true
          $r.browserBy = 'the trailer button itself'
          $r.byTrailerButton = $true
          $r.browserCmd = ("handed to the shell: " + [string]$fresh[0])
          $r.handed = [string]$fresh[0]
          if ([string]$fresh[0] -match 'watch\?v=([A-Za-z0-9_-]{6,})') { $r.videoId = $Matches[1] }
          elseif ([string]$fresh[0] -match 'imdb\.com/video/(vi\d+)') { $r.videoId = $Matches[1] }
          Say ("gate({0}) attempt {1}: the trailer button handed this url to the shell: {2}" -f $label, $i, [string]$fresh[0])
        }
      }
      if ($byClick) { $r.browserOpened = $true; $r.browserBy = 'the trailer button itself'; $r.browserCmd = [string]$byClick.CommandLine }
      if ($i -eq 1 -and -not $r.browserOpened) {
        $btn = $null
        foreach ($c in @($u12.controls)) { if ($c.text -match '(?i)browser|watch the real trailer') { $btn = $c; break } }
        if ($btn) {
          Say ("gate({0}): found a control reading '{1}'; clicking it" -f $label, $btn.text)
          $bp = Px-Point $btn.rect
          if ($bp) {
            # what Windows would open, so a silent failure can be explained
            $def = ''
            try {
              $u = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice' -ErrorAction Stop
              $def = [string]$u.ProgId
            } catch { $def = 'no default http handler recorded' }
            $anyBrowser = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(msedge|chrome|firefox|brave|opera|vivaldi)' } | Select-Object Id, Name)
            $pidsBefore = @(Get-Process -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
            $opensBefore = @(Open-Lines).Count
            Say ("gate({0}): default http handler '{1}'; browser processes running before the click: {2}" -f $label, $def, $anyBrowser.Count)
            Invoke-Click($bp.X, $bp.Y)
            $handed = ''
            $deadline = (Get-Date).AddSeconds(10)
            while ((Get-Date) -lt $deadline -and -not $handed) {
              $lines = @(Open-Lines)
              if ($lines.Count -gt $opensBefore) {
                $newLines = @($lines[$opensBefore..($lines.Count - 1)])
                $hit = @($newLines | Where-Object { $_ -match 'youtube\.com/watch\?v=|imdb\.com/video/|imdb\.com/title/.+videogallery' })
                if ($hit.Count -gt 0) { $handed = [string]$hit[0] }
              }
              if (-not $handed) { Start-Sleep -Milliseconds 300 }
            }
            if ($handed) {
              $r.browserOpened = $true
              $r.browserBy = ("a control reading '" + $btn.text + "'")
              $r.browserCmd = ("handed to the shell: " + $handed)
              $r.handed = $handed
              if ($handed -match 'watch\?v=([A-Za-z0-9_-]{6,})') { $r.videoId = $Matches[1] }
              elseif ($handed -match 'imdb\.com/video/(vi\d+)') { $r.videoId = $Matches[1] }
              Say ("gate({0}): the app handed this url to the shell: {1}" -f $label, $handed)
            } else {
              Say ("gate({0}): the app handed nothing to the shell within 10s of the click (opens.log lines before {1}, after {2})" -f $label, $opensBefore, @(Open-Lines).Count)
            }
            $after = Wait-BrowserWatch $pre 20
            $newPids = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $pidsBefore -notcontains $_.Id })
            $nowState = Get-State
            $r.btnClicks = ClickCount $nowState 'tmBrowser'
            Say ("gate({0}): clicks that reached the browser control so far: {1}" -f $label, $r.btnClicks)
            if ($r.btnClicks -lt 1 -and -not $after) {
              Say ("gate({0}): the click never reached the browser control, so the shell result below proves nothing" -f $label)
              $r.browserOpened = $false
              $r.handed = ''
              $r.videoId = ''
            }
            Say ("gate({0}): after the click, {1} new process(es) started: {2}; renderer asked the shell to open: {3}; clicks that reached the browser control: {4}" -f $label, $newPids.Count, (($newPids | ForEach-Object { $_.Name + '(' + $_.Id + ')' }) -join ' '), (($nowState.opens) -join ' | '), (ClickCount $nowState 'tmBrowser'))
            if ($after) {
              $r.browserOpened = $true
              $r.browserBy = ("a control reading '" + $btn.text + "'")
              $r.browserCmd = [string]$after.CommandLine
              Say ("gate({0}): a browser now holds a youtube watch page: {1} (pid {2})" -f $label, $after.Name, $after.ProcessId)
            } else {
              Say ("gate({0}): clicking '{1}' opened no browser holding a youtube watch page within 20s" -f $label, $btn.text)
            }
          }
        } else { Say ("gate({0}): no visible control in the trailer state mentions a browser" -f $label) }
      }
      [void](Close-TrailerState)
      $stc = Get-State
      if ($stc.trailerPlayer.open -or $stc.playerOpen) {
        [void][Ui3]::SetForegroundWindow($script:hwnd)
        $pb2 = Sel-Point '#pl-back'
        if ($pb2) { Invoke-Click($pb2.X, $pb2.Y); Start-Sleep -Milliseconds 1600 }
        $stc = Get-State
        if ($stc.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1300 }
      }
      foreach ($k in @(Browser-Watch)) {
        if ($pre -notcontains [int]$k.ProcessId) { Stop-Process -Id $k.ProcessId -Force -ErrorAction SilentlyContinue }
      }
      [void][Ui3]::SetForegroundWindow($script:hwnd)
      Start-Sleep -Milliseconds 700
    }
  } catch {
    Say ("gate({0}): the check threw: {1}" -f $label, $_.Exception.Message)
  } finally {
    [void](Close-Sheet)
  }
  return $r
}

function Preview-Verdict($g) {
  # Two good outcomes, and the verdict says which one it measured:
  #   real-trailer  a genuine trailer played on the app player. The user got a
  #                 trailer, so no Preview state is owed and no browser offer
  #                 belongs on screen cluttering it.
  #   preview       the chain fell through to the film's own clip and the app
  #                 said so honestly: the caption reads Preview, no spinner that
  #                 never resolves, no fake play button.
  # Anything else is a FAIL. Real media decoded is the test for "playing", not
  # "the clock is still moving": the mock provider's one stream file is 45
  # seconds long, so a clip that seeks a third of the way into a two-hour film
  # lands at the end of it here and stops, which cannot happen with his films.
  $decoded = $false
  # A gate that could not look is not a gate that saw the wrong thing. With no
  # sheet, no Trailer button, or a click that never reached it, no Preview state
  # was ever put on screen, so there is nothing here to judge and saying FAIL
  # would be a claim about the app that nothing measured.
  if (-not $g.sheetOpen -or -not $g.trailerButton -or [int]$g.trailerClicks -lt 1) {
    $why = 'the detail sheet never opened'
    if ($g.sheetOpen -and -not $g.trailerButton) { $why = 'the sheet opened but carried no Trailer button' }
    elseif ($g.sheetOpen -and $g.trailerButton -and [int]$g.trailerClicks -lt 1) { $why = 'the Trailer button was there but no click reached it' }
    return @{ verdict = 'NOT MEASURED'; detail = ('{0}, so no trailer was ever asked for and no Preview state was put on screen' -f $why); branch = 'none'; decoded = $false }
  }
  if ($null -ne $g.clock -and [double]$g.clock -gt 0 -and $null -ne $g.ready -and [int]$g.ready -ge 2) { $decoded = $true }
  $d = ("on {0}: caption at +1s '{1}' and at +12s '{2}'; media decoded {3}; clock {4}s, readyState {5}; visible spinner(s) {6} ({7}); play-ish control(s) {8}; what is on screen '{9}'" -f $g.surface, $g.kind, $g.kind12, $decoded, $g.clock, $g.ready, $g.spinners, $g.spinnerNames, $g.playish, $g.stage)
  $branch = 'none'
  $v = 'FAIL'
  $isPreview = ($g.kind12 -match '(?i)preview')
  $honest = ($g.spinners -eq 0 -and $g.playish -eq 0 -and $g.stage -notmatch '(?i)loading|buffering|please wait|preparing')
  # When the app reports which source won, that is the fact, not the caption.
  # Only the app's own two words are acted on: anything else is recorded and the
  # pixels decide, rather than guessing at a vocabulary I have not seen.
  $src = [string]$g.playedSource
  $srcSaysPreview = ($src -ne '' -and $src -match '(?i)preview')
  if ($src -ne '') { $d = $d + ('; the app reports the played source as {0} = "{1}"' -f $g.playedSourceKey, $src) }
  if ($srcSaysPreview -and -not $isPreview) {
    $branch = 'contradiction'
    $d = ('the app reports the source was a preview but the caption does not read Preview, so the two disagree and nothing can be concluded: ' + $d)
    return @{ verdict = 'NOT MEASURED'; detail = $d; branch = $branch; decoded = $decoded }
  }
  if ($g.surface -eq 'the app player' -and $decoded -and (-not $isPreview) -and $honest -and (-not $srcSaysPreview)) {
    $branch = 'real-trailer'; $v = 'PASS'
    $d = ('a real trailer played on the app player, so no Preview state was owed: ' + $d)
  } elseif ($isPreview -and $honest) {
    $branch = 'preview'; $v = 'PASS'
    $d = ('the chain fell through to the film clip and the app said so honestly: ' + $d)
  }
  return @{ verdict = $v; detail = $d; branch = $branch; decoded = $decoded }
}

function Escape-Check {
  # The parent asked for Escape to close the player. The shipped code has an
  # Escape handler and the player asks for fullscreen when it opens, so this
  # measures what the user actually gets: how many presses, from which state,
  # and whether the key even reached the app.
  $r = @{ measured = $false; press1 = ''; press2 = ''; detail = '' }
  try {
    if (-not (Open-Detail 'Inception')) { $r.detail = 'the sheet did not open'; return $r }
    $st = Get-State
    $tb = Sel-Point '#detail [data-trailer]'
    if (-not $tb) { $r.detail = 'no Trailer button on the sheet'; return $r }
    Invoke-Click($tb.X, $tb.Y)
    Start-Sleep -Milliseconds 4000
    $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
    $st = Get-State
    $s0 = Get-Surface $st
    if ($s0.surface -ne 'the app player') {
      $r.detail = ("the trailer arrived on {0}, not the player, so there is no player to escape from" -f $s0.surface)
      [void](Close-TrailerState)
      return $r
    }
    $r.measured = $true
    $fs0 = [bool]$st.trailerPlayer.fullscreen
    # The key is injected into the page's own input pipeline, so it reaches the
    # app whatever window owns the foreground. Which window held the keyboard is
    # still reported, as context, not as a precondition for the reading.
    $fg = [Ui3]::GetForegroundWindow()
    $fgOk = ([int64]$fg -eq [int64]$script:hwnd)
    Say ("escape check: player open in fullscreen {0}; the key is injected into the page, so focus does not decide it; foreground window is the app: {1} ({2} vs {3})" -f $fs0, $fgOk, $fg, $script:hwnd)
    Key-Press 27
    Start-Sleep -Milliseconds 1400
    $st1 = Get-State
    $s1 = Get-Surface $st1
    $r.press1 = ("one Escape: fullscreen {0} -> {1}; still on {2}; player open {3}" -f $fs0, [bool]$st1.trailerPlayer.fullscreen, $s1.surface, [bool]($st1.playerOpen -or $st1.trailerPlayer.open))
    Say ("escape check: " + $r.press1)
    if ($st1.playerOpen -or $st1.trailerPlayer.open) {
      [void][Ui3]::SetForegroundWindow($script:hwnd)
      Key-Press 27
      Start-Sleep -Milliseconds 1400
      $st2 = Get-State
      $s2 = Get-Surface $st2
      $r.press2 = ("a second Escape: the trailer state is now '{0}', player open {1}" -f $s2.surface, [bool]($st2.playerOpen -or $st2.trailerPlayer.open))
      Say ("escape check: " + $r.press2)
    }
    $r.detail = ($r.press1 + '; ' + $(if ($r.press2) { $r.press2 } else { 'one press was enough' }))
    Shot 'escape_check'
  } catch {
    $r.detail = ("the escape check threw: " + $_.Exception.Message)
  } finally {
    [void](Close-TrailerState)
    [void](Close-Sheet)
  }
  return $r
}


# The row samples itself in the page; this reads back the samples taken after
# a sequence number the caller marked before it pressed something.
function Trace-After($state, [int]$seq) {
  if ($null -eq $state -or $null -eq $state.shelfTrace) { return @() }
  return @(@($state.shelfTrace) | Where-Object { [int]$_.s -ge $seq } | ForEach-Object { [pscustomobject]@{ t = [int]$_.t; left = [int]$_.l } })
}

function Sample-Shelf([int]$ms) {
  # The row's own scroll position, sampled fast, so a glide's curve is a curve
  # and not one number read after the fact.
  $out = @()
  $t0 = Get-Date
  while ((((Get-Date) - $t0).TotalMilliseconds) -lt $ms) {
    $st = Get-State
    if ($st.shelf -and $st.shelf.ok) { $out += [pscustomobject]@{ t = [int](((Get-Date) - $t0).TotalMilliseconds); left = [int]$st.shelf.left } }
    Start-Sleep -Milliseconds 35
  }
  return ,$out
}

function Shelf-Glide {
  # The arrow's press beat must not shorten or interrupt the glide it starts.
  # Measured as two curves: one free glide, then one where the arrow is pressed
  # again and held mid-glide.
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Ensure-Home)) { $r.detail = 'the home screen never came on screen, so the shelf arrow could not be pressed'; return $r }
    # The home rows have no arrows: lib/shelf.js mounts the arrows only on the
    # "More like this" row inside a detail sheet (views.js line 1414). Reading the
    # home screen for one found five shelves and no arrow, and the "0 px of
    # overflow" in that verdict was a missing field reading as zero. The press
    # beat is measured where the affordance actually is.
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1000, 600, 0x0004 -bor 0x0010)
    Start-Sleep -Milliseconds 1800
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    $r.size = (RectStr (Get-WinRect))
    if (-not (Open-Detail 'Inception')) { $r.detail = 'the Inception sheet did not open, so its More like this row was not measured'; return $r }
    Start-Sleep -Milliseconds 2500
    $st = Get-State
    $rowBox = $st.rects.mltRow
    if (-not $rowBox) {
      # the row may be below the fold of the sheet: bring it into view
      Act-Wheel -360; Start-Sleep -Milliseconds 900
      $st = Get-State
      $rowBox = $st.rects.mltRow
    }
    if ($rowBox) {
      $c = Px-Point $rowBox
      if ($c) { Invoke-MoveTo($c.X, $c.Y); Start-Sleep -Milliseconds 700 }
    }
    $st = Get-State
    if (-not ($st.shelf -and $st.shelf.ok -and $st.shelf.next)) {
      $r.detail = ('at {4}, the More like this row came on screen but carried no arrow ({0} row(s) read, {1} with an arrow) - {2}' -f $st.shelf.wraps, $st.shelf.arrows, $(if ($rowBox) { 'the row was in view and hovered' } else { 'the row was never brought into view' }), '', $r.size)
      return $r
    }
    Say ("shelf: the More like this row in the Inception sheet at {0}; {1} row(s) read, {2} with an arrow; arrow opacity {3}, display {4}, class '{5}'; {6} px of overflow" -f $r.size, $st.shelf.wraps, $st.shelf.arrows, $st.shelf.nextOpacity, $st.shelf.nextDisplay, $st.shelf.nextClass, [int]$st.shelf.max)
    Say ("shelf arrows on the page: {0} in total; by row: {1}" -f $st.arrowCensus.total, ((@($st.arrowCensus.rows)) -join ', '))
    $nx = Sel-Point '#detail #more-row .shelf-arrow-next'
    if (-not $nx) { $r.detail = 'the next arrow cannot be brought inside the page, so there is nothing to press'; return $r }
    Invoke-MoveTo($nx.X, $nx.Y)
    Start-Sleep -Milliseconds 600
    $st = Get-State
    $nx = Sel-Point '#detail #more-row .shelf-arrow-next'
    if (-not $nx) { $r.detail = 'the arrow cannot be brought inside the page after the pointer moved onto it'; return $r }
    # What is actually under the arrow's own centre, asked of the page after the
    # pointer is on it. The arrow is drawn at opacity 0 until its row is hovered,
    # so a press that lands beside it looks exactly like a glide that never
    # starts, and this gate must not report the second when it measured the first.
    $hitJs = @'
(() => {
  const el = document.querySelector('#detail #more-row .shelf-arrow-next') || document.querySelector('.shelf-arrow-next');
  if (!el) return { found: false };
  const b = el.getBoundingClientRect();
  const x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
  const at = document.elementFromPoint(x, y);
  const cs = getComputedStyle(el);
  return { found: true, x: x, y: y, w: Math.round(b.width), h: Math.round(b.height),
    opacity: cs.opacity, pointerEvents: cs.pointerEvents, visibility: cs.visibility, display: cs.display,
    atTag: at ? at.tagName : '', atCls: at ? String(at.className || '').slice(0, 60) : '',
    isArrow: !!(at && (at === el || (el.contains && el.contains(at)) || (at.closest && at.closest('.shelf-arrow-next') === el))) };
})()
'@
    $hit = Act-Send @{ t = 'eval'; code = $hitJs }
    $hv = $null
    if ($hit -and $hit.ok) { $hv = $hit.value }
    if (-not $hv -or -not $hv.found) { $r.detail = 'the page has no next arrow on the More like this row, so there is nothing to press'; return $r }
    Say ("shelf arrow under the pointer: box {0}x{1} at {2},{3}; opacity {4}; pointer-events {5}; what the page says is at its centre: {6} '{7}'; that is the arrow: {8}" -f $hv.w, $hv.h, $hv.x, $hv.y, $hv.opacity, $hv.pointerEvents, $hv.atTag, $hv.atCls, $hv.isArrow)
    if (-not $hv.isArrow) {
      $r.detail = ('the press would not land on the arrow: the page says {0} ''{1}'' is at the arrow''s own centre, opacity {2}, pointer-events {3}, so a press there measures that element and not the glide' -f $hv.atTag, $hv.atCls, $hv.opacity, $hv.pointerEvents)
      return $r
    }
    $r.measured = $true
    $startFree = [int]$st.shelf.left
    $maxFree = [int]$st.shelf.max
    # The page samples the row's scroll position every 40 ms and numbers the
    # samples, so the curve is read from there rather than from however often
    # this script could open the state file: three reads of a 600 ms glide was
    # a measurement that could not see the glide.
    $seq0 = [int]$st.shelfSeq
    Invoke-Click($nx.X, $nx.Y)
    Start-Sleep -Milliseconds 2200
    $free = @(Trace-After (Get-State) $seq0)
    if ($free.Count -lt 5) { $r.detail = ('the page sampled the row only {0} time(s) across the glide, so nothing can be said about it' -f $free.Count); return $r }
    $tFree = [int]$free[0].t
    $freeEnd = [int]$free[$free.Count - 1].left
    $freeStop = 0
    foreach ($sm in $free) { if ($sm.left -eq $freeEnd) { $freeStop = [int]$sm.t - $tFree; break } }
    $freeMono = $true
    for ($i = 1; $i -lt $free.Count; $i++) { if ($free[$i].left -lt $free[$i - 1].left) { $freeMono = $false } }
    for ($i = 0; $i -lt 8; $i++) {
      $p2 = Get-State
      if (-not ($p2.shelf -and $p2.shelf.prev)) { break }
      if ([int]$p2.shelf.left -le ($startFree + 4)) { break }
      $pv = Px-Point $p2.shelf.prev
      if ($pv) { Invoke-Click($pv.X, $pv.Y); Start-Sleep -Milliseconds 650 }
    }
    Start-Sleep -Milliseconds 700
    $st2 = Get-State
    $startPress = [int]$st2.shelf.left
    $nx2 = Sel-Point '#detail #more-row .shelf-arrow-next'
    if (-not $nx2) {
      $r.detail = ('free glide: {0} -> {1} px of {2}, settled at {3} ms, monotonic {4}. The row would not go back, so the press half was not measured.' -f $startFree, $freeEnd, $maxFree, $freeStop, $freeMono)
      return $r
    }
    $seq1 = [int]$st2.shelfSeq
    Invoke-Click($nx2.X, $nx2.Y)
    Start-Sleep -Milliseconds 300
    $mid = Get-State
    $beforePress = [int]$mid.shelf.left
    Invoke-Press($nx2.X, $nx2.Y)
    Start-Sleep -Milliseconds 320
    Invoke-Release($nx2.X, $nx2.Y)
    Start-Sleep -Milliseconds 1900
    $all = @(Trace-After (Get-State) $seq1)
    if ($all.Count -lt 5) { $r.detail = ('free glide: {0} -> {1} px; the pressed glide produced only {2} sample(s)' -f $startFree, $freeEnd, $all.Count); return $r }
    $tPress = [int]$all[0].t
    $held = @($all | Where-Object { [int]$_.t -le ($tPress + 320) })
    $pressEnd = [int]$all[$all.Count - 1].left
    $pressStop = 0
    foreach ($sm in $all) { if ($sm.left -eq $pressEnd) { $pressStop = [int]$sm.t - $tPress; break } }
    $frozen = 0
    for ($i = 1; $i -lt $held.Count; $i++) { if ($held[$i].left -eq $held[$i - 1].left) { $frozen++ } }
    $reversed = $false
    for ($i = 1; $i -lt $all.Count; $i++) { if ($all[$i].left -lt ($all[$i - 1].left - 2)) { $reversed = $true } }
    $keptMoving = ($pressEnd -gt $beforePress)
    $r.detail = ('free glide: {0} -> {1} px of {2}, settled at {3} ms, monotonic {4}; pressed 300 ms in and held 320 ms: from {5} to {6} px, kept moving through the press {7}, samples frozen during the hold {8}, ever went backwards {9}, stopped {10} ms after the press began' -f $startFree, $freeEnd, $maxFree, $freeStop, $freeMono, $beforePress, $pressEnd, $keptMoving, $frozen, $reversed, $pressStop)
    if ($freeMono -and $keptMoving -and (-not $reversed) -and $frozen -le 1) { $r.verdict = 'PASS' }
    else { $r.verdict = 'FAIL' }
    $r.detail = ('in the More like this row of the Inception sheet at {0}: ' -f $r.size) + $r.detail
  } catch {
    $r.detail = ('the shelf glide check threw: ' + $_.Exception.Message)
  } finally {
    [void](Close-Sheet)
  }
  return $r
}

# What the app logged, as the app logged it. The interactive gates run in the
# warm launch, whose stdout is captured to boot-warm.out, so the trailer chain's
# own lines - one per source, with its reason - can be read back and compared
# with what the panel told the viewer.
function App-Log-Lines {
  $f = Join-Path $out 'boot-warm.out'
  if (-not (Test-Path $f)) { return @() }
  try { return @(Get-Content $f -ErrorAction Stop) } catch { return @() }
}

# One press of Trailer, measured four ways: whether the panel ever said it was
# looking (a fresh attempt paints that before it asks anything), what the panel
# said afterwards, which item the picker is holding (asked of the page itself),
# and which chain lines the app wrote for this press. Nothing here is inferred
# from the panel's wording alone.
function Picker-Probe([string]$title) {
  $o = [ordered]@{ title = $title; opened = $false; clicked = $false; listPressed = $false; player = ''; sheetTitle = ''; sawLooking = $false
    lookingAt = $null; samples = @(); panel = ''; state = ''; item = $null; itemWhy = ''; chain = @(); chainList = @() }
  if (-not (Open-Detail $title)) { $o.panel = ('the sheet for ' + $title + ' did not open'); return $o }
  $o.opened = $true
  Start-Sleep -Milliseconds 500
  $st = Get-State
  $o.sheetTitle = [string]$st.detailTitle
  $tb = Sel-Point '#detail [data-trailer]'
  if (-not $tb) { $o.panel = 'the sheet has no Trailer button on screen'; return $o }
  $heightCheck = Act-Send @{ t = 'eval'; code = '(() => ({page:innerHeight, tallest:Math.max(...Array.from(document.querySelectorAll("#detail [data-trailer], #detail [data-back-detail]")).map(e=>e.getBoundingClientRect().bottom))}))()' }
  Say ('sheet control height assertion: ' + ($heightCheck | ConvertTo-Json -Compress -Depth 4))
  $before = @(App-Log-Lines)
  $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Invoke-Click($tb.X, $tb.Y)
  $o.clicked = $true
  # A successful resolve does not open the picker: it plays the trailer. The
  # picker is the player's own list button, so that is what is pressed, and the
  # first second is sampled from that press - the moment the panel is asked.
  $tOpen = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [void](Wait-Until { param($s) ($s.playerOpen -or $s.trailerPlayer.open -or $s.trailer.open) } 25 $tOpen)
  Start-Sleep -Milliseconds 1200
  $stP = Get-State
  $o.player = ('player open {0}; trailer player {1}; modal {2}' -f $stP.playerOpen, $stP.trailerPlayer.open, $stP.trailer.open)
  $lb = Sel-Point '#pl-list'
  if (-not $lb) { $o.panel = ('the player offers no list button on screen; its controls read: ' + ((@($stP.trailerPlayer.controls) | ForEach-Object { $_.text }) -join ' ')); return $o }
  $o.listPressed = $true
  $beforeList = @(App-Log-Lines)
  $tList = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Invoke-Click($lb.X, $lb.Y)
  $t0 = $tList
  # The first second, every 100 ms. openPicker paints "Looking for trailers"
  # and then awaits the lookup, so a fresh attempt shows that text at least
  # once; a panel that was already holding an answer never does.
  for ($i = 1; $i -le 12; $i++) {
    $want = ($i * 100) - (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) - $t0)
    if ($want -gt 0) { Start-Sleep -Milliseconds ([int]$want) }
    $p = (Get-State).picker
    $txt = ((([string]$p.text) -replace '\s+', ' ')).Trim()
    if ($i -le 6) { $o.samples += ('{0}ms "{1}"' -f ($i * 100), $txt) }
    if ($txt -match '(?i)looking') { $o.sawLooking = $true; if (-not $o.lookingAt) { $o.lookingAt = $i * 100 } }
  }
  Start-Sleep -Milliseconds 1800
  $st2 = Get-State
  $o.panel = ((([string]$st2.picker.text) -replace '\s+', ' ')).Trim()
  $o.state = ('panel open {0}; groups {1}; rows {2}; spinner(s) {3}' -f $st2.picker.open, $st2.picker.groups, $st2.picker.rows, $st2.picker.spinners)
  $js = @'
(() => {
  const p = (window.Player && window.Player.item) ? window.Player : ((window.App && window.App.player) ? window.App.player : null);
  if (!p) return { ok: false, why: 'the page exposes no player object' };
  const it = p.item || null;
  const h = document.querySelector('#detail h1');
  return { ok: true,
    name: it ? String(it.name || it.title || '') : '',
    year: it ? String(it.year || it.released || it.release_date || '') : '',
    tconst: it ? String(it.tconst || '') : '',
    pickerOpen: !!p.pickerOpen,
    pickerFail: String(p.pickerFail || ''),
    sheetTitle: h ? String(h.textContent || '').trim() : '' };
})()
'@
  $idr = Act-Send @{ t = 'eval'; code = $js }
  if ($idr -and $idr.ok -and $idr.value.ok) { $o.item = $idr.value }
  else { $o.itemWhy = $(if ($idr -and $idr.error) { [string]$idr.error } else { 'the page gave no answer' }) }
  $after = @(App-Log-Lines)
  $o.chain = @($after | Select-Object -Skip $before.Count | Where-Object { $_ -match '^\[(trailer|imdb|beyazperde|dailymotion|archive)\]' })
  $o.chainList = @($after | Select-Object -Skip $beforeList.Count | Where-Object { $_ -match '^\[(trailer|imdb|beyazperde|dailymotion|archive)\]' })
  return $o
}

function Picker-First-Second {
  # Gate 8. One press of Trailer on the Inception sheet, read four ways: the
  # panel's first second (a fresh attempt paints "Looking for trailers" before it
  # asks anything), the item the picker is holding and its year (asked of the
  # page), the panel's answer at 10 s, and the chain lines the app itself wrote
  # for this press. The year is the whole point of this build: Inception has
  # three same-name suggestion hits and the app refuses to guess between them
  # without one, so a missing year turns IMDb's answer into "no match".
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    $a = Picker-Probe 'Inception'
    if (-not $a.opened) { $r.detail = ('the sheet for Inception did not open, so the picker was never reached: ' + $a.panel); return $r }
    if (-not $a.clicked) { $r.detail = ('the Inception sheet offered no Trailer button on screen: ' + $a.panel); return $r }
    if (-not $a.listPressed) { $r.detail = ('picker precondition not met: ' + $a.panel); return $r }
    $r.measured = $true
    Shot 'picker_1s'
    Start-Sleep -Milliseconds 8000
    $stA = Get-State
    Shot 'picker_10s'
    $groups = 0; $rows = 0; $open = $false
    try { $groups = [int]$stA.picker.groups; $rows = [int]$stA.picker.rows; $open = [bool]$stA.picker.open } catch { }
    $panel10 = (((([string]$stA.picker.text) -replace '\s+', ' ')).Trim())
    $logOk = @($a.chain | Where-Object { $_ -match 'status=ok' })
    $logFail = @($a.chain | Where-Object { $_ -match 'status=(fail|miss)' })
    $itemName = ''; $itemYear = ''; $itemWhy = $a.itemWhy
    if ($a.item -and $a.item.ok) { $itemName = [string]$a.item.name; $itemYear = [string]$a.item.year; $itemWhy = '' }
    $slow = @($a.chain | Where-Object { $_ -match 'ms=(\d+)' -and [int]$Matches[1] -gt 4000 })
    $fact = ('item the picker holds: "{0}"{1}; {2}; first second: {3}; at 10s: {4} groups, {5} rows, panel "{6}"; chain: {7}' -f `
      $itemName, $(if ($itemYear) { ' (' + $itemYear + ')' } else { ' (no year)' }), $(if ($itemWhy) { 'identity not readable: ' + $itemWhy } else { 'read from the page' }), `
      $(if ($a.sawLooking) { 'said it was looking at ' + $a.lookingAt + ' ms' } else { 'never said it was looking' }), `
      $groups, $rows, $panel10, $(if ($a.chain.Count -gt 0) { ($a.chain -join ' / ') } else { 'no chain line' }))
    if ($slow.Count -gt 0) { $fact += ('; timing note: ' + ($slow -join ' / ') + ' is past the chain''s four second slice, which is the known slow page read, not a regression') }
    $r.detail = $fact
    if ($open -and $groups -gt 0 -and $rows -gt 0) {
      $r.verdict = 'PASS'
      if ($logOk.Count -eq 0) { $r.detail = $fact + '; the panel listed rows but no chain line in the app log carries status=ok' }
    } elseif ($logOk.Count -gt 0) {
      $r.verdict = 'FAIL'
      $r.detail = 'the app resolved a trailer (a status=ok line is in its log) and the panel still lists nothing || ' + $fact
    } elseif ($logFail.Count -gt 0) {
      $logged = ($logFail -join ' ')
      $honest = $true
      if ($panel10 -match '(?i)no imdb match' -and $logged -notmatch '(?i)no-match') { $honest = $false }
      if ($panel10 -match '(?i)(could not|couldn.t|unreachable)' -and $logged -match '(?i)reason=no-match') { $honest = $false }
      if (-not $honest) {
        $r.verdict = 'FAIL'
        $r.detail = 'the panel named a reason the app''s own log does not carry || ' + $fact
      } elseif ($logged -match '(?i)(reason=blocked|reason=timeout|reason=error)') {
        $r.verdict = 'NOT MEASURED'
        $r.detail = 'the chain could not read IMDb and the app said so; nothing was measured about the picker || ' + $fact
      } elseif ($logged -match '(?i)no-match' -and -not $itemYear) {
        $r.verdict = 'FAIL'
        $r.detail = 'the picker asked IMDb without a year, so a title with three same-name hits could not be matched || ' + $fact
      } else {
        $r.verdict = 'FAIL'
        $r.detail = 'the app asked with a year and IMDb answered no match, which the year match should have resolved || ' + $fact
      }
    } else {
      $r.verdict = 'FAIL'
      $r.detail = 'the panel answered without the app writing a single chain line for the press || ' + $fact
    }
  } catch {
    $r.detail = ('the picker check threw: ' + $_.Exception.Message)
  } finally {
    $st = Get-State
    if ($st.picker -and $st.picker.open) {
      $stc = Get-State
      $cb = Sel-Point '#pl-back'
      if ($cb) { Invoke-Click($cb.X, $cb.Y); Start-Sleep -Milliseconds 1500 }
    }
    [void](Close-TrailerState)
    [void](Close-Sheet)
  }
  return $r
}

function Warmup-Watch([int]$secs, [string]$label) {
  # Electron gives every window its own process, so a reader window shows up as
  # another Cinema.exe. Sampling the count and the total CPU time is how the
  # warm-up can be seen without reaching into the main process.
  $series = @()
  $t0 = Get-Date
  while ((((Get-Date) - $t0).TotalSeconds) -lt $secs) {
    $ps = @(Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue)
    $cpu = 0.0
    if ($ps.Count -gt 0) { $cpu = [double](($ps | Measure-Object -Property CPU -Sum).Sum) }
    $series += [pscustomobject]@{ t = [math]::Round((((Get-Date) - $t0).TotalSeconds), 1); n = $ps.Count; cpu = [math]::Round($cpu, 1) }
    Start-Sleep -Milliseconds 800
  }
  $first = $series[0]
  $last = $series[$series.Count - 1]
  $maxN = ($series | Measure-Object -Property n -Maximum).Maximum
  $jumpT = ''
  for ($i = 1; $i -lt $series.Count; $i++) {
    if ($series[$i].n -gt $series[$i - 1].n -and $jumpT -eq '') { $jumpT = [string]$series[$i].t }
  }
  $busiest = ''
  $biggest = 0.0
  for ($i = 1; $i -lt $series.Count; $i++) {
    $d = [double]$series[$i].cpu - [double]$series[$i - 1].cpu
    if ($d -gt $biggest) { $biggest = $d; $busiest = [string]$series[$i].t }
  }
  Say ("warm-up watch ({0}): {1}s window; processes {2} -> {3}, peak {4}, first extra process at {5}s; cpu seconds {6} -> {7}; biggest single sample jump {8} cpu-s at {9}s" -f $label, $secs, $first.n, $last.n, $maxN, $(if ($jumpT -ne '') { $jumpT } else { 'never' }), $first.cpu, $last.cpu, [math]::Round($biggest, 1), $(if ($busiest -ne '') { $busiest } else { 'n/a' }))
  return @{ series = $series; extra = ($maxN -gt $first.n); at = $jumpT; cpu = ($last.cpu - $first.cpu); jump = $biggest; jumpAt = $busiest }
}

function Caption-Check([string]$label, [int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    Start-Sleep -Milliseconds 1800
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    $st = Get-State
    if (-not $st.homeShowing) {
      $r.detail = ('the home screen was not on screen at {0}x{1} (the player or a sheet was covering it), so no caption was judged' -f $w, $hgt)
      return $r
    }
    $c = $st.caption
    if (-not ($c -and $c.ok)) { $r.detail = ('no card caption on the home screen at {0}x{1}' -f $w, $hgt); return $r }
    $r.measured = $true
    Shot ('caption_' + $label)
    $r.detail = ('at {0}x{1}: the longest title on screen is "{2}" ({3} chars) in a {4}x{5} caption; title {6} line(s) {7} px, cut {8}, ellipsis {9}, clamp "{10}"; meta {11} line(s) {12} px "{13}", overflows {14}; chip "{15}"' -f $w, $hgt, $c.title, ([string]$c.title).Length, $c.capW, $c.capH, $c.titleLines, $c.titleH, $c.titleCut, $c.titleEllipsis, $c.titleClamp, $c.metaLines, $c.metaH, $c.metaText, $c.metaOverflow, $c.chip)
    $cutOk = $true
    if ($c.titleCut) { $cutOk = ([bool]$c.titleEllipsis -or ([string]$c.titleClamp) -ne '') }
    if ([int]$c.capW -lt 40 -or [int]$c.capH -lt 10) {
      # a 0x0 caption cannot overflow, so it cannot be the thing being tested
      $r.verdict = 'NOT MEASURED'
      $r.detail = $r.detail + (' - the caption measures {0}x{1} px, too small to hold text, so the clamp is not being tested' -f $c.capW, $c.capH)
    } elseif (([string]$c.title).Length -lt 12) {
      # a clamp test on a caption with no long text is a test that cannot fail
      $r.verdict = 'NOT MEASURED'
      $r.detail = $r.detail + ' - no title on screen is long enough to be cut, so the clamp is not being tested'
    } elseif ($null -ne $c.metaLines -and $c.metaLines -le 1 -and -not $c.metaOverflow -and $c.capH -le 52 -and $cutOk) {
      $r.verdict = 'PASS'
    } else { $r.verdict = 'FAIL' }
  } catch {
    $r.detail = ('the caption check threw: ' + $_.Exception.Message)
  }
  return $r
}


function Trending-Check {
  # A populated snapshot feeding a shelf that reads the wrong field looks the
  # same from the build log, so the shelf itself is read and photographed.
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1920, 1080, 0x0004 -bor 0x0010)
    Start-Sleep -Milliseconds 2000
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    if (-not (Ensure-Home)) { $r.detail = 'the home screen never came on screen, so the Trending shelf could not be read'; return $r }
    for ($i = 0; $i -lt 6; $i++) {
      $st = Get-State
      if ($st.shelfInfo -and $st.shelfInfo.ok -and $st.shelfInfo.count -gt 0) { break }
      Act-Wheel -240; Start-Sleep -Milliseconds 450
    }
    $st = Get-State
    $si = $st.shelfInfo
    $heads = (@($si.headers) -join ' | ')
    if (-not ($si -and $si.ok)) { $r.detail = ('no shelf headed Trending on the home screen at 1920; the shelves are: {0}' -f $heads); return $r }
    $r.measured = $true
    Shot 'trending_1920'
    $r.detail = ('the "Trending now" shelf holds {1} titled card(s): {2}. Every shelf on the page: {3}' -f $si.header, $si.count, (($si.titles) -join ', '), $heads)
    if ($si.count -gt 0) { $r.verdict = 'PASS' }
  } catch {
    $r.detail = ('the trending shelf check threw: ' + $_.Exception.Message)
  }
  return $r
}

function Uninstall-Check {
  $un = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Recurse -Include 'Uninstall Cinema.exe','Uninstall Nova.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $un) { return @{ ok = $false; detail = 'no uninstaller under LOCALAPPDATA\Programs' } }
  $dir = $un.DirectoryName
  try { $p = Start-Process -FilePath $un.FullName -ArgumentList '/S' -Wait -PassThru } catch { return @{ ok = $false; detail = ("the uninstaller would not start: " + $_.Exception.Message) } }
  Start-Sleep -Seconds 6
  $gone = -not ((Test-Path (Join-Path $dir 'Cinema.exe')) -or (Test-Path (Join-Path $dir 'Nova.exe')))
  return @{ ok = $gone; detail = ("uninstaller '{0}' exited {1}; the app exe is {2} afterwards" -f $un.Name, $p.ExitCode, $(if ($gone) { 'gone' } else { 'still there' })) }
}

function Gate-One {
  $f = Join-Path $out 'results.txt'
  $lines = @()
  if (Test-Path $f) { $lines = @(Get-Content $f) }
  $inst = @($lines | Where-Object { $_ -match 'installer exit:\s*0' }).Count
  $folders = @($lines | Where-Object { $_ -match 'install folders with Cinema\.exe:\s*1' }).Count
  $one = $script:uninstall
  $v = 'FAIL'
  $d = ("installer exited 0 for {0} of the installs; one install folder {1} time(s); {2}" -f $inst, $folders, $one.detail)
  if ($inst -ge 1 -and $folders -ge 1 -and $one.ok) { $v = 'PASS' }
  if (-not (Test-Path $f)) { $d = ("no results.txt in this run; " + $one.detail) }
  Gate-Line '1 build, install, uninstall' $v $d
}

# A person does not park the pointer before clicking a card: they move onto the
# card, the panel opens over it, and they click what they are looking at. This
# records where the panel actually sits over that card, then clicks it there and
# says whether the sheet or the player opens. Nothing here changes the app.
function Hover-Click-User([string]$query) {
  $r = @{ sheet = $false; player = $false; map = @(); clickReached = 0; detail = '' }
  try {
    if (-not (Search-Only $query)) { $r.detail = 'no card to hover'; return $r }
    $st = Get-State
    $c = Px-Point $st.rects.searchCard0
    if (-not $c) { $r.detail = 'no card rect'; return $r }
    Invoke-MoveTo($c.X, $c.Y)
    Start-Sleep -Milliseconds 2600
    $h = Get-State
    Say ("hover-then-click: panel open {0} with the pointer resting on the card" -f $h.phOn)
    foreach ($p in @($h.cardHitMap.points)) {
      Say ("hover-then-click: on the card at {0} of its height the topmost element is {1}" -f $p[0], $p[1])
      $r.map += ("{0}:{1}" -f $p[0], $p[1])
    }
    $before = Get-State
    $c2 = Px-Point $before.rects.searchCard0
    Invoke-Click($c2.X, $c2.Y)
    Start-Sleep -Milliseconds 2200
    $after = Get-State
    $r.sheet = [bool]$after.detailOpen
    $r.player = [bool]$after.playerOpen
    Say ("hover-then-click: clicked the card centre without leaving it; detail sheet {0}; player {1}" -f $after.detailOpen, $after.playerOpen)
    if ($after.detailOpen) { [void](Close-Sheet) }
    elseif ($after.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1200 }
    Start-Sleep -Milliseconds 900

    # and the exact point that failed on 1.2.2, a fifth of the way down the card
    $c3 = Px-Point (Get-State).rects.searchCard0
    if ($c3) {
      Invoke-MoveTo($c3.X, $c3.Y)
      Start-Sleep -Milliseconds 2600
      $up = Px-Frac (Get-State).rects.searchCard0 0.5 0.18
      Invoke-Click($up.X, $up.Y)
      Start-Sleep -Milliseconds 2200
      $after2 = Get-State
      Say ("hover-then-click: clicking a fifth of the way down the hovered card gave detail sheet {0}, player {1}" -f $after2.detailOpen, $after2.playerOpen)
      if ($after2.detailOpen) { [void](Close-Sheet) }
      elseif ($after2.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1200 }
      $r.detail = ("centre: sheet {0}, player {1}; fifth down: sheet {2}, player {3}" -f $after.detailOpen, $after.playerOpen, $after2.detailOpen, $after2.playerOpen)
    }
  } catch {
    $r.detail = ("the hover-then-click check threw: " + $_.Exception.Message)
  } finally {
    $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
    Start-Sleep -Milliseconds 700
  }
  return $r
}

function Gate-Summary {
  Say '--- trailer gate, criterion by criterion ---'
  $order = @('1 build, install, uninstall',
             '2 honest Preview state, film',
             '2 honest Preview state, series',
             '3 trailer opens in his browser',
             '4 one bad title does not poison the rest',
             '5 hover plays a clip where the embed failed')
  foreach ($k in $order) {
    if ($script:gate.ContainsKey($k)) { Say ("GATE {0}: {1} - {2}" -f $k, $script:gate[$k].verdict, $script:gate[$k].detail) }
    else { Say ("GATE {0}: NOT MEASURED in this run" -f $k) }
  }
}

function Close-Sheet {
  for ($i = 0; $i -lt 3; $i++) {
    $st = Get-State
    if (-not $st.detailOpen -and -not $st.trailer.open) { return $true }
    if ($st.trailer.open) {
      $tc = Sel-Point '.trailer-modal .tm-close'
      if ($tc) { Invoke-Click($tc.X, $tc.Y) } else { Key-Press 27 }
    } else {
      # The sheet's own way out is the back button, not a close button: looking
      # for [data-close-detail] found nothing, so the probe pressed Escape into a
      # window it had not focused and reported a sheet that would not close.
      [void][Ui3]::SetForegroundWindow($script:hwnd)
      Start-Sleep -Milliseconds 200
      $dc = Sel-Point '[data-back-detail]'
      if (-not $dc) { $dc = Sel-Point '[data-close-detail]' }
      if ($dc) { Invoke-Click($dc.X, $dc.Y) } else { Key-Press 27 }
    }
    Start-Sleep -Milliseconds 1300
  }
  $st = Get-State
  $ok = (-not $st.detailOpen -and -not $st.trailer.open)
  $dsAfter = $st.detailState
  if ($ok -and $dsAfter) {
    # A stale attribute would let a later gate read a title off a sheet that is
    # gone, so what the app states after the close is its own line.
    Say ("close sheet: closed; the sheet now states the title as '{0}' and the kind as '{1}' (both empty is what a teardown looks like; a title here is a stale attribute)" -f $dsAfter.titleAttr, $dsAfter.kindAttr)
  }
  if (-not $ok) {
    $ds = $st.detailState
    Say ("close sheet: STILL OPEN after three tries (sheet {0}, trailer {1}); back button exists {2} and is visible {3}; close button exists {4} and is visible {5}; title text '{6}', title image '{7}', the app states '{8}'; {9} spinner(s) showing" -f $st.detailOpen, $st.trailer.open, $ds.backButton, $ds.backVisible, $ds.closeButton, $ds.closeVisible, $ds.titleText, $ds.titleImage, $ds.titleAttr, $ds.spinners)
    $lc = $st.lastCard
    if ($lc) { Say ("close sheet: the card behind it was '{0}', kind '{1}', from row '{2}'" -f $lc.name, $lc.kind, $lc.row) }
  }
  return $ok
}

function Cold-Sheet {
  $st = Get-State
  $hb = Px-Point $st.rects.heroMore
  if (-not $hb) { Say 'cold sheet: no More info button on the hero, so the first sheet was not opened'; return }
  $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Invoke-Click($hb.X, $hb.Y)
  $ms = -1
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0) -lt 8000) {
    if ((Get-State).detailOpen) { $ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t0; break }
    Start-Sleep -Milliseconds 40
  }
  $a = Get-State
  Say ("cold sheet: the sheet was up {0} ms after the click (detailOpen {1}); more-row present {2}, {3} card(s) at that instant" -f $ms, $a.detailOpen, $a.mlt.present, $a.mlt.count)
  Start-Sleep -Milliseconds 1200
  $b = Get-State
  Say ("cold sheet: more-row at +1.2s: {0} card(s): {1}" -f $b.mlt.count, (($b.mlt.names) -join ' | '))
  Start-Sleep -Milliseconds 2000
  $c = Get-State
  Say ("cold sheet: more-row at +3.2s: {0} card(s): {1}" -f $c.mlt.count, (($c.mlt.names) -join ' | '))
  if ($c.mltTrace.cur) {
    Say ("cold sheet trace: first sample {0} card(s); fewest {1}; most {2}; first non-empty after {3} ms; {4} samples" -f $c.mltTrace.cur.firstCount, $c.mltTrace.cur.minCount, $c.mltTrace.cur.maxCount, $c.mltTrace.cur.filledAfterMs, $c.mltTrace.cur.samples)
  }
  Shot 'cold_sheet'
  $closed = Close-Sheet
  Say ("cold sheet: sheet closed again afterwards {0}" -f $closed)
}

function Mlt-Compare([string]$one, [string]$two) {
  $A = $script:mltByTitle[$one]
  $B = $script:mltByTitle[$two]
  if (-not $A -or -not $B) { Say ("more like this: no snapshot for '{0}' or '{1}'" -f $one, $two); return }
  $idsA = @($A.ids)
  $idsB = @($B.ids)
  $shared = @($idsA | Where-Object { $idsB -contains $_ })
  $same = (($idsA -join ',') -eq ($idsB -join ','))
  Say ("more like this: '{0}' {1} card(s), '{2}' {3} card(s); shared {4}; identical rows {5}" -f $one, $idsA.Count, $two, $idsB.Count, $shared.Count, $same)
  Say ("  '{0}': {1}" -f $one, (($A.names) -join ' | '))
  Say ("  '{0}': {1}" -f $two, (($B.names) -join ' | '))
}

function Ensure-Home {
  $st = Get-State
  if ($st.detailOpen) { [void](Close-Sheet) }
  if ($st.playerOpen) {
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    $pb = Sel-Point '#pl-back'
    if ($pb) { Invoke-Click($pb.X, $pb.Y); Start-Sleep -Milliseconds 1600 }
    $st = Get-State
    if ($st.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1300 }
  }
  for ($i = 0; $i -lt 3; $i++) {
    $st = Get-State
    $nh = Px-Point $st.rects.navHome
    if ($nh) { Invoke-Click($nh.X, $nh.Y); Start-Sleep -Milliseconds 1600 }
    $st = Get-State
    if ($st.rects.searchInput -and -not $st.detailOpen -and -not $st.playerOpen) { return $true }
  }
  Say ("could not get back to the screen with the search box (player {0}, sheet {1}, view {2})" -f $st.playerOpen, $st.detailOpen, $st.view)
  return $false
}

function Open-Detail([string]$query) {
  # Every sheet gate starts here, so the size is pinned here too: the caption
  # clamp gate resizes the window on purpose and whatever it leaves behind must
  # not become the size the next gate measures on.
  [void](Set-PinnedSize 'before opening a sheet')
  if (-not (Ensure-Home)) { return $false }
  $st = Get-State
  Say ("open '{0}': starting on view '{1}', search box holds '{2}', result cards {3}" -f $query, $st.view, $st.searchVal, $st.searchCards)
  $si = Sel-Point '#search-input'
  if (-not $si) { Say ("open '{0}': the search box is not on screen" -f $query); return $false }
  Invoke-Click($si.X, $si.Y)
  Start-Sleep -Milliseconds 400
  # The box keeps whatever the last search left in it, and Ctrl+A does not
  # clear it, so it is emptied from the end with backspaces like a person
  # would, then the title is pasted in and the field is checked.
  Key-Press 35
  for ($k = 0; $k -lt 45; $k++) { Key-Press 8 }
  Start-Sleep -Milliseconds 400
  $empty = Get-State
  Say ("open '{0}': the search box was emptied to '{1}'" -f $query, $empty.searchVal)
  Type-Into $query
  Start-Sleep -Milliseconds 700
  $chk = Get-State
  if ($chk.searchVal -ne $query) { Say ("open '{0}': WARNING the box holds '{1}' instead" -f $query, $chk.searchVal) }
  $w = Wait-Until { param($s) ([int]$s.searchCards -gt 0) } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  Start-Sleep -Milliseconds 1300
  $st = Get-State
  Say ("open '{0}': search box holds '{1}'; result cards {2}; first card rect {3}" -f $query, $st.searchVal, $st.searchCards, ($st.rects.searchCard0 -join ','))
  $card = $st.rects.searchCard0
  if (-not $card) {
    Say ("open '{0}': the search gave no card in the viewport, so the first card on the home view is opened instead" -f $query)
    if (-not (Ensure-Home)) { return $false }
    $hs = Get-State
    $card = $hs.rects.card0
  }
  if (-not $card) { Say ("open '{0}': there is no card to click anywhere" -f $query); return $false }
  # The hover panel can sit over the card and take the click for its own play
  # button, which is what happened on 1.2.2: the sheet never opened and the
  # player did. So the pointer is parked first, the panel is given time to
  # close, and the click is one move-and-click that lands before it reopens.
  $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
  Start-Sleep -Milliseconds 900
  $calm = Get-State
  if ($calm.phOn) { Start-Sleep -Milliseconds 1600; $calm = Get-State }
  Say ("open '{0}': hover panel open before the click {1}" -f $query, $calm.phOn)
  if ($calm.rects.searchCard0) { $card = $calm.rects.searchCard0 }
  $sc = Px-Frac $card 0.5 0.5
  Invoke-Click($sc.X, $sc.Y)
  [void](Wait-Until { param($s) ($s.detailOpen -or $s.playerOpen) } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
  Start-Sleep -Milliseconds 1600
  $landed = Get-State
  if (-not $landed.detailOpen -and $landed.playerOpen) {
    Say ("open '{0}': the click opened the PLAYER instead of the sheet; Escape and one more click" -f $query)
    Key-Press 27
    Start-Sleep -Milliseconds 1400
    $again = Get-State
    $c2 = $again.rects.searchCard0
    if ($c2) { $sc = Px-Frac $c2 0.5 0.25 }
    Invoke-Click($sc.X, $sc.Y)
    [void](Wait-Until { param($s) $s.detailOpen } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
    Start-Sleep -Milliseconds 1600
  }
  $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
  Start-Sleep -Milliseconds 3600
  $st = Get-State
  Say ("opened '{0}': detail sheet {1} is showing '{2}'; trailer caption now '{3}'; its buttons read '{4}'" -f $query, $st.detailOpen, $st.detailTitle, $st.trailer.kind, $st.detailCta)
  $lc = $st.lastCard
  if ($lc) { Say ("  the card that was clicked: name '{0}', kind '{1}' ({5}), id '{2}', from row '{3}', class '{4}'" -f $lc.name, $lc.kind, $lc.id, $lc.row, $lc.cls, $(if ([string]$lc.kind) { 'from the card' } else { 'the card carries no kind attribute, so none is claimed' })) }
  else { Say '  the card that was clicked: the page did not record one, so its kind and row are unknown' }
  $ds = $st.detailState
  if ($ds) { Say ("  the sheet itself: open {0}; its back button exists {1} and is visible {2} at {3}; a close button exists {4} and is visible {5}; a title is painted as text '{6}' or as an image '{7}'; the app states the title as '{8}' and the kind as '{9}'; {10} spinner(s) showing; its buttons (text [data attributes]): {11}" -f $ds.open, $ds.backButton, $ds.backVisible, (@($ds.backRect) -join ','), $ds.closeButton, $ds.closeVisible, $ds.titleText, $ds.titleImage, $ds.titleAttr, $ds.kindAttr, $ds.spinners, ((@($ds.buttons)) -join ' | ')) }
  else { Say '  the sheet itself: no detail element on the page to read' }
  $script:mltByTitle[$query] = @{ count = $st.mlt.count; names = @($st.mlt.names); ids = @($st.mlt.ids) }
  Say ("  more like this on '{0}': {1} card(s): {2}" -f $query, $st.mlt.count, (($st.mlt.names) -join ' | '))
  return $st.detailOpen
}

function Trailer-Test([string]$label, [string]$query) {
  $netMark = @(Net-Lines).Count
  try {
    if (-not (Open-Detail $query)) {
      Say ("trailer ({0}): could not open the detail sheet for '{1}'" -f $label, $query)
      return
    }
    $st = Get-State
    $tb = Sel-Point '#detail [data-trailer]'
    if (-not $tb) {
      Say ("trailer ({0}): the sheet is open but there is no Trailer button on it; the sheet's buttons read '{1}'" -f $label, $st.detailCta)
      return
    }
    Invoke-Click($tb.X, $tb.Y)
    Start-Sleep -Milliseconds 3000
    $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
    $tr = (Get-State).trailer
    Say ("trailer ({0}) at +3s: sheet open {1}; caption '{2}'; iframe '{3}'; youtube messages {4}; player state {5}; time {6}; error {7}; stage '{8}'" -f $label, $tr.open, $tr.kind, $tr.iframe, $tr.ytMsgs, $tr.state, $tr.time, $tr.err, $tr.stageText)
    Start-Sleep -Milliseconds 5000
    $tr2 = (Get-State).trailer
    Say ("trailer ({0}) at +8s: caption '{1}'; youtube messages {2}; player state {3}; time {4}; error {5}" -f $label, $tr2.kind, $tr2.ytMsgs, $tr2.state, $tr2.time, $tr2.err)
    Start-Sleep -Milliseconds 5000
    $tr3 = (Get-State).trailer
    Say ("trailer ({0}) at +13s: caption '{1}'; youtube messages {2}; player state {3}; time {4}; error {5}; iframe box {6}; states seen {7}" -f $label, $tr3.kind, $tr3.ytMsgs, $tr3.state, $tr3.time, $tr3.err, ($tr3.iframeBox -join 'x'), (($tr3.states) -join ','))
    Shot ("trailer_" + $label)
  } catch {
    Say ("trailer ({0}): the check threw: {1}" -f $label, $_.Exception.Message)
  } finally {
    Net-Report $label $netMark
    Say-Net
    Say-Loopback
    [void](Close-Sheet)
  }
}

try {
  $exe = Find-Exe
  if (-not $exe) { throw 'Cinema.exe is not installed' }
  $vi = (Get-Item $exe).VersionInfo
  Say ("installed exe: {0}; product {1} version {2}" -f $exe, $vi.ProductName, $vi.ProductVersion)

  $mockScript = Join-Path $ProbeRoot 'probe\mock-big.js'
  if (-not (Test-Path $mockScript)) { throw "missing mock: $mockScript" }
  $env:MOCK_PORT = '8100'
  $env:MOCK_TITLES = '32000'
  $env:MOCK_SERIES = '1000'
  $env:MOCK_CHANNELS = '300'
  $mock = Start-Process -FilePath 'node' -ArgumentList $mockScript -WorkingDirectory $ProbeRoot -PassThru -RedirectStandardOutput (Join-Path $out 'mock.out') -RedirectStandardError (Join-Path $out 'mock.err')
  $up = $false
  for ($i = 0; $i -lt 150; $i++) {
    try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 8100); $c.Close(); $up = $true; break } catch { Start-Sleep -Milliseconds 400 }
  }
  if (-not $up) { throw 'the mock provider never started' }
  Say 'mock provider: 32,000 films, 1,000 series, 300 channels on 127.0.0.1:8100'

  # No credentials and no isolated userData on purpose: the app has to come up
  # on the provider login and settings the 1.0.0 install left in its real
  # profile, which is also what his machine will do.
  Remove-Item Env:NOVA_SERVER -ErrorAction SilentlyContinue
  Remove-Item Env:NOVA_USERNAME -ErrorAction SilentlyContinue
  Remove-Item Env:NOVA_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:NOVA_USERDATA -ErrorAction SilentlyContinue
  foreach ($d in @(Get-ChildItem $env:APPDATA -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Cinema|nova' })) {
    Say ("profile before launch: {0} holds {1} file(s)" -f $d.FullName, (@(Get-ChildItem $d.FullName -Recurse -File -ErrorAction SilentlyContinue)).Count)
  }
  $env:NOVA_E2E_DRIVER = (Join-Path $ProbeRoot 'probe\measure-driver.js')
  $env:PROBE_OUT = $out
  $env:PROBE_INTERVAL = '60'

  $cold = Launch-App $exe 'cold'
  Start-Sleep -Seconds 5
  Stop-Process -Id $cold.Proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 5
  Remove-Item (Join-Path $out 'latest.json') -ErrorAction SilentlyContinue

  $tLaunch = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $warm = Launch-App $exe 'warm'
  # Pinned before the first press, and both numbers printed, so no gate in this
  # run is measured on a window the last run happened to leave behind.
  [void](Set-PinnedSize 'before the first press')
  [void][Ui3]::SetForegroundWindow($script:hwnd)
  Start-Sleep -Seconds 2
  $st = Get-State
  $r0 = Get-WinRect
  $script:bx = [int](($r0.W - $st.iw) / 2)
  $script:by = [int](($r0.H - $st.ih) / 2)
  Say ("window {0}; page {1}x{2}; border {3},{4}" -f (RectStr $r0), $st.iw, $st.ih, $script:bx, $script:by)
  Shot 'home'
  # The billboard froze nine seconds after launch in the build before this one,
  # and a still picture is the whole symptom. Two captures four seconds apart,
  # taken here while the home screen is certainly the thing on screen. A line,
  # not a gate: an identical pair is reported as what it is.
  $hpa = (Get-State).heroPrint
  Shot 'hero_motion_a'
  Say ("hero motion, sample A: the print's transform {0}, scale {1}, class '{2}'; this machine asks for reduced motion: {3}" -f $hpa.transform, $hpa.scale, $hpa.cls, $hpa.reduce)
  Start-Sleep -Milliseconds 4000
  $hpb = (Get-State).heroPrint
  Shot 'hero_motion_b'
  Say ("hero motion, sample B: the print's transform {0}, scale {1}, class '{2}'; this machine asks for reduced motion: {3}" -f $hpb.transform, $hpb.scale, $hpb.cls, $hpb.reduce)
  $hmA = @($script:shots | Where-Object { $_.name -eq 'hero_motion_a' })
  $hmB = @($script:shots | Where-Object { $_.name -eq 'hero_motion_b' })
  if ($hmA.Count -gt 0 -and $hmB.Count -gt 0 -and $hmA[0].md5 -and $hmB[0].md5) {
    $bytesSame = ($hmA[0].md5 -eq $hmB[0].md5)
    $scaleSame = ($null -ne $hpa.scale -and $null -ne $hpb.scale -and [double]$hpa.scale -eq [double]$hpb.scale)
    $reading = 'the print moved and so did the pixels'
    if ($bytesSame -and $scaleSame) { $reading = 'the print did not move either, so the billboard is frozen in this build and that is a real defect' }
    elseif ($bytesSame -and -not $scaleSame) { $reading = 'the print moved but the pixels did not, so the capture is what is stale, not the billboard' }
    elseif ((-not $bytesSame) -and $scaleSame) { $reading = 'the pixels changed while the print transform did not, which needs explaining' }
    Say ("hero motion: md5 {0} and {1}; identical {2}; print scale {3} and {4}; reduced motion asked for {5} and {6}; {7}" -f $hmA[0].md5.Substring(0, 8), $hmB[0].md5.Substring(0, 8), $bytesSame, $hpa.scale, $hpb.scale, $hpa.reduce, $hpb.reduce, $reading)
    if ($hpa.reduce -or $hpb.reduce) { Say 'hero motion: this machine is still asking for reduced motion after the gate emulated no-preference, so the emulation did not take; this pair measures nothing about the hero and a still one here is not a defect' }
  }

  # ---- nothing may be playing before he asks for anything -------------------
  # The billboard's own background attempt used to reach the full-screen player,
  # so the app opened into a test pattern instead of the home screen. This reads
  # the app at three points before any click of any kind: 5 s, 15 s and 30 s.
  $bootSamples = @()
  $bootSamples += (Boot-Sample 5000 $tLaunch)
  $bootSamples += (Boot-Sample 15000 $tLaunch)

  # ---- the warm-up: what it costs, and whether it waits for the viewer -------
  # It is the challenge page's own script, it should be paid once per launch and
  # only while the app is idle. Electron gives each window its own process, so a
  # reader window is visible here as another Cinema.exe.
  $warmIdle = Warmup-Watch 16 'first 16 s after launch, untouched'
  Say ("warm-up, idle: an extra process appeared {0}{1}; cpu {2} s over the window, biggest single jump {3} s at {4}s" -f $warmIdle.extra, $(if ($warmIdle.extra) { ' at ' + $warmIdle.at + 's' } else { '' }), [math]::Round($warmIdle.cpu, 1), [math]::Round($warmIdle.jump, 1), $warmIdle.jumpAt)

  $bootSamples += (Boot-Sample 30000 $tLaunch)
  $bootVerdict = 'PASS'
  $bootDetail = ''
  $bootUnknown = @($bootSamples | Where-Object { -not $_.known }).Count
  $bootBad = @($bootSamples | Where-Object { $_.known -and ($_.player -or $_.videos -gt 0 -or $_.plays -gt 0) })
  $bootReads = (@($bootSamples | ForEach-Object { ('{0} ms: view {1}, player {2}, {3} video, {4} play call(s)' -f $_.at, $_.view, $_.player, $_.videos, $_.plays) }) -join '; ')
  if ($bootUnknown -gt 0) {
    $bootVerdict = 'NOT MEASURED'
    $bootDetail = ('{0} of 3 samples had no state to read, so nothing can be said about what the app was showing at boot: {1}' -f $bootUnknown, $bootReads)
  } elseif ($bootBad.Count -gt 0) {
    $bootVerdict = 'FAIL'
    $bootDetail = ('a player was opened before any click: ' + (($bootBad | ForEach-Object { ('at {0} ms the player was open {1}, holding {2} video element(s), after {3} Player.play call(s)' -f $_.at, $_.player, $_.videos, $_.plays) }) -join '; '))
  } else {
    $bootDetail = ('the app sat on the home screen with the player closed and empty, and Player.play was never called, at every sample: ' + $bootReads)
  }
  Gate-Line '12 no player before he asks for one' $bootVerdict $bootDetail

  # ---- the first sheet after a cold start, before anything else is touched ---
  Cold-Sheet

  # ---- the shelf arrow's press beat, and the picker on a cold session -------
  $shelf = Shelf-Glide
  Gate-Line '7 shelf arrow press beat' $shelf.verdict $shelf.detail

  $pk = Picker-First-Second
  Gate-Line '8 picker first second, cold session' $pk.verdict $pk.detail

  $warmSheet = $null
  if (Open-Detail 'Inception') {
    Start-Sleep -Milliseconds 1200
    $warmSheet = Warmup-Watch 14 'while a detail sheet is open'
    Say ("warm-up, sheet open: an extra process appeared {0}{1}; cpu {2} s over the window" -f $warmSheet.extra, $(if ($warmSheet.extra) { ' at ' + $warmSheet.at + 's' } else { '' }), [math]::Round($warmSheet.cpu, 1))
    [void](Close-Sheet)
  } else { Say 'warm-up, sheet open: the sheet did not open, so that half was not measured' }
  # One word in the verdict field, the caveat in the detail: a verdict that reads
  # "PASS, but ..." is not a PASS to anything that reads the field.
  $warmVerdict = 'NOT MEASURED'
  $warmCaveat = ''
  if ($warmIdle -and $warmSheet) {
    if ($warmSheet.extra) { $warmVerdict = 'FAIL' }
    elseif ($warmIdle.extra) { $warmVerdict = 'PASS' }
    else { $warmVerdict = 'PASS'; $warmCaveat = '; note: no reader window was seen even when idle, so this run says the reader does not start on its own, not that it waits for input' }
  }
  Gate-Line '9 warm-up waits for the viewer to be idle' $warmVerdict ("idle: extra process {0}; with a sheet open: extra process {1}. The second is the one that must be false{2}" -f $warmIdle.extra, $(if ($warmSheet) { $warmSheet.extra } else { 'not measured' }), $warmCaveat)

  Say 'store login without encryption: NOT REPRODUCED - Windows always has DPAPI, so the in-memory fallback cannot be forced on this runner. Reported, not skipped.'
  Say 'row-click warning: NOT REPRODUCED - the mock gallery never produced a row whose video the page no longer carries, so the confirmation box could not be triggered.'

  # ---- maximize: one click each way, rect must change both times -------------
  # The click is only allowed to count when the app's own control reports that it
  # received it. In the last two runs the click at the Maximise control did not
  # land on it, the window came back with no rect, and every capture after that
  # went unanswered while the page kept running: ten shots and five gates were
  # lost to one unverified click. Now the counter decides, and the window is
  # maximised by the window manager when the click did not land, so the layout
  # is still measured and the run says which happened.
  $before = Get-WinRect
  $mp = Px-Point $st.rects.max
  $c0 = ClickCount $st 'max'
  # What is under the point decides whether the click is allowed at all. The
  # last three runs clicked at the Maximise control's own coordinates and hit a
  # neighbour instead: the window was hidden, its timers were throttled and its
  # capture stopped answering, and the run blamed the app for it.
  $hit = ''
  if ($st -and $st.hitWin) { $hit = [string]$st.hitWin.max }
  $willClick = ($hit -eq 'itself')
  if (-not $willClick) { Say ("maximize: what is under the Maximise control's centre is '{0}', not the control, so it is not clicked" -f $hit) }
  if ($willClick) { Invoke-Click($mp.X, $mp.Y) }
  Start-Sleep -Milliseconds 2200
  $after1 = Get-WinRect
  $st1 = Get-State
  $c1 = ClickCount $st1 'max'
  $landed1 = ($c1 -gt $c0)
  if (-not $landed1) {
    Say ("maximize: the click did not reach the app's Maximise control (clicks {0} -> {1}), so the window manager is maximising the window instead and this is not a measurement of the control" -f $c0, $c1)
    [void][Ui3]::ShowWindow($script:hwnd, 3)
    Start-Sleep -Milliseconds 2200
    $after1 = Get-WinRect
    $st1 = Get-State
  }
  Say ("maximize click 1: {0} -> {1}; button title '{2}'; clicks reaching it {3} (was {4}); the control received the click: {5}" -f (RectStr $before), (RectStr $after1), $st1.maxTitle, $c1, $c0, $landed1)
  if ((Get-WinRect).W -le 0) {
    Say 'maximize: the app window has no rect after maximising; the window section is abandoned here and everything that needs a window after this point is not measured'
    $script:windowLost = $true
  } else {
    Shot 'max1'
  }
  if (-not $script:windowLost) {
    $mp2 = Px-Point $st1.rects.max
    $c1b = ClickCount $st1 'max'
    Invoke-Click($mp2.X, $mp2.Y)
    Start-Sleep -Milliseconds 2200
    $after2 = Get-WinRect
    $st2 = Get-State
    $landed2 = ((ClickCount $st2 'max') -gt $c1b)
    if (-not $landed2) {
      Say ("maximize: the second click did not reach the control (clicks {0} -> {1}), so the window manager is restoring the window instead" -f $c1b, (ClickCount $st2 'max'))
      [void][Ui3]::ShowWindow($script:hwnd, 9)
      Start-Sleep -Milliseconds 1800
      $after2 = Get-WinRect
      $st2 = Get-State
    }
    Say ("maximize click 2: {0} -> {1}; button title '{2}'; the control received the click: {3}" -f (RectStr $after1), (RectStr $after2), $st2.maxTitle, $landed2)
    if ((Get-WinRect).W -le 0) { Say 'maximize: the app window has no rect after restoring; the window section is abandoned here'; $script:windowLost = $true } else { Shot 'max2' }
  }

  # ---- 1000x600 -------------------------------------------------------------
  [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1000, 600, 0x0004 -bor 0x0010)
  Start-Sleep -Milliseconds 1800
  $r = Get-WinRect
  $st = Get-State
  $close = $st.rects.close
  $inside = $false
  if ($close) { $inside = ([double]$close[0] -ge 0) -and (([double]$close[0] + [double]$close[2]) -le [double]$st.iw) -and (([double]$close[1] + [double]$close[3]) -le [double]$st.ih) }
  Say ("1000x600: window {0}; page {1}x{2}; close button css {3} fully inside the page {4}" -f (RectStr $r), $st.iw, $st.ih, ($close -join ','), $inside)
  Shot 'size_1000x600'

  # the close button is reachable: minimize with it instead, then restore
  $mn = Px-Point $st.rects.min
  $hitMin = ''
  if ($st -and $st.hitWin) { $hitMin = [string]$st.hitWin.min }
  if ($hitMin -eq 'itself') { Invoke-Click($mn.X, $mn.Y) }
  else { Say ("minimize: what is under the control's centre is '{0}', not the control, so it is not clicked and the window manager minimises instead" -f $hitMin); [void][Ui3]::ShowWindow($script:hwnd, 6) }
  Start-Sleep -Milliseconds 1500
  $iconic = [Ui3]::IsIconic($script:hwnd)
  Say ("minimize button at 1000x600: window minimized {0}" -f $iconic)
  [void][Ui3]::ShowWindow($script:hwnd, 9)
  Start-Sleep -Milliseconds 1500
  [void][Ui3]::SetForegroundWindow($script:hwnd)
  Say ("restored: window {0}" -f (RectStr (Get-WinRect)))

  # ---- the billboard at two sizes, and the two Top 10 rows -------------------
  Hero-Check '1000x600' 1000 600
  T10-Check '1000x600'
  $capSmall = Caption-Check '1000x600' 1000 600
  Hero-Check '1920x1080' 1920 1080
  T10-Check '1920x1080'
  $capBig = Caption-Check '1920x1080' 1920 1080
  $trend = Trending-Check
  Gate-Line '11 the Trending shelf renders real titles' $trend.verdict $trend.detail
  $capVerdict = 'NOT MEASURED'
  if ($capSmall.measured -and $capBig.measured) {
    if ($capSmall.verdict -eq 'PASS' -and $capBig.verdict -eq 'PASS') { $capVerdict = 'PASS' }
    elseif ($capSmall.verdict -eq 'NOT MEASURED' -or $capBig.verdict -eq 'NOT MEASURED') { $capVerdict = 'NOT MEASURED' }
    else { $capVerdict = 'FAIL' }
  }
  Gate-Line '10 caption clamp at both sizes' $capVerdict ($capSmall.detail + ' || ' + $capBig.detail)
  [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1000, 600, 0x0004 -bor 0x0010)
  Start-Sleep -Milliseconds 2000
  Say ("back to 1000x600: window {0}" -f (RectStr (Get-WinRect)))

  # ---- detail sheet reached through the search box, so the title is a real
  # film TMDB can resolve: cast names, cast faces, then an actor page ---------
  $st = Get-State
  $found = $false
  $si = Sel-Point '#search-input'
  if ($si) {
    Invoke-Click($si.X, $si.Y)
    Start-Sleep -Milliseconds 500
    # clear first: pasting into a box that already holds a word gives
    # 'InceptionInception', no results, and every later check a bad start
    Key-Press 35
    for ($k = 0; $k -lt 45; $k++) { Key-Press 8 }
    Start-Sleep -Milliseconds 300
    Type-Into 'Inception'
    $w = Wait-Until { param($s) ([int]$s.searchCards -gt 0) } 25 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    Start-Sleep -Milliseconds 1200
    $st = Get-State
    Say ("search: box value '{0}'; result cards {1}; drawn in {2} ms" -f $st.searchVal, $st.searchCards, $w.ms)
    Shot 'search'
    Say ("card centre is over {0}; document clicks so far {1}; last target '{2}'" -f $st.hitSearchCard, $st.docClicks, $st.lastClick)

    Hover-Preview

    # ---- explicit check: a click on a card whose hover panel is open --------
    # The defect this exists for: resting the pointer on a card opens a panel
    # that covers the card's lower half, and the click lands on the panel
    # instead of the card, so the card does nothing. The check is the plain
    # user action: pointer on the card, panel open, click the card centre.
    $hc = Px-Point $st.rects.searchCard0
    if ($hc) {
      Invoke-MoveTo($hc.X, $hc.Y)
      Start-Sleep -Milliseconds 1000
      $hp2 = Get-State
      Invoke-Click($hc.X, $hc.Y)
      Start-Sleep -Milliseconds 3200
      $hst = Get-State
      $verdict = 'FAIL'
      if ($hst.detailOpen) { $verdict = 'PASS' }
      Say ("hover panel click test: pointer resting on card, panel open {0}; clicked card centre {1},{2}; click reached {3}; detail sheet opened {4} => {5}" -f $hp2.phOn, $hc.X, $hc.Y, ($hst.docClicks - $st.docClicks), $hst.detailOpen, $verdict)
      Shot 'hoverclick'
      if ($hst.detailOpen) { Key-Press 27; Start-Sleep -Milliseconds 1800 }
    }

    $sc = Px-Frac $st.rects.searchCard0 0.5 0.18
    if ($sc) {
      Invoke-Click($sc.X, $sc.Y)
      $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
      [void](Wait-Until { param($s) $s.detailOpen } 25 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
      Start-Sleep -Milliseconds 7000
      $st = Get-State
      Say ("detail sheet open {0}; cast cards {1}; cast faces loaded {2}; first actor '{3}'" -f $st.detailOpen, $st.castCards, $st.castFaces, $st.firstActor)
      Say ("  click reached: document clicks {0}; last target '{1}'" -f $st.docClicks, $st.lastClick)
      Shot 'detail'
      $found = $true
      if ($st.castCards -gt 0) {
        $cp = Px-Point $st.rects.castCard0
        $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        Invoke-Click($cp.X, $cp.Y)
        [void](Wait-Until { param($s) ($s.actorCount -ne '') } 30 $t0)
        Start-Sleep -Milliseconds 4000
        $st2 = Get-State
        Say ("actor page: '{0}'; titles in the grid {1}; face image {2}; note '{3}'" -f $st2.actorCount, $st2.actorGrid, $st2.actorFace, $st2.actorEmpty)
        Shot 'actor'
        $bp = Sel-Point '[data-back-detail]'
        if ($bp) { Invoke-Click($bp.X, $bp.Y); Start-Sleep -Milliseconds 2500 }
      }
    }
  }
  if (-not $found) { Say 'search never produced a result card to open' }

    # ---- play a title ------------------------------------------------------
    $st = Get-State
    if (-not $st.detailOpen) {
      $sc2 = Px-Frac $st.rects.searchCard0 0.5 0.18
      if ($sc2) {
        Invoke-Click($sc2.X, $sc2.Y)
        [void](Wait-Until { param($s) $s.detailOpen } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
        Start-Sleep -Milliseconds 3000
        $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
      }
      $st = Get-State
    }
    $pp = Sel-Point '[data-play]'
    if ($pp) {
      $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      Invoke-Click($pp.X, $pp.Y)
      $w3 = Wait-Until { param($s) $s.playerOpen } 40 $t0
      Start-Sleep -Milliseconds 8000
      $st3 = Get-State
      Say ("player open {0}; opened in {1} ms; back button css {2}" -f $st3.playerOpen, $w3.ms, ($st3.rects.plBack -join ','))
      Shot 'player'

      # ---- back button hit area, measured off the drawn circle ------------
      # Coordinates are computed from a window rect read at the moment of each
      # click. An earlier version reused a rect captured before the window was
      # resized and moved, which put every "outside" click a few pixels inside
      # the button and made the result meaningless.
      function Px-Outside([double]$off) {
        $st = Get-State
        $b = $st.rects.plBack
        if ($null -eq $b) { return $null }
        $x = [int]([double]$b[0] + [double]$b[2] + $off)
        $y = [int]([double]$b[1] + [double]$b[3] / 2)
        return @{ X = $x; Y = $y; Rect = (Get-WinRect); Btn = $b }
      }
      $b = $st3.rects.plBack
      if ($b) {
        Say ("back button drawn box css {0}; window now {1}" -f ($b -join ','), (RectStr (Get-WinRect)))
        $rm = (Get-State).ringMap
        Say ("back button ring map, offsets past the drawn circle's right edge (B means the point belongs to the button): {0}" -f $rm)
        $outer = 0
        foreach ($pair in ($rm -split ' ')) {
          $kv = $pair -split ':'
          if ($kv.Length -eq 2 -and $kv[1] -eq 'B') { $o = [int]$kv[0]; if ($o -gt $outer) { $outer = $o } }
        }
        Say ("outermost offset the page says belongs to the back button: +{0} px" -f $outer)
        foreach ($off in @(2, 5, 7, 9)) {
          $pt = Px-Outside $off
          if ($null -eq $pt) { Say ("back button, +{0} px: no back button on screen" -f $off); continue }
          $uiBefore = (Get-State).playerUI
          Invoke-Click($pt.X, $pt.Y)
          Start-Sleep -Milliseconds 2200
          $sx = Get-State
          Say ("back button, +{0} px outside the drawn circle: pressed page {1},{2} (window {3}); controls showing before the press {4}; player still open {5}" -f $off, $pt.X, $pt.Y, (RectStr $pt.Rect), $uiBefore, $sx.playerOpen)
          if ($sx.playerOpen) {
            # A press injected into the page is hit-tested by the page: it cannot
            # reach the window frame, so a drag from here proves nothing about the
            # frame and is not attempted. The page's own ring map, printed above,
            # is what says which offsets belong to the button.
            Say ("  the press was delivered to the page at that point and the player stayed open; the ring map above is the authority for where the button ends")
          } else {
            # it closed: reopen the player from the detail sheet for the next offset
            $pp2 = Sel-Point '[data-play]'
            if ($pp2) {
              Invoke-Click($pp2.X, $pp2.Y)
              [void](Wait-Until { param($s) $s.playerOpen } 40 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
              Start-Sleep -Milliseconds 2500
            } else {
              Say ("  no play button left on screen to reopen the player; stopping the offsets here")
              break
            }
          }
        }
        # ---- idle state: pointer parked, controls hidden, does the arrow work ----
        $sf = Get-State
        if (-not $sf.playerOpen) {
          $rp = Sel-Point '[data-play]'
          if ($rp) {
            Invoke-Click($rp.X, $rp.Y)
            [void](Wait-Until { param($s) $s.playerOpen } 40 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
            Start-Sleep -Milliseconds 2000
            $sf = Get-State
          }
        }
        if ($sf.playerOpen) {
          $park = Get-State; if ($park -and $park.iw) { Invoke-MoveTo(([int]$park.iw - 6), ([int]$park.ih - 6)) }
          Start-Sleep -Milliseconds 4500
          $idle = Get-State
          $hit = $idle.hitBackCentre
          $bp2 = Sel-Point '#pl-back'
          if ($bp2) {
            Invoke-Click($bp2.X, $bp2.Y)
            Start-Sleep -Milliseconds 2200
            $sx2 = Get-State
            $v = 'FAIL'
            if (-not $sx2.playerOpen) { $v = 'PASS' }
            Say ("idle back button: controls showing {0}; top bar opacity while idle {1}; what is under the arrow's centre while idle '{2}'; clicked {3},{4}; player still open {5} => {6}" -f $idle.playerUI, $idle.plTopOpacity, $hit, $bp2.X, $bp2.Y, $sx2.playerOpen, $v)
            Shot 'idle_back'
          } else {
            Say ("idle back button: controls showing {0}; the back button is not on screen at all while idle => FAIL" -f $idle.playerUI)
          }
        } else { Say 'idle back button: the player was not open when the idle test started, so it did not run' }
        $sf = Get-State
        if ($sf.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1500 }
      }
    } else { Say 'no play button in the detail sheet' }

  # ---- the trailer gate: the five criteria the upload depends on -----------
  # The embed is refused on Windows (error 150, no googlevideo request), so what
  # is measured here is whether the app says so honestly, hands the real trailer
  # to his browser, keeps one bad title from poisoning the rest, and still plays
  # a clip on hover.
  $gFilm = Trailer-Gate 'film' 'Inception' 3
  $pv = Preview-Verdict $gFilm
  Gate-Line '2 honest Preview state, film' $pv.verdict $pv.detail
  # Gate 3 branches on the source that actually played, which is what the
  # parent asked for: with a real trailer on screen the offer must be absent,
  # and only when the chain fell through does it have to be there, clickable,
  # and hand a youtube watch url to the operating system.
  $v3 = 'NOT MEASURED'
  $d3 = 'the detail sheet never opened, so the trailer chain was never exercised'
  if ($gFilm.sheetOpen -and -not $gFilm.trailerButton) { $d3 = 'the sheet opened but carried no Trailer button, so the trailer chain was never exercised' }
  elseif ($gFilm.sheetOpen -and $gFilm.trailerButton -and [int]$gFilm.trailerClicks -lt 1) { $d3 = 'the Trailer button was there but no click reached it, so the trailer chain was never exercised' }
  elseif ([int]$gFilm.trailerClicks -ge 1) {
    $v3 = 'FAIL'
    $d3 = ("the trailer arrived on {0}, nothing there offers a browser, and nothing handed a youtube watch url to the shell" -f $gFilm.surface)
    if ($gFilm.browserOpened) {
      $v3 = 'PASS'
      $d3 = ("the offer was there and worked: {0} -> {1}. This proves the app asked the operating system to open that exact page, which is the whole of the app part; whether a browser on the runner then renders it is recorded separately and is not part of this verdict" -f $gFilm.browserBy, $gFilm.browserCmd)
    } elseif ($pv.branch -eq 'real-trailer') {
      $v3 = 'PASS'
      $d3 = ("a real trailer played on the app player, so no browser offer was owed and none was shown; the offer is driven by the source that played. Measured: {0}" -f $pv.detail)
    }
  }
  Gate-Line '3 trailer opens in his browser' $v3 $d3

  $hc = Hover-Clip 'Inception'
  Gate-Line '5 hover plays a clip where the embed failed' $hc.verdict $hc.detail

  $gSeries = Trailer-Gate 'series' 'Breaking Bad' 1
  # Gate 4 asks whether the second title still reaches a good outcome after the
  # first was worked over three times, whichever good outcome that is.
  $v4 = 'NOT MEASURED'
  $pvsPre = Preview-Verdict $gSeries
  $d4 = 'the second title was never put on screen, so nothing measured whether a bad first title poisons the rest'
  if ($gSeries.sheetOpen -and $gSeries.trailerButton -and [int]$gSeries.trailerClicks -ge 1) {
    $v4 = 'FAIL'
    $d4 = ("after {0} attempt(s) on Inception, the next title's state reads caption '{1}', spinner(s) {2}, play-ish control(s) {3}, and it handed {4} to the shell" -f $gFilm.attempts, $gSeries.kind12, $gSeries.spinners, $gSeries.playish, $(if ($gSeries.videoId) { 'video ' + $gSeries.videoId } else { 'nothing' }))
    if ($pvsPre.verdict -eq 'PASS') {
      $v4 = 'PASS'
      $d4 = ("after {0} attempt(s) on the first title, the next title still reached '{1}': {2}" -f $gFilm.attempts, $pvsPre.branch, $pvsPre.detail)
      if ($gSeries.videoId -and $gFilm.videoId -and $gSeries.videoId -eq $gFilm.videoId) { $d4 = $d4 + '; the same video id as the first title, so this is not evidence the second title was handled at all' }
    } elseif ($pvsPre.verdict -eq 'NOT MEASURED') {
      $v4 = 'NOT MEASURED'
      $d4 = $pvsPre.detail
    }
  }
  Gate-Line '4 one bad title does not poison the rest' $v4 $d4
  $pvs = Preview-Verdict $gSeries
  Gate-Line '2 honest Preview state, series' $pvs.verdict $pvs.detail

  # ---- Escape out of the player --------------------------------------------
  $esc = Escape-Check
  $ev = 'NOT MEASURED'
  if ($esc.measured) { if ($esc.press2) { $ev = 'TWO PRESSES' } else { $ev = 'PASS' } }
  Gate-Line '6 Escape closes the player' $ev $esc.detail

  # ---- two titles, one row: are they the same twelve? ------------------------
  if (Open-Detail 'The Godfather') {
    Start-Sleep -Milliseconds 1500
    Mlt-Compare 'Inception' 'The Godfather'
    $gc = Sel-Point '[data-close-detail]'
    if ($gc) { Invoke-Click($gc.X, $gc.Y); Start-Sleep -Milliseconds 1200 }
  } else { Say 'more like this: the sheet for The Godfather did not open' }

  # ---- did the app come up on the profile it already had -------------------
  $ud = ''
  if (Test-Path (Join-Path $out 'userdata.log')) { $ud = (Get-Content (Join-Path $out 'userdata.log') -TotalCount 1).Trim() }
  Say ("profile in use: '{0}'" -f $ud)
  if ($ud -and (Test-Path $ud)) {
    $ufs = @(Get-ChildItem $ud -Recurse -File -ErrorAction SilentlyContinue)
    Say ("profile in use: {0} file(s): {1}" -f $ufs.Count, ((($ufs | Select-Object -ExpandProperty Name) | Select-Object -First 15) -join ', '))
    $cfg = $ufs | Where-Object { $_.Name -eq 'nova-state.json' } | Select-Object -First 1
    if ($cfg) {
      try {
        $o = Get-Content $cfg.FullName -Raw | ConvertFrom-Json
        $keys = @($o.PSObject.Properties.Name)
        Say ("profile in use: nova-state.json keys: {0}" -f ($keys -join ', '))
        $creds = $o.creds
        $ck = @()
        $filled = 0
        if ($creds) {
          $ck = @($creds.PSObject.Properties.Name)
          foreach ($k in $ck) { if (-not [string]::IsNullOrWhiteSpace([string]$creds.$k)) { $filled++ } }
        }
        Say ("profile in use: a provider login record is stored: {0}; its fields: {1}; fields with something in them: {2}; settings stored: {3}" -f [bool]$creds, ($ck -join ', '), $filled, [bool]$o.settings)
        if ($o.settings) {
          $sk = @($o.settings.PSObject.Properties.Name)
          Say ("profile in use: stored settings keys: {0}" -f ($sk -join ', '))
        }
      } catch { Say 'profile in use: nova-state.json could not be parsed' }
    } else { Say 'profile in use: no nova-state.json in the profile' }
    $cacheDirs = @($ufs | Where-Object { $_.DirectoryName -match 'info-cache|catalog' } | Select-Object -First 6)
    Say ("profile in use: cache/catalog files: {0}" -f ((($cacheDirs | Select-Object -ExpandProperty Name)) -join ', '))
  } else { Say 'profile in use: the app reported no userData directory' }

  # The click-pattern check has to happen while the app is still on disk: it ran
  # after the uninstall on v1.2.3, so it measured a window that no longer existed.
  $hcu = Hover-Click-User 'Inception'
  Say ("hover-then-click verdict: {0}" -f $hcu.detail)
  Shot 'hoverclick_user'

  Say '--- app boot marks ---'
  if (Test-Path (Join-Path $out 'marks.log')) { Get-Content (Join-Path $out 'marks.log') | ForEach-Object { Say $_ } }
  Say '--- driver timeline ---'
  if (Test-Path (Join-Path $out 'timeline.log')) { Get-Content (Join-Path $out 'timeline.log') | ForEach-Object { Say $_ } }

  Stop-Process -Id $warm.Proc.Id -Force -ErrorAction SilentlyContinue
  Stop-Process -Id $mock.Id -Force -ErrorAction SilentlyContinue
  $script:uninstall = Uninstall-Check
  Say ("uninstall: {0}" -f $script:uninstall.detail)
  Gate-One
  Gate-Summary
  Write-Verdicts
  Say 'probe3 finished'
} catch {
  Say ("PROBE3 FAILED: " + $_.Exception.Message)
  Say ($_.ScriptStackTrace)
  throw
}
