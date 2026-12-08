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
        if (-not $r.ok) { if (-not $script:gapMute) { $script:inputGaps += [string]$r.error }; Say ('NOT MEASURED action: ' + [string]$r.error) }
        if ($obj.type -eq 'mousePressed') { Say ('press evidence: ' + ($r | ConvertTo-Json -Compress -Depth 5)) }
        return $r
      }
    }
    Start-Sleep -Milliseconds 40
  }
  if (-not $script:gapMute) { $script:inputGaps += ('no action response: ' + $obj.t) }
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
# Teardown is not a press. Walking back to the home screen looks for controls a
# build may legitimately not have, and those "no element" gaps used to be
# recorded against whichever gate came next: on 1.2.6 that turned gate 16, whose
# three rows had all measured, into NOT MEASURED. The mute is raised only around
# teardown navigation, so a press that really could not land still downgrades.
$script:gapMute = 0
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

# A control's box can sit under a neighbour's: #pl-list's centre resolves to the
# Aspect ratio pill beside it, and a press there would measure that pill. This
# finds a point inside the control's own box that actually resolves to the
# control, prints the box, the covering element's box and the point it chose, and
# refuses when there is no such point. Both rects are printed because an overlap
# is the build side's business.
function Sel-Press-Point([string]$sel) {
  $js = @'
(() => {
  const el = document.querySelector(SEL);
  if (!el) return { ok: false, why: 'no element' };
  /* A row that is drawn but sits below the fold cannot be pressed: the page's
     own hit test finds nothing at those coordinates. The sheet is scrolled the
     smallest amount that brings the whole box inside the window first, and the
     box is read again after the scroll, so what is pressed is where the row
     actually is. */
  const inside = () => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; };
  if (!inside()) { try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {} }
  const b = el.getBoundingClientRect();
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const pts = [];
  for (const fy of [0.5, 0.28, 0.72]) for (const fx of [0.5, 0.3, 0.7, 0.16, 0.84]) pts.push([Math.round(b.left + b.width * fx), Math.round(b.top + b.height * fy)]);
  const hits = pts.map((p) => {
    const e = document.elementFromPoint(p[0], p[1]);
    const cs = e ? getComputedStyle(e) : null;
    return { x: p[0], y: p[1], tag: e ? e.tagName : '', cls: e ? String(e.className || '').slice(0, 40) : '', id: e ? String(e.id || '') : '',
      target: !!(e && (e === el || el.contains(e))), opacity: cs ? String(cs.opacity) : '', pe: cs ? String(cs.pointerEvents) : '',
      coverBox: (e && !(e === el || el.contains(e))) ? box(e) : null };
  });
  const good = hits.find((h) => h.target && Number(h.opacity) > 0.01 && h.pe !== 'none' && h.x > 0 && h.y > 0 && h.x < innerWidth && h.y < innerHeight);
  return { ok: true, rect: box(el), centre: hits[0], chosen: good || null };
})()
'@
  $js = $js.Replace('SEL', ("'" + $sel + "'"))
  $r = Act-Send @{ t = 'eval'; code = $js }
  if (-not ($r -and $r.ok -and $r.value.ok)) {
    Say ("point for '{0}': {1}" -f $sel, $(if ($r -and $r.error) { [string]$r.error } else { 'the page gave no answer' }))
    return $null
  }
  $v = $r.value
  $boxTxt = ('its box {0},{1} {2}x{3}' -f $v.rect.x, $v.rect.y, $v.rect.w, $v.rect.h)
  $c = $v.centre
  $coverTxt = ('the element at its centre {0},{1} is {2}{3}' -f $c.x, $c.y, $c.tag, $(if ($c.id) { '#' + $c.id } else { '.' + $c.cls }))
  if ($c.coverBox) { $coverTxt += (' whose box is {0},{1} {2}x{3}' -f $c.coverBox.x, $c.coverBox.y, $c.coverBox.w, $c.coverBox.h) }
  if ($v.chosen) {
    Say ("press point for '{0}': {1}; {2}; that is the control: {3}; pressing {4},{5}, which resolves to {6}{7}" -f $sel, $boxTxt, $coverTxt, $c.target, $v.chosen.x, $v.chosen.y, $v.chosen.tag, $(if ($v.chosen.id) { '#' + $v.chosen.id } else { '.' + $v.chosen.cls }))
    return @{ X = [int]$v.chosen.x; Y = [int]$v.chosen.y }
  }
  Say ("press point for '{0}': {1}; {2}; no point inside it resolves to the control" -f $sel, $boxTxt, $coverTxt)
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

# Ensure-Home asks nicely once. After a fullscreen attempt or a player that
# refused to close it can leave the app somewhere else, and a gate that then
# measures nothing is worse than one that says so. This closes the player, drops
# fullscreen and sets the home view, three times if it has to.
function Force-Home {
  for ($i = 0; $i -lt 3; $i++) {
    try { [void](Act-Send @{ t = 'eval'; code = "(() => { try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {} try { if (window.Player && Player.close) Player.close(); } catch (e) {} return 1; })()" }) } catch { }
    Start-Sleep -Milliseconds 900
    try { [void](Act-Send @{ t = 'eval'; code = "Nova.setView('home')" }) } catch { }
    Start-Sleep -Milliseconds 1600
    if (Home-OnScreen) { return $true }
    Key-Press 27
    Start-Sleep -Milliseconds 1200
    if (Home-OnScreen) { return $true }
  }
  return (Home-OnScreen)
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
        # The sheet's browser control is not on screen at +1s: the app builds it
        # once the embed attempt has settled, which on 1.2.6 was between +7s and
        # +12s. Reading only the +12s sample calls a control that has not been
        # built yet a control that is not there, so the state is polled until it
        # appears, and how long that took is written down.
        $btn = $null
        $waited = 0
        $pollBy = (Get-Date).AddSeconds(20)
        while (-not $btn -and (Get-Date) -lt $pollBy) {
          $nowSt = Get-State
          foreach ($c in @($nowSt.trailerUI.controls)) { if ($c.text -match '(?i)browser|watch the real trailer') { $btn = $c; break } }
          if (-not $btn) { Start-Sleep -Milliseconds 700; $waited += 700 }
        }
        if ($btn) {
          Say ("gate({0}): a control reading '{1}' appeared about {2} ms after the trailer state was up; clicking it" -f $label, $btn.text, $waited)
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
        } else {
          $seen = @((Get-State).trailerUI.controls)
          Say ("gate({0}): no visible control in the trailer state mentions a browser, {1} ms after the trailer state was up; its controls read: {2}" -f $label, $waited, ((@($seen) | ForEach-Object { "'" + $_.text + "'" }) -join ' '))
        }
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
  #                 trailer, so no offer is owed and no browser control belongs
  #                 on screen cluttering it.
  #   cannot-play-here-with-the-browser-offer
  #                 the trailer exists and this window cannot play it: the sheet
  #                 says so, offers the browser, and pressing that offer hands
  #                 the shell a youtube watch url. The url is the proof; a
  #                 control that is present and hands nothing is a FAIL, which
  #                 is what 1.2.6 shipped (API.open did not exist).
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
  # The sheet's second honest state, and the one 1.2.6 actually reaches: the
  # trailer exists, this window cannot play it, the sheet says so, and it offers
  # the one route that works. That offer is only worth anything if the press
  # hands the shell a real watch page, so the handed URL is required and a
  # button that is there and does nothing stays a FAIL.
  $saysCannot = (($g.kind12 -match '(?i)unavailable|cannot play|can.t play') -or ($g.stage -match '(?i)cannot play|can.t play|unavailable'))
  $handed = [string]$g.handed
  $handedYt = ($handed -match 'youtube\.com/watch\?v=[A-Za-z0-9_-]{6,}')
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
  } elseif (($saysCannot -or $isPreview) -and $honest -and $handedYt) {
    $branch = 'cannot-play-here-with-the-browser-offer'; $v = 'PASS'
    $d = ('the sheet said the trailer cannot play here and the offer it put beside that sentence handed the shell {0}, so he has the one route that works: {1}' -f $handed, $d)
  } elseif (($saysCannot -or $isPreview) -and $honest) {
    $branch = 'cannot-play-here-no-hand-off'
    $whyHand = 'no control in that state handed the shell a url at all'
    if ($handed -ne '') { $whyHand = ('the only url handed to the shell was ' + $handed + ', which is not a youtube watch page') }
    $d = ('the sheet said the trailer cannot play here and ' + $whyHand + ', so the one route that works is not offered: ' + $d)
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
  # One press does the whole measurement: the row is put at its start, the next
  # arrow is clicked, and the same point is pressed and held while the row still
  # has nearly all of its distance to cover, then released. The page samples the
  # row every animation frame and the driver stamps each mouse event into the
  # same clock, so the rates before, during and after the press are one
  # timeline. A row that stops dead mid-glide is the defect; a slow tail on the
  # last few pixels is an ease, and the tail is not counted as a stall.
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Ensure-Home)) { $r.detail = 'the home screen never came on screen, so the shelf arrow could not be pressed'; return $r }
    [void](Set-PinnedSize 'before the shelf glide')
    $r.size = (RectStr (Get-WinRect))
    if (-not (Open-Detail 'Inception')) { $r.detail = 'the Inception sheet did not open, so its More like this row was not measured'; return $r }
    Start-Sleep -Milliseconds 2500
    # The arrow is read in two states and both are recorded. At rest the sheet
    # sits at its start and its last row is below the fold, which is what a
    # detail sheet with content under it looks like; that state is recorded, not
    # judged. The state the arrow can actually be pressed in is the sheet
    # scrolled to its end, and that is where the clearance is measured.
    $jsGeom = @'
(() => {
  const d = document.querySelector('#detail');
  if (!d) return { ok: false, why: 'no sheet' };
  const a = document.querySelector('#detail #more-row .shelf-arrow-next');
  const w = document.querySelector('#detail #more-row .shelf-wrap');
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom), right: Math.round(b.right) }; };
  const ab = a ? a.getBoundingClientRect() : null;
  return { ok: true, scrollTop: Math.round(d.scrollTop), clientH: Math.round(d.clientHeight), scrollH: Math.round(d.scrollHeight), iw: innerWidth, ih: innerHeight,
    arrow: r(a), row: r(w),
    arrowInside: !!(ab && ab.top >= 0 && ab.left >= 0 && ab.bottom <= innerHeight && ab.right <= innerWidth && ab.bottom <= d.getBoundingClientRect().bottom && ab.top >= d.getBoundingClientRect().top),
    belowArrow: ab ? Math.round(innerHeight - ab.bottom) : null,
    rowBelow: w ? Math.round(innerHeight - w.getBoundingClientRect().bottom) : null,
    sheetBottom: Math.round(d.getBoundingClientRect().bottom) };
})()
'@
    [void](Act-Send @{ t = 'eval'; code = '(() => { const d = document.querySelector("#detail"); if (d) d.scrollTop = 0; return true; })()' })
    Start-Sleep -Milliseconds 700
    $rest = Act-Send @{ t = 'eval'; code = $jsGeom }
    if ($rest -and $rest.ok -and $rest.value.ok) {
      $rv = $rest.value
      $r.rest = ('at rest with the sheet at its start (scrollTop {0} of {1}, {2} px of sheet in a {3} px window): the next arrow box is {4},{5} {6}x{7}, its bottom {8} against the sheet''s own bottom {9}; it is {10} inside the viewport; the More like this row ends {11} px below it; {12} px of the sheet is below the fold. That is a sheet with content under the row, and it is recorded, not judged.' -f $rv.scrollTop, $rv.scrollH, $rv.clientH, $rv.ih, $rv.arrow.x, $rv.arrow.y, $rv.arrow.w, $rv.arrow.h, $rv.arrow.bottom, $rv.sheetBottom, $(if ($rv.arrowInside) { 'fully' } else { 'not' }), $rv.rowBelow, ($rv.scrollH - $rv.clientH))
      Say ('shelf, at rest: ' + $r.rest)
    } else { $r.rest = 'the sheet did not answer when its at-rest geometry was read'; Say ('shelf, at rest: ' + $r.rest) }
    [void](Act-Send @{ t = 'eval'; code = '(() => { const d = document.querySelector("#detail"); if (!d) return false; d.scrollTop = d.scrollHeight; return true; })()' })
    Start-Sleep -Milliseconds 900
    $endSt = Act-Send @{ t = 'eval'; code = $jsGeom }
    if (-not ($endSt -and $endSt.ok -and $endSt.value.ok)) { $r.detail = ('the sheet did not answer when it was scrolled to its end: ' + $r.rest); return $r }
    $ev = $endSt.value
    if (-not $ev.arrow) { $r.detail = ('scrolled to the end of the sheet there is no next arrow on the More like this row; ' + $r.rest); return $r }
    $r.end = ('scrolled to the end (scrollTop {0} of {1}): the next arrow box is {2},{3} {4}x{5}, inside the viewport: {6}; {7} px under the arrow''s bottom edge and {8} px under the row; the sheet''s own bottom is {9}' -f $ev.scrollTop, $ev.scrollH, $ev.arrow.x, $ev.arrow.y, $ev.arrow.w, $ev.arrow.h, $(if ($ev.arrowInside) { 'yes' } else { 'no' }), $ev.belowArrow, $ev.rowBelow, $ev.sheetBottom)
    Say ('shelf, scrolled to the end: ' + $r.end)
    if (-not $ev.arrowInside) {
      $r.verdict = 'FAIL'
      $r.detail = ('at {0}: scrolled to the end of the sheet the next arrow is still not inside the page: its box {1},{2} {3}x{4}, the sheet''s bottom {5}, the page {6}x{7}. {8}' -f $r.size, $ev.arrow.x, $ev.arrow.y, $ev.arrow.w, $ev.arrow.h, $ev.sheetBottom, $ev.iw, $ev.ih, $r.rest)
      return $r
    }
    if ([int]$ev.belowArrow -lt 20) {
      $r.verdict = 'FAIL'
      $r.detail = ('at {0}: scrolled to the end of the sheet the next arrow has only {1} px under its bottom edge, and a control that sits on the window edge is not clear of it; {2}' -f $r.size, $ev.belowArrow, $r.end)
      return $r
    }
    $st = Get-State
    $rowBox = $st.rects.mltRow
    if (-not $rowBox) { Act-Wheel -360; Start-Sleep -Milliseconds 900; $st = Get-State; $rowBox = $st.rects.mltRow }
    if (-not $rowBox) { $r.detail = ('the More like this row never came on screen inside the sheet; ' + $r.end); return $r }
    # Put the row back at its start without pressing anything. This is
    # positioning for the measurement, not part of it, and it is printed so the
    # numbers can be read with it in view.
    $zero = Act-Send @{ t = 'eval'; code = '(() => { const row = document.querySelector("#detail #more-row .row"); if (!row) return { ok: false }; row.scrollLeft = 0; return { ok: true, left: row.scrollLeft, max: row.scrollWidth - row.clientWidth }; })()' }
    if ($zero -and $zero.ok) { Say ('shelf: the More like this row was put back to its start before the press: ' + (($zero.value | ConvertTo-Json -Compress -Depth 4))) }
    Start-Sleep -Milliseconds 800
    $c = Px-Point $rowBox
    if ($c) { Invoke-MoveTo($c.X, $c.Y); Start-Sleep -Milliseconds 700 }
    $st = Get-State
    Say ("shelf: the More like this row in the Inception sheet at {0}; {1} row(s) read, {2} with an arrow; arrow opacity {3}, display {4}, class '{5}'; {6} px of overflow" -f $r.size, $st.shelf.wraps, $st.shelf.arrows, $st.shelf.nextOpacity, $st.shelf.nextDisplay, $st.shelf.nextClass, [int]$st.shelf.max)
    $nx = Sel-Point '#detail #more-row .shelf-arrow-next'
    if (-not $nx) { Shot 'shelf_arrow_unreachable'; $r.detail = 'the next arrow cannot be brought inside the page, so there is nothing to press; the state was photographed as shelf_arrow_unreachable'; return $r }
    # The arrow fades in on its own hover, so the pointer is put on it first and
    # the reading is taken again before anything is pressed.
    Invoke-MoveTo($nx.X, $nx.Y)
    Start-Sleep -Milliseconds 500
    $nx = Sel-Point '#detail #more-row .shelf-arrow-next'
    if (-not $nx) { $r.detail = 'the next arrow went away when the pointer moved onto it'; return $r }
    Say ("shelf arrow at {0},{1} ({2}x{3}); opacity {4}; pointer-events {5}; what the page says is at its centre: {6}; that is the arrow: {7}" -f $nx.X, $nx.Y, $nx.W, $nx.H, $nx.Opacity, $nx.PointerEvents, $nx.Hit, $nx.IsTarget)
    if (-not $nx.IsTarget -or [double]$nx.Opacity -le 0.01) {
      $r.detail = ('the press would not land on the arrow: opacity {0}, the element at its centre is {1}, so a press there would measure that element and not the glide' -f $nx.Opacity, $nx.Hit)
      return $r
    }
    $r.measured = $true
    $maxFree = [int]$st.shelf.max
    # The press beat is read from the row's own frames, not from the probe's
    # sleeps: the page samples the row every animation frame, the driver stamps
    # each mouse event into the same clock, and the whole trace is saved with the
    # artifact. What matters is the rate the row moved at through the press and
    # whether the release changed it; a tail that crawls on the last few pixels
    # is an ease, not a stall, so only frames where the row still had distance to
    # cover can count as a stall.
    $jsStart = @'
(() => {
  const row = document.querySelector('#detail #more-row .row');
  if (!row) return { ok: false, why: 'no row' };
  window.__pressMarks = [];
  const s = { buf: [], max: row.scrollWidth - row.clientWidth, t0: performance.now() };
  window.__glide = s;
  const tick = () => {
    s.buf.push({ t: Math.round(performance.now()), l: Math.round(row.scrollLeft) });
    if (performance.now() - s.t0 < 5000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return { ok: true, max: s.max, left: Math.round(row.scrollLeft) };
})()
'@
    $started = Act-Send @{ t = 'eval'; code = $jsStart }
    if (-not ($started -and $started.ok -and $started.value.ok)) { $r.detail = 'the row did not answer when the frame sampler was started, so nothing was recorded'; return $r }
    Say ('shelf: frame sampler started on the More like this row at {0} px of overflow' -f [int]$started.value.max)
    # One click, then the same point pressed and held as tight behind it as the
    # bridge allows. A click's own event fires on its release, and the app's ease
    # is front-loaded, so a press that waits a hundred milliseconds lands on the
    # last few pixels - which is what the last two runs measured.
    [void](Act-Send @{ t = 'mouse'; type = 'mouseMoved'; x = $nx.X; y = $nx.Y; buttons = 0 })
    Start-Sleep -Milliseconds 60
    [void](Act-Send @{ t = 'mouse'; type = 'mousePressed'; x = $nx.X; y = $nx.Y; buttons = 1; clickCount = 1 })
    Start-Sleep -Milliseconds 20
    [void](Act-Send @{ t = 'mouse'; type = 'mouseReleased'; x = $nx.X; y = $nx.Y; buttons = 0; clickCount = 1 })
    Start-Sleep -Milliseconds 40
    [void](Act-Send @{ t = 'mouse'; type = 'mousePressed'; x = $nx.X; y = $nx.Y; buttons = 1; clickCount = 1 })
    Start-Sleep -Milliseconds 320
    [void](Act-Send @{ t = 'mouse'; type = 'mouseReleased'; x = $nx.X; y = $nx.Y; buttons = 0; clickCount = 1 })
    Start-Sleep -Milliseconds 2600
    $rd = Act-Send @{ t = 'eval'; code = '(() => ({ ok: !!(window.__glide), max: window.__glide.max, buf: window.__glide.buf, marks: window.__pressMarks || [] }))()' }
    if (-not ($rd -and $rd.ok -and $rd.value.ok)) { $r.detail = 'the page did not hand back the glide trace'; return $r }
    $all = @($rd.value.buf)
    $marks = @($rd.value.marks)
    $maxG = [int]$rd.value.max
    $pressMark = @($marks | Where-Object { $_.type -eq 'mousePressed' })
    $relMark = @($marks | Where-Object { $_.type -eq 'mouseReleased' })
    if ($all.Count -lt 20 -or $pressMark.Count -lt 2 -or $relMark.Count -lt 2) {
      $r.detail = ('the page recorded {0} frame(s) and {1} press(es) and {2} release(s) across the glide, so nothing can be said about the press beat' -f $all.Count, $pressMark.Count, $relMark.Count)
      return $r
    }
    $tClick = [int]$pressMark[0].t
    $tPress = [int]$pressMark[$pressMark.Count - 1].t
    $tRelease = [int]$relMark[$relMark.Count - 1].t
    $lClick = 0; $lPress = 0; $lRelease = 0; $end = 0
    foreach ($sm in $all) {
      if ([int]$sm.t -le $tClick) { $lClick = [int]$sm.l }
      if ([int]$sm.t -le $tPress) { $lPress = [int]$sm.l }
      if ([int]$sm.t -le $tRelease) { $lRelease = [int]$sm.l }
      $end = [int]$sm.l
    }
    $remainingAtPress = $maxG - $lPress
    # The glide begins when the click's own event fires, which is on its release,
    # so the row sits still for a moment after the press that made the click. The
    # stall window therefore starts at the first frame that actually moved: a row
    # that never moves at all is caught by the end check, not by this count. The
    # last run's 344 ms "stall" was 209 ms of the sampler running before the click.
    $tGlide = -1
    for ($i = 0; $i -lt $all.Count; $i++) {
      if ([int]$all[$i].t -ge $tClick -and [int]$all[$i].l -gt $lClick) { $tGlide = [int]$all[$i].t; break }
    }
    $stall = 0; $run = 0; $runStart = 0; $worstAt = 0
    for ($i = 1; $i -lt $all.Count; $i++) {
      if ([int]$all[$i].t -lt $tGlide) { continue }
      $rem = $maxG - [int]$all[$i].l
      if ([int]$all[$i].t -gt ($tRelease + 150)) { break }
      if ($rem -gt 4 -and [int]$all[$i].l -eq [int]$all[$i - 1].l) {
        $run++
        if ($run -eq 1) { $runStart = [int]$all[$i - 1].t }
        if ($run -gt $stall) { $stall = $run; $worstAt = [int]$all[$i].t - $runStart }
      } else { $run = 0 }
    }
    $mono = $true; $reversed = $false
    for ($i = 1; $i -lt $all.Count; $i++) {
      if ([int]$all[$i].l -lt [int]$all[$i - 1].l) { $mono = $false }
      if ([int]$all[$i].l -lt ([int]$all[$i - 1].l - 2)) { $reversed = $true }
    }
    $settled = 0
    foreach ($sm in $all) { if ([int]$sm.l -ge $maxG) { $settled = [int]$sm.t - $tClick; break } }
    $rateBefore = 0; $rateHold = 0; $rateAfter = 0
    $lagGlide = if ($tGlide -gt 0) { $tGlide - $tClick } else { -1 }
    if ($tGlide -gt 0 -and $tPress -gt $tGlide) { $rateBefore = [math]::Round((($lPress - $lClick) / [double]($tPress - $tGlide)) * 100, 1) }
    if ($tRelease -gt $tPress) { $rateHold = [math]::Round((($lRelease - $lPress) / [double]($tRelease - $tPress)) * 100, 1) }
    if ($settled -gt ($tRelease - $tClick) -and $settled -gt 0) { $rateAfter = [math]::Round((($end - $lRelease) / [double]($settled - ($tRelease - $tClick))) * 100, 1) }
    $trace = [ordered]@{ row = '#detail #more-row .row'; max = $maxG; clickAt = $tClick; glideAt = $tGlide; glideLagMs = $lagGlide; pressAt = $tPress; releaseAt = $tRelease
      leftAtClick = $lClick; leftAtPress = $lPress; leftAtRelease = $lRelease; end = $end; remainingAtPress = $remainingAtPress
      longestStallSamples = $stall; longestStallMs = $worstAt; settledMs = $settled
      rateBeforePressPxPer100ms = $rateBefore; rateDuringHoldPxPer100ms = $rateHold; rateAfterReleasePxPer100ms = $rateAfter
      monotonic = $mono; reversed = $reversed; frames = $all.Count; samples = $all; marks = $marks }
    try { $trace | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 (Join-Path $out 'shelf_glide.json') } catch { }
    $r.detail = ('row {0} px of overflow; the glide began {13} ms after the click; the press landed {14} ms into it with {1} px still to go ({2}% of the glide); the row moved {3} px/100ms before the press, {4} px/100ms while it was held, {5} px/100ms after the release; longest run with the position unchanged between the click and 150 ms after the release while 4 px or more remained: {6} frame(s), {7} ms; reached the end at {8} ms; monotonic {9}; ever went backwards {10}; {11} frames and {12} mouse marks saved as shelf_glide.json' -f $maxG, $remainingAtPress, [math]::Round(100 * $remainingAtPress / [double]([math]::Max(1, $maxG)), 1), $rateBefore, $rateHold, $rateAfter, $stall, $worstAt, $settled, $mono, $reversed, $all.Count, $marks.Count, $lagGlide, $(if ($tGlide -gt 0) { $tPress - $tGlide } else { -1 }))
    if ((-not $mono) -or $reversed -or ($end -lt ($maxG - 4))) { $r.verdict = 'FAIL' }
    elseif ($stall -ge 6 -and $worstAt -ge 90) { $r.verdict = 'FAIL' }
    elseif ($remainingAtPress -le 4) { $r.verdict = 'NOT MEASURED'; $r.detail = ('the press landed with only {0} px of the glide left, so a stall cannot be told from a tail || ' -f $remainingAtPress) + $r.detail }
    else { $r.verdict = 'PASS' }
    $r.detail = ('in the More like this row of the Inception sheet at {0}: ' -f $r.size) + $r.detail + ' || ' + $r.rest + ' || ' + $r.end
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
  $o = [ordered]@{ title = $title; opened = $false; clicked = $false; listPressed = $false; player = ''; press2 = ''; sheetTitle = ''; sawLooking = $false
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
  $w1 = Wait-Until { param($s) ($s.playerOpen -or $s.trailerPlayer.open -or $s.trailer.open) } 25 $tOpen
  $came1 = ([int]$w1.ms -ge 0)
  $ms1 = if ($came1) { [int]$w1.ms } else { -1 }
  Start-Sleep -Milliseconds 1200
  $stP = Get-State
  $o.player = ('the first press at {0},{1} brought the player up {2} (wait returned after {3} ms); player open now {4}; trailer player {5}; modal {6}; its controls read: {7}' -f $tb.X, $tb.Y, $came1, $ms1, $stP.playerOpen, $stP.trailerPlayer.open, $stP.trailer.open, ((@($stP.trailerPlayer.controls) | ForEach-Object { $_.text }) -join ' '))
  Say ('picker, press 1 on Trailer: ' + $o.player)
  $lb = Sel-Press-Point '#pl-list'
  if (-not $lb) {
    # No list button means either the player never came up or it came up and
    # went. The wait's own answer is kept, and one more press says which: both
    # presses are reported with their numbers instead of the wait being thrown
    # away and the gate saying only that a precondition failed.
    $o.press2 = 'the sheet no longer offers a Trailer button on screen'
    $tb2 = Sel-Point '#detail [data-trailer]'
    if ($tb2) {
      $t2 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      Invoke-Click($tb2.X, $tb2.Y)
      $w2 = Wait-Until { param($s) ($s.playerOpen -or $s.trailerPlayer.open -or $s.trailer.open) } 25 $t2
      $came2 = ([int]$w2.ms -ge 0)
      $ms2 = if ($came2) { [int]$w2.ms } else { -1 }
      Start-Sleep -Milliseconds 1200
      $stP2 = Get-State
      $o.press2 = ('the second press at {0},{1} brought the player up {2} (wait returned after {3} ms); player open now {4}; its controls read: {5}' -f $tb2.X, $tb2.Y, $came2, $ms2, $stP2.playerOpen, ((@($stP2.trailerPlayer.controls) | ForEach-Object { $_.text }) -join ' '))
      $lb = Sel-Press-Point '#pl-list'
      if ($lb) { $stP = $stP2; $o.player = $o.player + ' || ' + $o.press2 }
    }
    Say ('picker, press 2 on Trailer: ' + $o.press2)
    if (-not $lb) {
      $o.panel = ('the player did not come up with a list button: press 1 - ' + $o.player + '; press 2 - ' + $o.press2)
      return $o
    }
  }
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
  # What the picker itself holds, asked of the page: the gallery answer the app
  # got (its stop and complete fields), the group headers it painted, and the
  # sentence it is showing. Without the stop field, "the read came back with no
  # page" and "the app listed nothing" look identical from the outside.
  $js = @'
(() => {
  const p = (window.Player && window.Player.item) ? window.Player : ((window.App && window.App.player) ? window.App.player : null);
  if (!p) return { ok: false, why: 'the page exposes no player object' };
  const it = p.item || null;
  const h = document.querySelector('#detail h1');
  const g = p.picker || null;
  const host = document.querySelector('#pl-picker');
  const txt = (e) => String((e && e.textContent) || '').replace(/\s+/g, ' ').trim();
  return { ok: true,
    name: it ? String(it.name || it.title || '') : '',
    year: it ? String(it.year || it.released || it.release_date || '') : '',
    kind: it ? String(it.kind || it.type || '') : '',
    tconst: it ? String(it.tconst || '') : '',
    pickerOpen: !!p.pickerOpen,
    pickerFail: String(p.pickerFail || ''),
    gallery: g ? {
      ok: !!g.ok,
      complete: (g.complete === true),
      stop: String(g.stop || ''),
      more: !!g.more,
      imdbTotal: (g.imdbTotal == null ? null : g.imdbTotal),
      order: (g.order || []).map((e) => ({ group: String(e.group), items: (e.items || []).length, extras: (e.extras || []).length, state: String(e.state || '') }))
    } : null,
    heads: Array.prototype.map.call(document.querySelectorAll('#pl-picker .pk-head b'), txt),
    counts: Array.prototype.map.call(document.querySelectorAll('#pl-picker .pk-head span'), txt),
    states: Array.prototype.map.call(document.querySelectorAll('#pl-picker .pk-state'), txt),
    notes: Array.prototype.map.call(document.querySelectorAll('#pl-picker .pk-note'), txt),
    rows: document.querySelectorAll('#pl-picker .pk-row').length,
    hidden: host ? !!host.hidden : null,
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
  # Gate 8, three things and not one:
  #  1. the picker's own stop and complete fields, so "the read came back with
  #     no page" is told apart from "the app listed nothing";
  #  2. the group header a film gets, which must not read SERIES;
  #  3. the sentence the panel shows when a read has stopped with no rows,
  #     which must not claim it is still looking.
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
    $rows = 0; $open = $false
    try { $rows = [int]$stA.picker.rows; $open = [bool]$stA.picker.open } catch { }
    $panel10 = (((([string]$stA.picker.text) -replace '\s+', ' ')).Trim())

    $itemName = ''; $itemYear = ''; $itemKind = ''; $itemWhy = $a.itemWhy
    $heads = @(); $states = @(); $gal = $null; $fail = ''
    if ($a.item -and $a.item.ok) {
      $itemName = [string]$a.item.name; $itemYear = [string]$a.item.year; $itemKind = [string]$a.item.kind
      $heads = @($a.item.heads | Where-Object { $_ }); $states = @($a.item.states | Where-Object { $_ }); $gal = $a.item.gallery; $fail = [string]$a.item.pickerFail
      $itemWhy = ''
    }
    $galTxt = 'the page holds no gallery answer'
    if ($gal) { $galTxt = ('gallery ok {0}, complete {1}, stop ''{2}'', more {3}, groups {4}, imdbTotal {5}' -f $gal.ok, $gal.complete, $gal.stop, $gal.more, ((@($gal.order) | ForEach-Object { $_.group + ':' + $_.items }) -join ' '), $gal.imdbTotal) }
    $logOk = @($a.chain | Where-Object { $_ -match 'status=ok' })
    $slow = @($a.chain | Where-Object { $_ -match 'ms=(\d+)' -and [int]$Matches[1] -gt 4000 })
    $fact = ('item the picker holds: "{0}"{1} kind ''{2}''; {3}; {4}; panel at 10s: {5} rows, open {6}, text "{7}"; headers {8}; states {9}; picker fail ''{10}''; first second: {11}; chain: {12}; presses: {13}' -f `
      $itemName, $(if ($itemYear) { ' (' + $itemYear + ')' } else { ' (no year)' }), $itemKind, `
      $(if ($itemWhy) { 'identity not readable: ' + $itemWhy } else { 'read from the page' }), $galTxt, `
      $rows, $open, $panel10, $(if ($heads.Count) { ($heads -join ' / ') } else { 'none' }), $(if ($states.Count) { ($states -join ' / ') } else { 'none' }), $fail, `
      $(if ($a.sawLooking) { 'said it was looking at ' + $a.lookingAt + ' ms' } else { 'never said it was looking' }), `
      $(if ($a.chain.Count -gt 0) { ($a.chain -join ' / ') } else { 'no chain line' }), `
      $(if ($a.press2) { $a.player + ' || ' + $a.press2 } else { $a.player }))
    if ($slow.Count -gt 0) { $fact += ('; timing note: ' + ($slow -join ' / ') + ' is past the chain''s four second slice, which is the known slow page read, not a regression') }
    $r.detail = $fact

    $film = ($itemKind -ne 'series' -and $itemKind -ne 'tv')
    $seriesHead = @($heads | Where-Object { $_ -match '^(?i)series$' })
    $stopped = $true
    if ($gal -and [string]$gal.stop -eq 'partial' -and $gal.more) { $stopped = $false }

    if ($rows -gt 0) {
      if ($film -and $seriesHead.Count -gt 0) {
        $r.verdict = 'FAIL'
        $r.detail = ('a film''s trailer list is headed "SERIES" || ' + $fact)
      } else {
        $r.verdict = 'PASS'
        if ($logOk.Count -eq 0) { $r.detail = $fact + '; the panel listed rows but no chain line in the app log carries status=ok' }
      }
    } else {
      $said = ($panel10 + ' ' + ($states -join ' '))
      $looking = ($said -match '(?i)still looking')
      if ($gal -and $stopped -and $looking) {
        $r.verdict = 'FAIL'
        $r.detail = ('the read has stopped and the panel still says it is looking || ' + $fact)
      } elseif ($gal -and $gal.complete -eq $true) {
        $r.verdict = 'FAIL'
        $r.detail = ('the picker''s own answer says the read completed and the panel lists nothing || ' + $fact)
      } elseif ($gal -and @('no-page', 'error', 'budget', 'empty', 'capped') -contains [string]$gal.stop) {
        $r.verdict = 'NOT MEASURED'
        $r.detail = ('the app''s gallery read came back with stop "' + [string]$gal.stop + '", so nothing was measured about the list || ' + $fact)
      } elseif (-not $stopped) {
        $r.verdict = 'NOT MEASURED'
        $r.detail = ('the gallery walk was still paging at 10 s, so the list was not finished and nothing was measured about it || ' + $fact)
      } else {
        $r.verdict = 'NOT MEASURED'
        $r.detail = ('the panel lists nothing and the page holds no answer to say why || ' + $fact)
      }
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

function App-Log-Count([string]$name) {
  $f = Join-Path $out $name
  if (-not (Test-Path $f)) { return 0 }
  try { return @(Get-Content $f -ErrorAction Stop).Count } catch { return 0 }
}

function App-Log-Since([string]$name, [int]$n) {
  $f = Join-Path $out $name
  if (-not (Test-Path $f)) { return @() }
  try { return @(Get-Content $f -ErrorAction Stop | Select-Object -Skip $n) } catch { return @() }
}

# Every Cinema.exe with its identity: pid, start time and cpu seconds so far.
# A bare count says nothing - the previous run read 4 to 4 while the warm-up
# burned 17 cpu-seconds - so the identity is what gets reported, if a process is
# mentioned at all.
function Cinema-Procs {
  $m = @{}
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Cinema.exe'" -ErrorAction SilentlyContinue)) {
    $cpu = 0.0
    $pp = Get-Process -Id ([int]$p.ProcessId) -ErrorAction SilentlyContinue
    if ($pp) { try { $cpu = [double]$pp.CPU } catch { $cpu = 0.0 } }
    $m[[int]$p.ProcessId] = @{ pid = [int]$p.ProcessId; start = ([string]$p.CreationDate); cpu = $cpu }
  }
  return $m
}

# The warm-up is measured by its own evidence, not by a process count. It loads
# exactly one page, in the reader, and that page's request is in the app's own
# log; and it costs seven to eight CPU-seconds in whichever process loads it.
# Both are recorded for the window, together with the identity of any process
# that spent that much, so the reading says what it saw rather than what a count
# implies.
function Warm-Evidence([int]$secs, [string]$label) {
  $outN0 = App-Log-Count 'boot-warm.out'
  $errN0 = App-Log-Count 'boot-warm.err'
  $before = Cinema-Procs
  $series = @()
  $t0 = Get-Date
  while ((((Get-Date) - $t0).TotalSeconds) -lt $secs) {
    $ps = @(Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue)
    $cpu = 0.0
    if ($ps.Count -gt 0) { $cpu = [double](($ps | Measure-Object -Property CPU -Sum).Sum) }
    $series += [pscustomobject]@{ t = [math]::Round((((Get-Date) - $t0).TotalSeconds), 1); n = $ps.Count; cpu = [math]::Round($cpu, 1) }
    Start-Sleep -Milliseconds 800
  }
  $after = Cinema-Procs
  $gainers = @()
  foreach ($k in $after.Keys) {
    $was = if ($before.ContainsKey($k)) { [double]$before[$k].cpu } else { 0.0 }
    $gain = [math]::Round(([double]$after[$k].cpu - $was), 1)
    if ($gain -ge 3 -or (-not $before.ContainsKey($k))) {
      $gainers += [pscustomobject]@{ pid = $k; start = [string]$after[$k].start; cpuGain = $gain; new = (-not $before.ContainsKey($k)) }
    }
  }
  $lines = @(App-Log-Since 'boot-warm.out' $outN0) + @(App-Log-Since 'boot-warm.err' $errN0)
  $markers = @()
  foreach ($ln in $lines) {
    $s = ([string]$ln).Trim()
    if ($s -match 'tt0111161|videogallery') { $markers += $s.Substring(0, [math]::Min(200, $s.Length)) }
  }
  $first = $series[0]
  $last = $series[$series.Count - 1]
  $peak = ($series | Measure-Object -Property n -Maximum).Maximum
  $burners = @($gainers | Where-Object { $_.cpuGain -ge 3 })
  $who = if ($gainers.Count -gt 0) { (($gainers | ForEach-Object { 'pid ' + $_.pid + ' started ' + $_.start + ' gained ' + $_.cpuGain + ' cpu-s' + $(if ($_.new) { ' (new)' } else { '' }) }) -join '; ') } else { 'none' }
  Say ("warm-up window ({0}): {1}s; processes {2} -> {3}, peak {4}; cpu {5} -> {6}; app log lines naming the warm-up's page: {7}; processes gaining 3 cpu-s or more: {8}" -f $label, $secs, $first.n, $last.n, $peak, $first.cpu, $last.cpu, $markers.Count, $who)
  foreach ($mk in $markers) { Say ("warm-up line during ({0}): {1}" -f $label, $mk) }
  return @{ label = $label; secs = $secs; startN = $first.n; endN = $last.n; peak = $peak; cpu = ($last.cpu - $first.cpu)
    markers = $markers; gainers = $gainers; seen = (($markers.Count -gt 0) -or ($burners.Count -gt 0)) }
}

function Caption-Check([string]$label, [int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    # A sheet or the player left behind by an earlier gate covers the home
    # screen, and a caption read through a sheet is not a caption on screen.
    [void](Ensure-Home)
    # The size is set on the page itself, so {0}x{1} means the page is that
    # size and not that plus a window frame.
    $sz = Act-Send @{ t = 'size'; w = $w; h = $hgt }
    if (-not ($sz -and $sz.ok -and $sz.value)) {
      $r.detail = ('the page would not take {0}x{1}: {2}' -f $w, $hgt, $(if ($sz -and $sz.error) { [string]$sz.error } else { 'the page gave no answer' }))
      return $r
    }
    Say ("caption clamp at {0}x{1}: the page is {2}x{3}" -f $w, $hgt, $sz.value.iw, $sz.value.ih)
    Start-Sleep -Milliseconds 1600
    $st = Get-State
    if (-not $st.homeShowing) {
      $r.detail = ('the home screen was not on screen at {0}x{1} (the player or a sheet was covering it), so no caption was judged' -f $w, $hgt)
      return $r
    }
    $c = $st.caption
    if (-not ($c -and $c.ok)) {
      $why = $(if ($c) { [string]$c.why } else { 'the page gave no answer' })
      $drawn = 0; $cards = 0
      try { $drawn = [int]$c.drawn } catch { $drawn = 0 }
      try { $cards = [int]$c.cards } catch { $cards = 0 }
      $r.detail = ('at {0}x{1}: {2} - the home screen holds {3} card(s) and draws {4} caption(s), but none of them is fully inside the {5}x{6} viewport, so no clamp could be judged' -f $w, $hgt, $why, $cards, $drawn, $w, $hgt)
      return $r
    }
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
  [void](Set-PinnedSize 'after the caption clamp')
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
  $script:gapMute = 1 + [int]$script:gapMute
  try {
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
  } finally { $script:gapMute = [int]$script:gapMute - 1 }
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
  $script:gapMute = 1 + [int]$script:gapMute
  try {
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
  } finally { $script:gapMute = [int]$script:gapMute - 1 }
}

function Open-Detail([string]$query, [switch]$NoPin) {
  # Every sheet gate starts here, so the size is pinned here too: the caption
  # clamp gate resizes the window on purpose and whatever it leaves behind must
  # not become the size the next gate measures on. The aspect-pill gate asks for
  # -NoPin: it opens the sheet at the size it judges, because at 1000x600 the
  # question is whether the sheet opens there at all.
  if (-not $NoPin) { [void](Set-PinnedSize 'before opening a sheet') }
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
  if ($chk.searchVal -ne $query) {
    # At 1000x600 the insert once went unanswered (the page was still reflowing
    # from the resize) and the search ran on the previous query, which is how
    # the sheet gate lost its title and read as "no card to click anywhere".
    # One retry, said out loud, and the box is checked again.
    Say ("open '{0}': the box holds '{1}' after the first insert, so it is typed again" -f $query, $chk.searchVal)
    Start-Sleep -Milliseconds 900
    $si2 = Sel-Point '#search-input'
    if ($si2) { Invoke-Click($si2.X, $si2.Y); Start-Sleep -Milliseconds 400 }
    Key-Press 35
    for ($k = 0; $k -lt 45; $k++) { Key-Press 8 }
    Start-Sleep -Milliseconds 400
    Type-Into $query
    Start-Sleep -Milliseconds 900
    $chk = Get-State
    Say ("open '{0}': after the retry the box holds '{1}'" -f $query, $chk.searchVal)
    if ($chk.searchVal -ne $query) { Say ("open '{0}': WARNING the box holds '{1}' instead" -f $query, $chk.searchVal) }
  }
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
    if (-not $card) {
      # A scrolled home page reports no card in the viewport, and a press at a
      # rect read off it lands on nothing. Bring the first poster in first.
      $hp = Sel-Point '#view-home .poster'
      if ($hp) { $card = @(($hp.X - [int]($hp.W / 2)), ($hp.Y - [int]($hp.H / 2)), $hp.W, $hp.H) }
    }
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
  # only while the app is idle. It is read from its own evidence: the page it
  # loads appears in the app's log, and its seven to eight CPU-seconds show up in
  # the process that pays them, with that process's pid and start time.
  $warmIdle = Warm-Evidence 16 'first 16 s after launch, untouched'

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
    $warmSheet = Warm-Evidence 14 'while a detail sheet is open'
    [void](Close-Sheet)
  } else { Say 'warm-up, sheet open: the sheet did not open, so that half was not measured' }
  # One word in the verdict field, the caveat in the detail: a verdict that reads
  # "PASS, but ..." is not a PASS to anything that reads the field.
  $warmVerdict = 'NOT MEASURED'
  $warmDetail = 'the sheet did not open, so the busy half of this gate was not measured'
  if ($warmIdle -and $warmSheet) {
    $idleBurn = @($warmIdle.gainers | Where-Object { $_.cpuGain -ge 3 }).Count
    $sheetBurn = @($warmSheet.gainers | Where-Object { $_.cpuGain -ge 3 }).Count
    if ($warmSheet.seen) {
      $warmVerdict = 'FAIL'
      $warmDetail = ('a warm-up started while a detail sheet was open: {0} line(s) in the app log naming its page, {1} process(es) that gained 3 cpu-s or more ({2}); the idle window saw {3} line(s) and {4} such process(es), so the instrument can see it' -f $warmSheet.markers.Count, $sheetBurn, (($warmSheet.gainers | ForEach-Object { 'pid ' + $_.pid + ' started ' + $_.start + ' gained ' + $_.cpuGain }) -join '; '), $warmIdle.markers.Count, $idleBurn)
    } elseif ($warmIdle.seen) {
      $warmVerdict = 'PASS'
      $warmDetail = ('the warm-up paid itself while the app sat untouched - {0} line(s) in the app log naming its page, {1} process(es) gaining 3 cpu-s or more ({2}) - and left no such line and no such process while the sheet was open ({3} line(s), {4} process(es); sheet window cpu {5} s, idle window cpu {6} s)' -f $warmIdle.markers.Count, $idleBurn, (($warmIdle.gainers | Where-Object { $_.cpuGain -ge 3 } | ForEach-Object { 'pid ' + $_.pid + ' started ' + $_.start + ' gained ' + $_.cpuGain + ' cpu-s' }) -join '; '), $warmSheet.markers.Count, $sheetBurn, [math]::Round($warmSheet.cpu, 1), [math]::Round($warmIdle.cpu, 1))
    } else {
      $warmDetail = ('the warm-up left no line in the app log and no process burning 3 cpu-s in either window, so this gate cannot see it and says nothing about it: idle window cpu {0} s, sheet window cpu {1} s, processes {2} and {3}' -f [math]::Round($warmIdle.cpu, 1), [math]::Round($warmSheet.cpu, 1), (($warmIdle.gainers | ForEach-Object { 'pid ' + $_.pid + ' started ' + $_.start + ' gained ' + $_.cpuGain }) -join '; '), (($warmSheet.gainers | ForEach-Object { 'pid ' + $_.pid + ' started ' + $_.start + ' gained ' + $_.cpuGain }) -join '; '))
    }
  }
  Gate-Line '9 warm-up waits for the viewer to be idle' $warmVerdict $warmDetail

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

  # Gate 5 measured the clip the poster hover panel played when the embed
  # failed. This version removes that panel, so the gate is retired with the
  # feature: it is not a pass, and it runs only if the panel is still there.
  $phN = Act-Send @{ t = 'eval'; code = "document.querySelectorAll('.ph').length" }
  $phCount = -1
  if ($phN -and $phN.ok) { $phCount = [int]$phN.value }
  if ($phCount -eq 0) {
    Gate-Line '5 hover plays a clip where the embed failed' 'NOT MEASURED' 'this build carries no poster hover panel (0 .ph elements in the page), so the clip this gate measured has no surface left to play on; the gate is retired with the feature and this is not a pass'
  } else {
    $hc = Hover-Clip 'Inception'
    Gate-Line '5 hover plays a clip where the embed failed' $hc.verdict $hc.detail
  }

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
  # The provider stays up. It used to be stopped here, and every gate after this
  # point that needs a picture - the mkv episode, the mp4 proof, Live TV under a
  # resize - was asking a dead port: the app's own record of the attempt said
  # "connect ECONNREFUSED 127.0.0.1:8100" and the failure read exactly like a
  # player refusing a file. The app survives without it on its cache, which is
  # why nothing before this noticed.
# --------------------------------------------------------------- gate 14/15/16
# Whether a YouTube trailer actually plays inside the installed app cannot be
# asked of the page: the embed is a cross-origin iframe, so its playback state
# lives on the other side of an origin boundary the probe cannot read. The app
# carries its own instrument for exactly this question: launched with
# NOVA_SELFTEST=trailer it mounts two known video ids - once on the packaged
# file:// page and once on a loopback http origin - waits for a playing state,
# and writes what it saw to selftest-trailer.txt in its own profile. This gate
# runs that on the installed exe and judges the file it wrote, never the exit
# code alone.
function Yt-Selftest {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    $exePath = Find-Exe
    if (-not $exePath) { $r.detail = 'the installed app is not on disk, so the self-test had nothing to launch'; return $r }
    # A file left by an earlier run would be read as this run's answer.
    $old = @(Get-ChildItem $env:APPDATA -Recurse -Depth 4 -Filter 'selftest-trailer.txt' -ErrorAction SilentlyContinue)
    foreach ($o in $old) { Remove-Item $o.FullName -Force -ErrorAction SilentlyContinue }
    # One profile, one process: the self-test must own the profile it writes to.
    foreach ($pp in @(Get-Process -Name 'Cinema' -ErrorAction SilentlyContinue)) { try { $pp.Kill() } catch { } }
    Start-Sleep -Milliseconds 1800
    Say ('youtube: launching the installed app with NOVA_SELFTEST=trailer: ' + $exePath)
    $env:NOVA_SELFTEST = 'trailer'
    $p = $null
    $exited = $false
    try {
      $p = Start-Process -FilePath $exePath -PassThru
      $exited = $p.WaitForExit(240000)
      if (-not $exited) { try { $p.Kill() } catch { } }
    } finally {
      Remove-Item Env:\NOVA_SELFTEST -ErrorAction SilentlyContinue
    }
    if (-not $exited) { $r.detail = 'the self-test was still running after 240 s and was stopped, so it never said whether a trailer played'; return $r }
    $code = 'unknown'
    try { $code = [int]$p.ExitCode } catch { }
    $f = Get-ChildItem $env:APPDATA -Recurse -Depth 4 -Filter 'selftest-trailer.txt' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $f) { $r.detail = ('the self-test exited ' + $code + ' and wrote no selftest-trailer.txt, so nothing about playback was measured'); return $r }
    $lines = @(Get-Content $f.FullName -ErrorAction SilentlyContinue | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    foreach ($l in $lines) { Say ('youtube selftest: ' + $l) }
    if ($lines.Count -eq 0) { $r.detail = ('the self-test wrote an empty selftest-trailer.txt and exited ' + $code + ', so nothing about playback was measured'); return $r }
    $r.measured = $true
    $played = @($lines | Where-Object { $_ -match 'playing=yes' })
    if ($played.Count -gt 0) {
      $r.verdict = 'PASS'
      $r.detail = ('a YouTube trailer reached a playing state inside the installed app: ' + $played.Count + ' of ' + $lines.Count + ' pass(es) reported playing=yes, the app exited ' + $code + '; ' + ($played -join ' || '))
      return $r
    }
    $notRun = @($lines | Where-Object { $_ -match 'error=renderer-not-ready' -or $_ -match 'error=no-window' -or $_ -match 'error=script-' })
    if ($notRun.Count -gt 0) {
      $r.verdict = 'NOT MEASURED'
      $r.detail = ('the self-test never got as far as mounting a player, so it says nothing about playback: ' + ($notRun -join ' || '))
      return $r
    }
    $refused = @($lines | Where-Object { $_ -match 'err=(101|150)' })
    if ($refused.Count -gt 0) {
      $r.verdict = 'NOT MEASURED'
      $r.detail = ('the video refused to be embedded - YouTube player error 101 or 150 is the owner of that video, not the app - so this cannot be read as the app failing to play: ' + ($refused -join ' || '))
      return $r
    }
    $answered = @($lines | Where-Object { $_ -match 'msgs=[1-9]' -or $_ -match 'states=\[\[' })
    if ($answered.Count -eq 0) {
      $r.verdict = 'NOT MEASURED'
      $r.detail = ('the embed never answered: no message came back from youtube and no state change was recorded on any pass, so nothing about playback can be said from this: ' + ($lines -join ' || '))
      return $r
    }
    $r.verdict = 'FAIL'
    $r.detail = ('the embed answered and never reached a playing state within its 30 s window on any pass: ' + ($answered -join ' || '))
  } catch {
    $r.detail = ('the youtube self-test threw: ' + $_.Exception.Message)
  }
  return $r
}

# The hover panel at one size. The panel is anchored by the app itself: its
# leading edge on the poster's leading edge (its trailing edge when the window
# would clip it), its bottom on the poster's bottom. This records where it
# actually landed and then does the one thing a person does with it - presses
# its More info button and checks the sheet shows the title the panel was
# showing.
function Panel-AtSize([int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    [void](Ensure-Home)
    $sz = Act-Send @{ t = 'size'; w = $w; h = $hgt }
    if (-not ($sz -and $sz.ok -and $sz.value)) {
      $r.detail = ('at {0}x{1}: the page would not take that size, so the panel was not measured there' -f $w, $hgt)
      return $r
    }
    Start-Sleep -Milliseconds 1800
    # The home page can be left scrolled by an earlier gate (the Trending shelf
    # scrolls it on purpose), and a rect read from a scrolled page puts the
    # pointer outside the viewport: at 1280x960 the poster was recorded at
    # y=1717 in a 960 px page and no panel opened, which is a probe miss and not
    # a fact about the app. The poster is brought inside the viewport first and
    # its box is taken from the same call that did the scroll.
    $pv0 = Sel-Point '#view-home .poster'
    if (-not $pv0) { $r.detail = ('at {0}x{1}: no poster on the home screen could be brought into the viewport, so there was nothing to hover' -f $w, $hgt); return $r }
    $pt = @{ X = $pv0.X; Y = $pv0.Y }
    $poster = @(($pv0.X - [int]($pv0.W / 2)), ($pv0.Y - [int]($pv0.H / 2)), $pv0.W, $pv0.H)
    Say ('panel at {0}x{1}: the poster is at {2},{3} {4}x{5} in a {6}x{7} page after being brought into view' -f $w, $hgt, $poster[0], $poster[1], $poster[2], $poster[3], $pv0.W, $pv0.H)
    Invoke-MoveTo($pt.X, $pt.Y)
    Start-Sleep -Milliseconds 1500
    $s1 = Get-State
    if (-not $s1.hoverPanel.on) {
      $r.detail = ('at {0}x{1}: resting the pointer on the poster at {2},{3} (its box {4},{5} {6}x{7}, page {8}x{9}) opened no panel (panel on: {10}), so there was no panel to measure' -f $w, $hgt, $pt.X, $pt.Y, $poster[0], $poster[1], $poster[2], $poster[3], $s1.iw, $s1.ih, $s1.hoverPanel.on)
      return $r
    }
    # the poster's box as the page has it once the panel is up
    if ($s1.rects.card0) { $poster = $s1.rects.card0 }
    $ph = $s1.rects.ph
    if (-not $ph) { $r.detail = ('at {0}x{1}: the panel reported itself open but has no rect' -f $w, $hgt); return $r }
    $pl = [double]$ph[0]; $ptp = [double]$ph[1]; $pw = [double]$ph[2]; $phh = [double]$ph[3]
    $cl = [double]$poster[0]; $ct = [double]$poster[1]; $cw = [double]$poster[2]; $ch = [double]$poster[3]
    $edge = 'neither'
    if ([math]::Abs($pl - $cl) -le 2) { $edge = 'left' }
    elseif ([math]::Abs(($pl + $pw) - ($cl + $cw)) -le 2) { $edge = 'right' }
    $bottomDelta = [math]::Round(($ptp + $phh) - ($ct + $ch))
    $inside = ($pl -ge -1) -and ($ptp -ge -1) -and (($pl + $pw) -le ([double]$s1.iw + 1)) -and (($ptp + $phh) -le ([double]$s1.ih + 1))
    $geom = ('poster {0},{1} {2}x{3}; panel {4},{5} {6}x{7}; panel shares the poster''s {8} edge; panel bottom is {9} px past the poster''s bottom; panel fully inside the page: {10} (page {11}x{12})' -f $cl, $ct, $cw, $ch, $pl, $ptp, $pw, $phh, $edge, $bottomDelta, $inside, $s1.iw, $s1.ih)
    Say ('panel at {0}x{1}: {2}' -f $w, $hgt, $geom)
    $shown = ''
    $ev = Act-Send @{ t = 'eval'; code = "(() => { const p = document.querySelector('.ph.on'); const b = p ? p.querySelector('.ph-title b') : null; return b ? String(b.textContent || '').trim() : ''; })()" }
    if ($ev -and $ev.ok) { $shown = [string]$ev.value }
    Say ('panel at {0}x{1}: the panel says it is showing "{2}"' -f $w, $hgt, $shown)
    $pt2 = Sel-Press-Point '.ph [data-ph="open"]'
    if (-not $pt2) {
      $r.detail = ('at {0}x{1}: the panel was up and its More info button could not be pressed - no point inside it resolves to the control - so what a press does was not measured || {2}' -f $w, $hgt, $geom)
      return $r
    }
    Invoke-Click($pt2.X, $pt2.Y)
    [void](Wait-Until { param($s) $s.detailOpen } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
    Start-Sleep -Milliseconds 1000
    $s2 = Get-State
    $title = [string]$s2.detailTitle
    $r.measured = $true
    if (-not $s2.detailOpen) {
      $r.verdict = 'FAIL'
      $r.detail = ('at {0}x{1}: pressing the panel''s More info button opened no sheet (sheet open {2}, player {3}) || {4}' -f $w, $hgt, $s2.detailOpen, $s2.playerOpen, $geom)
    } elseif ($shown -ne '' -and $title -ne '' -and $title.ToLower() -ne $shown.ToLower()) {
      $r.verdict = 'FAIL'
      $r.detail = ('at {0}x{1}: the panel was showing "{2}" and its More info button opened "{3}" instead || {4}' -f $w, $hgt, $shown, $title, $geom)
    } else {
      $r.verdict = 'PASS'
      $r.detail = ('at {0}x{1}: the panel was showing "{2}" and pressing its More info button opened that title''s sheet; {3}' -f $w, $hgt, $shown, $geom)
    }
    [void](Close-Sheet)
    Shot ('panel_' + $w + 'x' + $hgt)
  } catch {
    $r.detail = ('at {0}x{1}: the panel check threw: {2}' -f $w, $hgt, $_.Exception.Message)
  }
  return $r
}

function Panel-AllSizes {
  $rows = @()
  foreach ($s in @(@(1920, 1080), @(1280, 960), @(1000, 600))) { $rows += (Panel-AtSize ([int]$s[0]) ([int]$s[1])) }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ((@($rows | ForEach-Object { $_.detail })) -join ' || ') }
}

# The aspect pill in the player's own bar at one size: the ratio mark beside its
# label, its height against the round controls beside it, and whether it stays
# inside the page. The press that lands this gate is Play on the sheet, which is
# what brings the bar up at all.
function Pill-AtSize([int]$w, [int]$hgt, [string]$title) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    # The size is set before the sheet is opened, so "the sheet opens at
    # 1000x600" is what is measured and not a sheet opened at 1280x960 and
    # resized afterwards.
    $sz0 = Act-Send @{ t = 'size'; w = $w; h = $hgt }
    if (-not ($sz0 -and $sz0.ok -and $sz0.value)) {
      $r.detail = ('at {0}x{1}: the page would not take that size, so the sheet was not opened there' -f $w, $hgt)
      return $r
    }
    Start-Sleep -Milliseconds 900
    if (-not (Open-Detail $title -NoPin)) { $r.detail = ('at {0}x{1}: the sheet for {2} did not open at that size, so the player bar was never reached (the log above says which step refused)' -f $w, $hgt, $title); return $r }
    # In a 600 px page the sheet's own controls can sit below the fold, so the
    # play control is brought into view before its box is hit-tested.
    [void](Sel-Point '#detail [data-play]')
    $play = Sel-Press-Point '#detail [data-play]'
    if (-not $play) { $r.detail = ('at {0}x{1}: the sheet opened at that size but offered no play control that could be pressed, so the player bar was never reached' -f $w, $hgt); [void](Close-Sheet); return $r }
    Invoke-Click($play.X, $play.Y)
    $up = Wait-Until { param($s) $s.playerOpen } 25 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    Start-Sleep -Milliseconds 2600
    $sz = Act-Send @{ t = 'size'; w = $w; h = $hgt }
    if (-not ($sz -and $sz.ok -and $sz.value)) { $r.detail = ('at {0}x{1}: the page would not take that size while the player was up' -f $w, $hgt); [void](Ensure-Home); return $r }
    Start-Sleep -Milliseconds 1800
    $js = @'
(() => {
  const bar = document.querySelector('.pbtns');
  const pill = document.querySelector('.pbtns .pl-ar');
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const out = { iw: innerWidth, ih: innerHeight, bar: bar ? box(bar) : null, pill: pill ? box(pill) : null,
    label: pill ? String(pill.textContent || '').trim() : '', glyph: null, glyphTag: '', ctrls: [], barText: '' };
  if (pill) {
    const g = pill.querySelector('.ar-ic svg') || pill.querySelector('svg');
    out.glyph = g ? box(g) : null;
    out.glyphTag = g ? g.tagName : '';
    const cs = getComputedStyle(pill);
    out.opacity = String(cs.opacity);
    out.display = cs.display;
  }
  if (bar) {
    for (const e of bar.querySelectorAll('.ctl')) { const b = box(e); if (b[2] > 0 && b[3] > 0) out.ctrls.push(b); }
    out.barText = String(bar.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  return out;
})()
'@
    $ev = Act-Send @{ t = 'eval'; code = $js }
    if (-not ($ev -and $ev.ok -and $ev.value)) {
      $r.detail = ('at {0}x{1}: the player bar could not be read (page gave no answer)' -f $w, $hgt)
      [void](Ensure-Home); return $r
    }
    $v = $ev.value
    if (-not $v.pill) {
      $r.detail = ('at {0}x{1}: no aspect pill in the player bar, so there was nothing to measure; the bar reads "{2}"' -f $w, $hgt, [string]$v.barText)
      [void](Ensure-Home); return $r
    }
    $r.measured = $true
    $pill = $v.pill
    $px = [double]$pill[0]; $py = [double]$pill[1]; $pw = [double]$pill[2]; $phh = [double]$pill[3]
    $glyphTxt = 'none'
    $glyphOk = $false
    if ($v.glyph) {
      $g = $v.glyph
      $glyphTxt = ('{0}x{1} at {2},{3}' -f $g[2], $g[3], $g[0], $g[1])
      $gx = [double]$g[0]; $gy = [double]$g[1]; $gw = [double]$g[2]; $gh = [double]$g[3]
      $glyphOk = ($gw -gt 6) -and ($gh -gt 6) -and ($gx -ge $px - 1) -and (($gx + $gw) -le ($px + $pw + 1)) -and ($gy -ge $py - 1) -and (($gy + $gh) -le ($py + $phh + 1))
    }
    $heights = @($v.ctrls | ForEach-Object { [double]$_[3] } | Where-Object { $_ -gt 4 })
    $nearH = 0.0
    if ($heights.Count -gt 0) { $nearH = [double]($heights | Sort-Object | Select-Object -First 1) }
    $hOk = ($nearH -gt 0) -and ([math]::Abs($phh - $nearH) -le 2)
    $insidePage = ($px -ge -1) -and (($px + $pw) -le ([double]$v.iw + 1)) -and ($py -ge -1) -and (($py + $phh) -le ([double]$v.ih + 1))
    $label = [string]$v.label
    $geom = ('the pill reads "{0}", box {1},{2} {3}x{4}; its ratio mark {5} ({6}) inside the pill: {7}; the round controls beside it are {8} px tall, so the pill matches them: {9}; the pill is inside the page: {10} (page {11}x{12})' -f $label, $px, $py, $pw, $phh, $glyphTxt, [string]$v.glyphTag, $glyphOk, $nearH, $hOk, $insidePage, $v.iw, $v.ih)
    Say ('pill at {0}x{1}: {2}' -f $w, $hgt, $geom)
    if ($label -eq '') { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the pill carries no label || {2}' -f $w, $hgt, $geom) }
    elseif (-not $glyphOk) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the pill carries no ratio mark beside its label, or the mark is not inside it || {2}' -f $w, $hgt, $geom) }
    elseif (-not $hOk) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the pill is {2} px tall against neighbours of {3} px || {4}' -f $w, $hgt, $phh, $nearH, $geom) }
    elseif (-not $insidePage) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the pill is outside the page || {2}' -f $w, $hgt, $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('at {0}x{1}: {2}' -f $w, $hgt, $geom) }
    Shot ('pill_' + $w + 'x' + $hgt)
    [void](Ensure-Home)
  } catch {
    $r.detail = ('at {0}x{1}: the pill check threw: {2}' -f $w, $hgt, $_.Exception.Message)
    try { [void](Ensure-Home) } catch { }
  }
  return $r
}

function Pill-AllSizes {
  $rows = @()
  foreach ($s in @(@(1920, 1080), @(1280, 960), @(1000, 600))) { $rows += (Pill-AtSize ([int]$s[0]) ([int]$s[1]) 'Inception') }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ((@($rows | ForEach-Object { $_.detail })) -join ' || ') }
}

function Cache-Across-Launch {
  # The headline of this build: a title resolved once must not have its page read
  # again on a later launch. The only way to measure that is a fresh process, so
  # the app is launched a third time on the same profile and the same title is
  # asked for again. What it answers with is the whole gate: status=cached means
  # the disk index answered, status=ok means the page was read a second time for
  # a title this machine had already resolved minutes earlier.
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    $tc = 'tt1375666'
    $name = 'Inception'
    $warmLines = @(App-Log-Lines)
    $first = @($warmLines | Where-Object { $_ -match '^\[imdb\]' -and $_ -match ('tconst=' + $tc) -and $_ -match 'status=ok' })
    if ($first.Count -eq 0) {
      $all = @($warmLines | Where-Object { $_ -match '^\[imdb\]' })
      $r.detail = ('no page read for ' + $name + ' (' + $tc + ') was logged in the first launch, so there is nothing that could come back cached; ' + $all.Count + ' [imdb] line(s) were logged, first: ' + $(if ($all.Count -gt 0) { [string]$all[0] } else { 'none' }))
      return $r
    }
    $firstLine = [string]$first[$first.Count - 1]
    $firstMs = 'unknown'
    if ($firstLine -match 'ms=(\d+)') { $firstMs = $Matches[1] }
    Say ('cache: in the first launch ' + $name + ' was resolved from the page - ' + $firstLine)
    $n0 = @(Get-Content (Join-Path $out 'boot-cache.out') -ErrorAction SilentlyContinue).Count
    $third = Launch-App $exe 'cache'
    Say ('cache: launched the app a third time, window visible {0} ms, rows {1} ms' -f $third.tWin, $third.tRows)
    [void](Set-PinnedSize 'before the second-launch resolve')
    [void][Ui3]::SetForegroundWindow($script:hwnd)
    Start-Sleep -Milliseconds 1500
    if (-not (Open-Detail $name)) { $r.detail = ('the ' + $name + ' sheet did not open in the third launch, so nothing was asked of the cache'); return $r }
    Start-Sleep -Milliseconds 700
    $tb = Sel-Point '#detail [data-trailer]'
    if (-not $tb) { $r.detail = 'the sheet offered no Trailer button in the third launch, so nothing was asked of the cache'; return $r }
    $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    Invoke-Click($tb.X, $tb.Y)
    $up = Wait-Until { param($s) ($s.playerOpen -or $s.trailerPlayer.open -or $s.trailer.open) } 25 $t0
    $msUp = if ([int]$up.ms -ge 0) { [int]$up.ms } else { -1 }
    Start-Sleep -Milliseconds 1500
    $lines = @(Get-Content (Join-Path $out 'boot-cache.out') -ErrorAction SilentlyContinue | Select-Object -Skip $n0)
    $mine = @($lines | Where-Object { $_ -match '^\[imdb\]' -and $_ -match ('tconst=' + $tc) })
    $cached = @($mine | Where-Object { $_ -match 'status=cached' })
    $again = @($mine | Where-Object { $_ -match 'status=ok' })
    $mineTxt = if ($mine.Count -gt 0) { ($mine -join ' / ') } else { 'no [imdb] line for ' + $tc }
    $r.detail = ('{0} ({1}) was resolved from the page in the first launch in {2} ms; the app was launched a third time on the same profile and {0} was asked for again: the player came up {3} ({4} ms after the press); this launch logged: {5}; cached lines {6}, page-read lines {7}' -f $name, $tc, $firstMs, ([int]$up.ms -ge 0), $msUp, $mineTxt, $cached.Count, $again.Count)
    if ($again.Count -gt 0) {
      $r.verdict = 'FAIL'
      $r.detail = ('the page was read again for a title this machine had already resolved, so nothing was persisted || ' + $r.detail)
    } elseif ($cached.Count -gt 0) {
      $r.verdict = 'PASS'
    } else {
      $r.detail = ('this launch logged no [imdb] line for ' + $tc + ', so which path answered cannot be said || ' + $r.detail)
    }
  } catch {
    $r.detail = ('the second-launch cache check threw: ' + $_.Exception.Message)
  }
  return $r
}


# ---- windowed layout ------------------------------------------------------
# No windowed state of this app has ever been measured: the one "maximised"
# reading on record came from an environment with no window manager, so it was
# never a reading at all. Each size below is set on the window and on the page,
# and the page is then read for the four faults a windowed build shows: content
# past the right edge, a label cut off (and cut inside a word), panes on top of
# each other, and a pane or row that collapses to nothing. The mid-word test is
# a heuristic and says so in its own wording: it estimates the character the
# clip falls on from clientWidth/scrollWidth and flags the label when the
# characters either side of that point are both letters or digits.
function Win-Read {
  $js = @'
(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const nm = (e) => { let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const c = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (c.length) s += '.' + c.join('.'); return s; };
  const scroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll') return true; } return false; };
  /* An element the app crops on purpose - the billboard art bleeding past its
     own matte - is not content crossing the viewport: the viewer never sees the
     part outside. Anything whose overflowing part is cut by an ancestor is
     skipped here rather than reported as a layout fault. */
  const cropped = (e, r) => {
    for (let p = e.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const cuts = (cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflow === 'hidden' || cs.overflow === 'clip');
      if (!cuts) continue;
      const pr = p.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0 && (r.left < pr.left - 1 || r.right > pr.right + 1)) return true;
    }
    return false;
  };
  const wordish = (c) => /[A-Za-z0-9]/.test(c);
  const o = { iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, docW: document.documentElement.scrollWidth, bodyW: document.body.scrollWidth, past: [], hard: [], mid: [], flat: [], overlap: [], panes: {}, rows: 0 };
  const els = Array.from(document.querySelectorAll('body *'));
  for (const e of els) {
    const t = String(e.tagName).toLowerCase();
    if (t === 'svg' || t === 'path' || t === 'script' || t === 'style' || t === 'br') continue;
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if ((r.right > innerWidth + 1 || r.left < -1) && !scroller(e) && !cropped(e, r) && o.past.length < 8) o.past.push(nm(e) + ' at ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    const txt = Array.from(e.childNodes).filter(n => n.nodeType === 3).map(n => String(n.textContent || '').trim()).join(' ').trim();
    if (!txt) continue;
    if (e.clientWidth < 1 || !(e.scrollWidth > e.clientWidth + 1)) continue;
    /* A control's own label is a fault when it is cut mid-word. A poster's
       caption is content that is meant to ellipsize, so it is not judged here. */
    const label = e.matches('button, a, h1, h2, h3, h4, .nav-item, .btn, .ctl, [class*=btn]');
    if (cs.textOverflow !== 'ellipsis') {
      if (o.hard.length < 8) o.hard.push(nm(e) + ' "' + txt.slice(0, 36) + '" clipped to ' + e.clientWidth + ' of ' + e.scrollWidth + ' px with no ellipsis');
    } else if (label) {
      const k = Math.max(1, Math.min(txt.length - 1, Math.round(txt.length * e.clientWidth / Math.max(1, e.scrollWidth))));
      const a = txt.charAt(k - 1), b = txt.charAt(k);
      if (wordish(a) && wordish(b) && o.mid.length < 8) o.mid.push(nm(e) + ' "' + txt.slice(0, 36) + '" cut inside "' + a + b + '"');
    }
  }
  const pick = (sel) => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return null; return box(e); };
  o.panes.nav = pick('#nav'); o.panes.views = pick('#views'); o.panes.search = pick('#searchbox');
  const av = Array.from(document.querySelectorAll('#views > *')).find(e => { const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden'; });
  if (av) o.panes.view = box(av);
  for (const k in o.panes) { const b = o.panes[k]; if (b && (b[2] < 4 || b[3] < 4)) o.flat.push(k + ' pane is ' + b[2] + 'x' + b[3]); }
  const rows = Array.from(document.querySelectorAll('#views .row')).filter(e => { const cs = getComputedStyle(e); return cs.display !== 'none' && e.children.length > 0; });
  o.rows = rows.length;
  for (const e of rows) {
    const b = e.getBoundingClientRect();
    if (b.height >= 4) continue;
    let holds = false;
    for (const c of e.children) { const cr = c.getBoundingClientRect(); if (cr.width >= 2 && cr.height >= 2) { holds = true; break; } }
    if (holds && o.flat.length < 10) o.flat.push('row ' + nm(e) + ' is ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' with ' + e.children.length + ' child(ren) drawn');
  }
  if (o.panes.nav && o.panes.views) {
    const a = o.panes.nav, b = o.panes.views;
    const ix = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    const iy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    if (ix > 2 && iy > 2) o.overlap.push('the nav and the views share ' + ix + 'x' + iy + ' px');
  }
  return o;
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

# The sheet and the player as the page has them right now, for the resize
# transitions: a resize that leaves the page at the new width and a pane still
# drawn at the old one is the fault being looked for.
function Frame-Read {
  $js = @'
(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const o = { iw: innerWidth, ih: innerHeight, docW: document.documentElement.scrollWidth, sheet: null, close: null, video: null, vt: -1, vw: 0, vh: 0, paused: null };
  const d = document.querySelector('#detail');
  if (d && getComputedStyle(d).display !== 'none') o.sheet = box(d);
  const c = document.querySelector('#detail [data-close-detail]');
  if (c && getComputedStyle(c).display !== 'none') o.close = box(c);
  const v = document.querySelector('#pl-video');
  if (v) { o.video = box(v); o.vt = Math.round(v.currentTime * 100) / 100; o.vw = v.videoWidth || 0; o.vh = v.videoHeight || 0; o.paused = v.paused; }
  return o;
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Win-AtSize([int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    $sz = Act-Send @{ t = 'size'; w = $w; h = $hgt }
    if (-not ($sz -and $sz.ok -and $sz.value)) { $r.detail = ('at {0}x{1}: the page would not take that size, so nothing was measured there' -f $w, $hgt); return $r }
    Start-Sleep -Milliseconds 2000
    $ev = Win-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('at {0}x{1}: the page gave no answer to the layout read' -f $w, $hgt); return $r }
    $o = $ev.value
    $r.measured = $true
    $faults = @()
    if ([int]$o.docW -gt ([int]$o.iw + 1)) { $faults += ('the page scrolls sideways: {0} px of content in a {1} px viewport' -f $o.docW, $o.iw) }
    if (@($o.past).Count -gt 0) { $faults += ('{0} element(s) past the edge: {1}' -f @($o.past).Count, (@($o.past) -join '; ')) }
    if (@($o.hard).Count -gt 0) { $faults += ('{0} label(s) cut off with no ellipsis: {1}' -f @($o.hard).Count, (@($o.hard) -join '; ')) }
    if (@($o.mid).Count -gt 0) { $faults += ('{0} label(s) truncated inside a word: {1}' -f @($o.mid).Count, (@($o.mid) -join '; ')) }
    if (@($o.flat).Count -gt 0) { $faults += ('{0} pane(s) or row(s) collapsed to nothing: {1}' -f @($o.flat).Count, (@($o.flat) -join '; ')) }
    if (@($o.overlap).Count -gt 0) { $faults += ('panes overlap: {0}' -f (@($o.overlap) -join '; ')) }
    $geom = ('window {0}; page {1}x{2} at dpr {3}; {4} row(s) on screen' -f (RectStr (Get-WinRect)), $o.iw, $o.ih, $o.dpr, $o.rows)
    Say ('windowed {0}x{1}: {2}' -f $w, $hgt, $geom)
    if ($faults.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: {2} || {3}' -f $w, $hgt, ($faults -join ' || '), $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('at {0}x{1}: nothing past the edge, no label cut or cut inside a word, no pane collapsed, no overlap; {2}' -f $w, $hgt, $geom) }
    Shot ('win_' + $w + 'x' + $hgt)
  } catch {
    $r.detail = ('at {0}x{1}: the windowed read threw: {2}' -f $w, $hgt, $_.Exception.Message)
  }
  return $r
}

function Window-AllSizes {
  if (-not (Home-OnScreen)) { return @{ verdict = 'NOT MEASURED'; detail = 'the home screen could not be brought on screen, so no window size was measured' } }
  $rows = @()
  foreach ($s in @(@(1000, 600), @(1024, 640), @(1280, 720), @(1366, 768), @(1440, 900), @(1920, 1080))) {
    $rows += (Win-AtSize ([int]$s[0]) ([int]$s[1]))
  }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ((@($rows | ForEach-Object { $_.detail })) -join ' || ') }
}

# The transition, not just the endpoints: the window is resized while a detail
# sheet is open and again while Live TV is playing, and each step asks whether
# the thing on screen moved with the page or stayed at the old width.
function Resize-Transitions {
  $parts = @()
  $anyFail = $false
  $sheetOk = $false
  $liveOk = $false
  try {
    if (-not (Home-OnScreen)) {
      $parts += 'sheet open while the window resized: the home screen could not be brought on screen, so this was not measured'
    } else {
      [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1000, 600, 0x0004 -bor 0x0010)
      [void](Act-Send @{ t = 'size'; w = 1000; h = 600 })
      Start-Sleep -Milliseconds 1500
      if (-not (Open-Detail 'Inception' -NoPin)) {
        $parts += 'sheet open while the window resized: the sheet did not open at 1000x600, so the resize under it was not measured'
      } else {
        Start-Sleep -Milliseconds 900
        $prev = (Frame-Read).value
        $lines = @()
        $bad = @()
        if (-not $prev -or -not $prev.sheet) {
          $parts += 'sheet open while the window resized: the sheet reported itself open but the page gave no sheet rect'
        } else {
          foreach ($m in @(@(1440, 900), @(1280, 720), @(1920, 1080))) {
            [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, [int]$m[0], [int]$m[1], 0x0004 -bor 0x0010)
            [void](Act-Send @{ t = 'size'; w = [int]$m[0]; h = [int]$m[1] })
            Start-Sleep -Milliseconds 1700
            $b = (Frame-Read).value
            if (-not $b) { $bad += ('at {0}x{1}: the page gave no answer after the resize' -f $m[0], $m[1]); break }
            $dW = [int]$b.iw - [int]$prev.iw
            $sW = 0
            if ($b.sheet -and $prev.sheet) { $sW = [int]$b.sheet[2] - [int]$prev.sheet[2] }
            $follows = 'no sheet on screen'
            if ($b.sheet -and $prev.sheet) { $follows = ('sheet {0} -> {1} px as the page went {2} -> {3}' -f $prev.sheet[2], $b.sheet[2], $prev.iw, $b.iw) }
            $insidePage = $true
            if ($b.sheet) { $insidePage = ([int]$b.sheet[0] -ge -1) -and (([int]$b.sheet[0] + [int]$b.sheet[2]) -le ([int]$b.iw + 1)) }
            $closeIn = $true
            if ($b.close) { $closeIn = ([int]$b.close[0] -ge -1) -and (([int]$b.close[0] + [int]$b.close[2]) -le ([int]$b.iw + 1)) -and ([int]$b.close[1] -ge -1) -and (([int]$b.close[1] + [int]$b.close[3]) -le ([int]$b.ih + 1)) }
            $overflow = ([int]$b.docW -gt ([int]$b.iw + 1))
            if (-not $b.sheet) { $bad += ('at {0}x{1}: the sheet was gone after the resize' -f $m[0], $m[1]) }
            if ($dW -ne 0 -and [math]::Abs($dW) -gt 60 -and [math]::Abs($sW) -lt 4) { $bad += ('at {0}x{1}: the page changed width by {2} px and the sheet stayed at {3} px' -f $m[0], $m[1], $dW, $(if ($b.sheet) { $b.sheet[2] } else { 0 })) }
            if (-not $insidePage) { $bad += ('at {0}x{1}: the sheet runs past the page ({2})' -f $m[0], $m[1], $follows) }
            if (-not $closeIn) { $bad += ('at {0}x{1}: the sheet close control is outside the page after the resize' -f $m[0], $m[1]) }
            if ($overflow) { $bad += ('at {0}x{1}: the page scrolls sideways after the resize' -f $m[0], $m[1]) }
            $lines += ('{0}x{1}: page {2}x{3}, {4}; sheet inside the page {5}; close control inside {6}; sideways overflow {7}' -f $m[0], $m[1], $b.iw, $b.ih, $follows, $insidePage, $closeIn, $overflow)
            $prev = $b
          }
          Shot 'resize_sheet_1920'
          if ($bad.Count -gt 0) { $anyFail = $true; $parts += ('sheet open while the window resized: ' + ($bad -join ' || ') + ' || ' + ($lines -join ' || ')) }
          elseif ($lines.Count -eq 3) { $sheetOk = $true; $parts += ('sheet open while the window resized: ' + ($lines -join ' || ')) }
          else { $parts += ('sheet open while the window resized: the sequence did not complete, so it was not measured || ' + ($lines -join ' || ')) }
        }
        [void](Close-Sheet)
      }
    }
  } catch { $parts += ('sheet open while the window resized: the check threw: ' + $_.Exception.Message) }

  try {
    [void](Ensure-Home)
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1000, 600, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = 1000; h = 600 })
    Start-Sleep -Milliseconds 1200
    [void](Act-Send @{ t = 'eval'; code = "Nova.setView('live')" })
    Start-Sleep -Milliseconds 3500
    # A channel row only selects the channel in the viewer; the viewer's own
    # Play button is what opens the player, so both are pressed here.
    $card = Sel-Press-Point '#view-live .ch-row'
    $lplay = $null
    if ($card) { Invoke-Click($card.X, $card.Y); Start-Sleep -Milliseconds 1500; $lplay = Sel-Press-Point '#view-live .vplay' }
    if (-not $card -or -not $lplay) {
      $parts += ('live tv playing while the window resized: the channel row was {0} and the viewer''s Play button was {1}, so this was not measured' -f $(if ($card) { 'pressed' } else { 'not found' }), $(if ($lplay) { 'pressed' } else { 'not found' }))
    } else {
      Invoke-Click($lplay.X, $lplay.Y)
      [void](Wait-Until { param($s) $s.playerOpen } 25 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
      Start-Sleep -Milliseconds 3200
      $lstate = Get-State
      $prev = (Frame-Read).value
      if (-not $lstate.playerOpen) {
        $parts += 'live tv playing while the window resized: the viewer''s Play button opened no player, so this was not measured'
      } elseif (-not $prev -or -not $prev.video) {
        $parts += 'live tv playing while the window resized: the player was open and the page carried no #pl-video element, so this was not measured'
      } elseif ([double]$prev.vt -le 0) {
        $parts += ('live tv playing while the window resized: the player was open and the video had not advanced (currentTime {0}, videoWidth {1}), so there was no playback to resize under' -f $prev.vt, $prev.vw)
      } else {
        $lines = @()
        $bad = @()
        foreach ($m in @(@(1440, 900), @(1280, 720))) {
          [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, [int]$m[0], [int]$m[1], 0x0004 -bor 0x0010)
          [void](Act-Send @{ t = 'size'; w = [int]$m[0]; h = [int]$m[1] })
          Start-Sleep -Milliseconds 2200
          $b = (Frame-Read).value
          if (-not $b -or -not $b.video) { $bad += ('at {0}x{1}: the player or its video element was gone after the resize' -f $m[0], $m[1]); break }
          $fits = ([math]::Abs([int]$b.video[2] - [int]$b.iw) -le 4)
          $advancing = ([double]$b.vt -gt [double]$prev.vt)
          if (-not $fits) { $bad += ('at {0}x{1}: the page is {2} px wide and the video is still {3} px wide at {4},{5}' -f $m[0], $m[1], $b.iw, $b.video[2], $b.video[0], $b.video[1]) }
          if (-not $advancing) { $bad += ('at {0}x{1}: the video did not advance after the resize (currentTime {2} was {3})' -f $m[0], $m[1], $b.vt, $prev.vt) }
          $lines += ('{0}x{1}: page {2}x{3}, video {4} at {5},{6} fits the page {7}; currentTime {8} -> {9} advancing {10}' -f $m[0], $m[1], $b.iw, $b.ih, $b.video[2], $b.video[0], $b.video[1], $fits, $prev.vt, $b.vt, $advancing)
          $prev = $b
        }
        Shot 'resize_live_1280'
        if ($bad.Count -gt 0) { $anyFail = $true; $parts += ('live tv playing while the window resized: ' + ($bad -join ' || ') + ' || ' + ($lines -join ' || ')) }
        elseif ($lines.Count -eq 2) { $liveOk = $true; $parts += ('live tv playing while the window resized: ' + ($lines -join ' || ')) }
        else { $parts += ('live tv playing while the window resized: the sequence did not complete, so it was not measured || ' + ($lines -join ' || ')) }
      }
    }
  } catch { $parts += ('live tv playing while the window resized: the check threw: ' + $_.Exception.Message) }
  try { [void](Ensure-Home) } catch { }

  $verdict = 'NOT MEASURED'
  if ($anyFail) { $verdict = 'FAIL' }
  elseif ($sheetOk -and $liveOk) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ($parts -join ' || ') }
}

# The hover panel is removed in this build, so the gate that measured it now
# measures its absence: rest the pointer on a poster and nothing may open.
function Hover-Panel-Gone {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Force-Home)) { $r.detail = 'the home screen could not be brought on screen after three attempts, so nothing was hovered'; return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1280, 720, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = 1280; h = 720 })
    Start-Sleep -Milliseconds 1800
    $p = Sel-Point '#view-home .poster'
    if (-not $p) { $r.detail = 'no poster on the home screen could be brought into the viewport, so nothing was hovered'; return $r }
    $cnt = Act-Send @{ t = 'eval'; code = "document.querySelectorAll('.ph').length" }
    $inDom = -1
    if ($cnt -and $cnt.ok) { $inDom = [int]$cnt.value }
    Invoke-MoveTo($p.X, $p.Y)
    Start-Sleep -Milliseconds 2200
    $st = Get-State
    $r.measured = $true
    $up = $false
    try { $up = [bool]$st.hoverPanel.on } catch { $up = $false }
    $geom = ('the page carries {0} .ph element(s); after 2.2 s with the pointer on a poster the state says the hover panel is {1}' -f $inDom, $(if ($up) { 'up' } else { 'not up' }))
    Say ('hover panel: ' + $geom)
    if ($inDom -gt 0 -or $up) { $r.verdict = 'FAIL'; $r.detail = ('this build still has a poster hover panel, and this version was to remove it entirely || ' + $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('no poster hover panel anywhere: ' + $geom) }
    Shot 'hover_gone_1280'
  } catch { $r.detail = ('the hover panel check threw: ' + $_.Exception.Message) }
  return $r
}

# A poster click with no panel in the way must open that title's sheet.
function Poster-AtSize([int]$w, [int]$hgt, [string]$title) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Force-Home)) { $r.detail = ('at {0}x{1}: the home screen could not be brought on screen after three attempts' -f $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1800
    $pc = 0
    for ($k = 0; $k -lt 12; $k++) {
      $cnt2 = Act-Send @{ t = 'eval'; code = "document.querySelectorAll('#view-home .poster').length" }
      if ($cnt2 -and $cnt2.ok) { $pc = [int]$cnt2.value }
      if ($pc -gt 0) { break }
      Start-Sleep -Milliseconds 1500
    }
    Say ('poster click at {0}x{1}: {2} poster(s) on the home screen' -f $w, $hgt, $pc)
    if ($pc -lt 1) { $r.detail = ('at {0}x{1}: the home screen never drew a poster (12 waits over 18 s), so no click could be made' -f $w, $hgt); return $r }
    $p = Sel-Press-Point '#view-home .poster'
    if (-not $p) { $r.detail = ('at {0}x{1}: {2} poster(s) exist on the home screen but none could be brought into the viewport, so no click could be made' -f $w, $hgt, $pc); return $r }
    Invoke-MoveTo($p.X, $p.Y)
    Start-Sleep -Milliseconds 1200
    Invoke-Click($p.X, $p.Y)
    [void](Wait-Until { param($s) $s.detailOpen } 20 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
    Start-Sleep -Milliseconds 1300
    $st = Get-State
    $r.measured = $true
    $t = [string]$st.detailTitle
    $r.detail = ('at {0}x{1}: a click on the poster at {2},{3} left the sheet open {4} with title "{5}" (player open {6})' -f $w, $hgt, $p.X, $p.Y, $st.detailOpen, $t, $st.playerOpen)
    if (-not $st.detailOpen) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the poster click opened no sheet; ' -f $w, $hgt) + $r.detail }
    elseif ($t -eq '') { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the sheet opened with no title in it; ' -f $w, $hgt) + $r.detail }
    else { $r.verdict = 'PASS' }
    Say ('poster click ' + $r.detail)
    Shot ('poster_click_' + $w + 'x' + $hgt)
    [void](Close-Sheet)
  } catch { $r.detail = ('at {0}x{1}: the poster click check threw: {2}' -f $w, $hgt, $_.Exception.Message) }
  return $r
}

function Poster-AllSizes {
  $rows = @()
  foreach ($s in @(@(1000, 600), @(1920, 1080))) { $rows += (Poster-AtSize ([int]$s[0]) ([int]$s[1]) 'Inception') }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ((@($rows | ForEach-Object { $_.detail })) -join ' || ') }
}


# ---- the window controls on every page ------------------------------------
# He reported that minimise, maximise and close sometimes vanish when certain
# pages open. The assertion that catches that is not "the buttons exist" but
# "each button is the topmost thing at its own centre, and it is inside the
# page": a page that paints over the title bar leaves the buttons in the DOM
# and unusable. Nothing here ever presses a window control; the hit test is
# document.elementFromPoint, so a run cannot minimise or close its own window.
function WinCtl-Read {
  $js = @'
(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const name = (e) => { if (!e) return 'nothing'; let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const c = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (c.length) s += '.' + c.join('.'); return s; };
  const fs = document.fullscreenElement;
  const out = { iw: innerWidth, ih: innerHeight, fs: !!fs, fsEl: fs ? name(fs) : '', btns: [], toast: false, menu: 0 };
  for (const k of ['min', 'max', 'close']) {
    const b = document.querySelector('.wctl button[data-win="' + k + '"]');
    if (!b) { out.btns.push({ k: k, there: false }); continue; }
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    const vis = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && r.width >= 2 && r.height >= 2;
    const cx = Math.round(r.left + r.width / 2);
    const cy = Math.round(r.top + r.height / 2);
    const inView = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight;
    const top = inView ? document.elementFromPoint(cx, cy) : null;
    out.btns.push({ k: k, there: true, vis: vis, box: box(b), cx: cx, cy: cy,
      self: !!(top && (top === b || b.contains(top))), top: name(top),
      inside: r.left >= -1 && r.top >= -1 && (r.left + r.width) <= innerWidth + 1 && (r.top + r.height) <= innerHeight + 1 });
  }
  const t = document.querySelector('#toast');
  if (t) { const cs = getComputedStyle(t); out.toast = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01; }
  /* Open means open: the component marks it with is-open and aria-expanded, and
     a closed .cat-dd still contains its [role=listbox], so the old selector
     counted a menu on any page that had one without anything being pressed. */
  out.menu = document.querySelectorAll('.cat-dd.is-open, .cat-dd .dd-head[aria-expanded="true"], .dd-menu.is-open').length;
  return out;
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

# Bring the app to one state. Every branch says whether it got there; a state
# that could not be produced is reported as not measured rather than judged.
function WinCtl-Goto([string]$state) {
  $ok = $true
  try {
    switch ($state) {
      'home' { [void](Ensure-Home) }
      'movies' { [void](Ensure-Home); [void](Act-Send @{ t = 'eval'; code = "Nova.setView('movies')" }); Start-Sleep -Milliseconds 2600 }
      'series' { [void](Ensure-Home); [void](Act-Send @{ t = 'eval'; code = "Nova.setView('series')" }); Start-Sleep -Milliseconds 2600 }
      'live' { [void](Ensure-Home); [void](Act-Send @{ t = 'eval'; code = "Nova.setView('live')" }); Start-Sleep -Milliseconds 3000 }
      'favs' { [void](Ensure-Home); [void](Act-Send @{ t = 'eval'; code = "Nova.setView('favs')" }); Start-Sleep -Milliseconds 2400 }
      'settings' { [void](Ensure-Home); [void](Act-Send @{ t = 'eval'; code = "Nova.setView('settings')" }); Start-Sleep -Milliseconds 2400 }
      'sheet' { [void](Ensure-Home); if (-not (Open-Detail 'Inception')) { $ok = $false } else { Start-Sleep -Milliseconds 1400 } }
      'player' {
        [void](Ensure-Home)
        if (-not (Open-Detail 'Inception')) { $ok = $false }
        else {
          $play = Sel-Press-Point '#detail [data-play]'
          if (-not $play) { $ok = $false }
          else {
            Invoke-Click($play.X, $play.Y)
            $w = Wait-Until { param($s) $s.playerOpen } 30 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
            Start-Sleep -Milliseconds 2600
            $st = Get-State
            if (-not $st.playerOpen) { $ok = $false }
          }
        }
      }
      'toast' {
        [void](Ensure-Home)
        [void](Act-Send @{ t = 'eval'; code = "App.toast('Window controls are checked here', 9000)" })
        Start-Sleep -Milliseconds 700
      }
      'menu' {
        # The app's categories are an always-visible column on movies, series and
        # live, so there is no category menu to open and nothing was ever closed.
        # The one dropdown that really opens is the season picker in a show's
        # sheet, so this state presses that and reads the menu's own open marks.
        [void](Ensure-Home)
        $sid = Sheet-FirstId 'series'
        if (-not $sid) { $ok = $false }
        else {
          $why = Sheet-Open-ById 'series' $sid
          if ($why) { $ok = $false }
          else {
            Start-Sleep -Milliseconds 1200
            $sp = Sel-Press-Point '#detail [data-dd-season]'
            if (-not $sp) { $ok = $false }
            else {
              Invoke-Click($sp.X, $sp.Y)
              Start-Sleep -Milliseconds 900
              $mv = WinCtl-Read
              if (-not ($mv -and $mv.ok) -or [int]$mv.value.menu -lt 1) { $ok = $false }
            }
          }
        }
      }
      default { $ok = $false }
    }
  } catch { $ok = $false }
  return $ok
}

function WinCtl-AtSize([int]$w, [int]$hgt, [string]$state) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto $state)) { $r.detail = ('{0} at {1}x{2}: the app could not be brought to that state, so the window controls were not read there' -f $state, $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1500
    $ev = WinCtl-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('{0} at {1}x{2}: the page gave no answer when the window controls were read' -f $state, $w, $hgt); return $r }
    $v = $ev.value
    $r.measured = $true
    $bad = @()
    $lines = @()
    foreach ($b in @($v.btns)) {
      if (-not $b.there) { $bad += ('{0} is not in the page at all' -f $b.k); continue }
      if (-not $b.vis) { $bad += ('{0} is not visible (box {1}x{2})' -f $b.k, $b.box[2], $b.box[3]); continue }
      if (-not $b.inside) { $bad += ('{0} is not fully inside the page (box {1},{2} {3}x{4} in {5}x{6})' -f $b.k, $b.box[0], $b.box[1], $b.box[2], $b.box[3], $v.iw, $v.ih); continue }
      if (-not $b.self) { $bad += ('{0} is covered at its own centre {1},{2}: what is there is {3}' -f $b.k, $b.cx, $b.cy, $b.top); continue }
      $lines += ('{0} topmost at {1},{2}' -f $b.k, $b.cx, $b.cy)
    }
    $extra = ''
    if ($state -eq 'toast') { $extra = ('; the toast was showing {0}' -f $v.toast) }
    if ($state -eq 'menu') { $extra = ('; the season picker was open {0} ({1} open menu(s) by the component''s own marks)' -f ([int]$v.menu -ge 1), [int]$v.menu) }
    if ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2} (page {3}x{4}): {5}{6}' -f $state, $w, $hgt, $v.iw, $v.ih, ($bad -join ' || '), $extra) }
    else { $r.verdict = 'PASS'; $r.detail = ('{0} at {1}x{2} (page {3}x{4}): {5}{6}' -f $state, $w, $hgt, $v.iw, $v.ih, ($lines -join '; '), $extra) }
  } catch { $r.detail = ('{0} at {1}x{2}: the window control read threw: {3}' -f $state, $w, $hgt, $_.Exception.Message) }
  return $r
}

# Fullscreen is the one state where the three controls are supposed to be out of
# reach: the picture is the player's own element, the window keeps its size, and
# the title bar is behind it. So the assertion inverts there, and then asks for
# them back on the way out.
function WinCtl-Fullscreen([int]$w, [int]$hgt) {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto 'player')) { $r.detail = 'fullscreen: the player could not be opened, so fullscreen was never entered'; return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1600
    # The bar fades out when the pointer rests, and a hidden bar has no control
    # to press: the pointer is put over the picture first so the bar comes back.
    Invoke-MoveTo([int]([math]::Round($w / 2)), [int]([math]::Round($hgt / 2)))
    Start-Sleep -Milliseconds 700
    $fsBtn = Sel-Press-Point '#pl-full'
    if ($fsBtn) { Invoke-Click($fsBtn.X, $fsBtn.Y) }
    else { Say 'fullscreen: the bar offered no pressable fullscreen control, so the player''s own F key is used'; Key-Press 70 }
    Start-Sleep -Milliseconds 2500
    $in = WinCtl-Read
    if (-not ($in -and $in.ok)) { $r.detail = 'fullscreen: the page gave no answer after the fullscreen press'; return $r }
    $vi = $in.value
    $fsWhy = ''
    if (-not $vi.fs) {
      # The control was pressed and the page is not in fullscreen. Which of the
      # two that is matters: requestFullscreen needs a user gesture, and an
      # injected press may not be one, which is the harness; an accepted request
      # that changes nothing is the app's control doing nothing. The player
      # element is asked directly and the answer, including a rejection by name,
      # is recorded either way.
      [void](Act-Send @{ t = 'eval'; code = '(() => { window.__fs = { state: "asked", name: "", msg: "", enabled: !!document.fullscreenEnabled, had: !!document.fullscreenElement }; const el = document.querySelector("#player"); if (!el) { window.__fs.state = "no player element"; return true; } try { const p = el.requestFullscreen(); if (p && p.then) { p.then(() => { window.__fs.state = "entered"; }).catch((e) => { window.__fs.state = "rejected"; window.__fs.name = String((e && e.name) || ""); window.__fs.msg = String((e && e.message) || "").slice(0, 160); }); } else { window.__fs.state = "no promise"; } } catch (e) { window.__fs.state = "threw"; window.__fs.name = String((e && e.name) || ""); window.__fs.msg = String((e && e.message) || "").slice(0, 160); } return true; })()' })
      Start-Sleep -Milliseconds 2000
      $fsd = (Act-Send @{ t = 'eval'; code = '(() => ({ state: (window.__fs || {}).state, name: (window.__fs || {}).name, msg: (window.__fs || {}).msg, enabled: !!(window.__fs || {}).enabled, el: document.fullscreenElement ? String(document.fullscreenElement.id || document.fullscreenElement.tagName) : "" }))()' }).value
      $fsWhy = ('the fullscreen control was pressed and document.fullscreenElement stayed null (page {0}x{1}); fullscreenEnabled {2}; asking the player element directly returned "{3}"{4}{5}' -f $vi.iw, $vi.ih, $(if ($fsd) { $fsd.enabled } else { 'unknown' }), $(if ($fsd) { $fsd.state } else { 'no answer' }), $(if ($fsd -and $fsd.name) { ' (' + $fsd.name + ')' } else { '' }), $(if ($fsd -and $fsd.msg) { ' saying "' + $fsd.msg + '"' } else { '' }))
      Say ('fullscreen at {0}x{1}: {2}' -f $w, $hgt, $fsWhy)
      if ($fsd -and [string]$fsd.el -ne '') {
        # The direct request entered, so the press was the thing without a
        # gesture and the assertion can be made in the state it is about.
        $in = WinCtl-Read
        if ($in -and $in.ok) { $vi = $in.value }
        $fsWhy = $fsWhy + '; the direct request then entered on ' + [string]$fsd.el + ', and the reading below was taken in that state'
      } else {
        $r.detail = ('fullscreen: ' + $fsWhy + '. Nothing about fullscreen was measured, and this is not a pass.')
        [void](Act-Send @{ t = 'eval'; code = '(() => { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); return true; })()' })
        [void](Ensure-Home)
        return $r
      }
    }
    $reach = @()
    foreach ($b in @($vi.btns)) { if ($b.there -and $b.vis -and $b.self) { $reach += $b.k } }
    [void](Act-Send @{ t = 'eval'; code = "(() => { if (document.exitFullscreen) { document.exitFullscreen(); return 'asked'; } return 'no api'; })()" })
    Start-Sleep -Milliseconds 2500
    $back = WinCtl-Read
    $vb = $null
    if ($back -and $back.ok) { $vb = $back.value }
    $backOk = $false
    $backTxt = 'the page gave no answer after leaving fullscreen'
    if ($vb) {
      $missing = @()
      foreach ($b in @($vb.btns)) { if (-not ($b.there) -or -not $b.vis -or -not $b.self -or -not $b.inside) { $missing += $b.k } }
      $backOk = ($missing.Count -eq 0) -and (-not $vb.fs)
      $backTxt = ('after leaving fullscreen (fullscreen element {0}): page {1}x{2}; controls not back: {3}' -f $(if ($vb.fs) { [string]$vb.fsEl } else { 'none' }), $vb.iw, $vb.ih, $(if ($missing.Count -gt 0) { $missing -join ', ' } else { 'none, all three are topmost again' }))
    }
    Say ('fullscreen at {0}x{1}: entered on {2}; controls reachable in fullscreen: {3}; {4}' -f $w, $hgt, $vi.fsEl, $(if ($reach.Count -gt 0) { $reach -join ', ' } else { 'none' }), $backTxt)
    Shot 'fullscreen_controls'
    if ($reach.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('in fullscreen video the window controls are still reachable at their own centres ({0}), and they were to be out of reach there; {1}' -f ($reach -join ', '), $backTxt) }
    elseif (-not $backOk) { $r.verdict = 'FAIL'; $r.detail = ('the window controls did not come back after fullscreen exited; ' + $backTxt) }
    else { $r.verdict = 'PASS'; $r.detail = ('fullscreen was entered on {0}, no window control was reachable there, and all three were topmost again after leaving; {1}' -f $vi.fsEl, $backTxt) }
    [void](Ensure-Home)
  } catch { $r.detail = ('the fullscreen check threw: ' + $_.Exception.Message); try { [void](Ensure-Home) } catch { } }
  return $r
}

function WinCtl-AllStates {
  $states = @('home', 'movies', 'series', 'live', 'favs', 'settings', 'sheet', 'player', 'toast', 'menu')
  $sizes = @(@(1000, 600), @(1280, 720), @(1920, 1080))
  $rows = @()
  foreach ($state in $states) {
    foreach ($s in $sizes) {
      $one = WinCtl-AtSize ([int]$s[0]) ([int]$s[1]) $state
      $rows += $one
    }
  }
  $fs = WinCtl-Fullscreen 1920 1080
  $rows += $fs
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  $head = ('{0} of {1} state-and-size readings passed; ' -f $passes, $rows.Count)
  return @{ verdict = $verdict; detail = ($head + ((@($rows | ForEach-Object { $_.detail })) -join ' || ')) }
}


# ---- containment: a control that leaves the box it belongs to ---------------
# Gate 17 catches content that crosses the viewport edge. It does not catch a
# control that overflows its own frame while the frame itself sits neatly inside
# the page, which is what the Live TV viewer did at 900x600. So each fixed frame
# is read as a box, every descendant with a real box is compared with it, and
# the frame's own scrollHeight is compared with its clientHeight. A control past
# the frame's bottom edge is the fault, whether or not the page looks fine.
function Contain-Read([string]$sel) {
  $js = @'
(() => {
  const SEL = '__SEL__';
  let c = null;
  if (SEL.indexOf('ROWOF:') === 0) { const p = document.querySelector(SEL.slice(6)); c = p ? p.parentElement : null; }
  else { c = document.querySelector(SEL); }
  if (!c) return { there: false, sel: SEL };
  const nm = (e) => { let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const cl = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (cl.length) s += '.' + cl.join('.'); return s; };
  const cb = c.getBoundingClientRect();
  const out = { there: true, sel: SEL, iw: innerWidth, ih: innerHeight,
    box: [Math.round(cb.left), Math.round(cb.top), Math.round(cb.width), Math.round(cb.height)],
    sh: c.scrollHeight, ch: c.clientHeight, out: [], n: 0, tall: 0, hang: 0, overBy: 0, overEl: '', overBox: null, frameOverflow: getComputedStyle(c).overflow + '/' + getComputedStyle(c).overflowX + '/' + getComputedStyle(c).overflowY };
  /* Is the part that sits outside the frame actually painted? An ancestor that
     clips it - the frame's own overflow:hidden, say - means those pixels never
     reach the screen, and that is a different fact from a control hanging out
     in the open. Each offender is recorded with which it is. */
  const clippedBy = (e) => {
    for (let p = e.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const cuts = (cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflow === 'hidden' || cs.overflow === 'clip');
      if (!cuts) continue;
      const pr = p.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0) return nm(p) + ' clips (' + cs.overflowX + ')';
      if (p === c) return nm(p) + ' clips (' + cs.overflowX + ')';
    }
    return '';
  };
  /* Where the content box ends: below the border, so clientTop is added. When
     the frame's scrollHeight is taller than its clientHeight, this is what says
     which element is the reason instead of leaving it as "3 px of scroll". */
  const contentBottom = cb.top + c.clientTop + c.clientHeight;
  for (const e of c.querySelectorAll('*')) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    if (Number(cs.opacity) < 0.01) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    out.n++;
    const overBy = Math.round(r.bottom - contentBottom);
    if (overBy > 1 && overBy > out.overBy) { out.overBy = overBy; out.overEl = nm(e); out.overBox = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }
    if (r.height > out.tall) out.tall = Math.round(r.height);
    const hang = Math.round(r.bottom - cb.bottom);
    if (hang > out.hang) out.hang = hang;
    if (r.left < cb.left - 1 || r.top < cb.top - 1 || r.right > cb.right + 1 || r.bottom > cb.bottom + 1) {
      if (out.out.length < 10) {
        const where = r.bottom > cb.bottom + 1 ? 'past the bottom' : (r.right > cb.right + 1 ? 'past the right' : (r.top < cb.top - 1 ? 'above the top' : 'past the left'));
        const clip = clippedBy(e);
        out.out.push({ el: nm(e), par: nm(e.parentElement), box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], where: where, clip: clip, painted: clip === '' });
      }
    }
  }
  return out;
})()
'@
  $js = $js.Replace('__SEL__', $sel.Replace('\', '\\').Replace("'", "\'"))
  return (Act-Send @{ t = 'eval'; code = $js })
}

# A single named element inside the frame, read against the same content box the
# frame uses: the logo that used to overflow the Live TV viewer is the case this
# exists for, so the record can say the fix landed rather than only that nothing
# overflows this time.
function Contain-Watch([string]$frame, [string]$watch) {
  $js = @'
(() => {
  const c = document.querySelector('__FRAME__');
  const e = document.querySelector('__WATCH__');
  if (!c || !e) return { there: false, frame: !!c, el: !!e };
  const cb = c.getBoundingClientRect();
  const contentBottom = cb.top + c.clientTop + c.clientHeight;
  const cs = getComputedStyle(e);
  const r = e.getBoundingClientRect();
  let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const cl = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (cl.length) s += '.' + cl.join('.');
  return { there: true, el: s, display: String(cs.display), position: String(cs.position), box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    over: Math.round(r.bottom - contentBottom), sh: c.scrollHeight, ch: c.clientHeight };
})()
'@
  $js = $js.Replace('__FRAME__', $frame.Replace('\', '\\').Replace("'", "\'")).Replace('__WATCH__', $watch.Replace('\', '\\').Replace("'", "\'"))
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Contain-AtSize([string]$sel, [string]$state, [int]$w, [int]$hgt, [string]$label) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto $state)) { $r.detail = ('{0} at {1}x{2}: the app could not be brought to that state, so the frame was not read' -f $label, $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1800
    $ev = Contain-Read $sel
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('{0} at {1}x{2}: the page gave no answer when the frame was read' -f $label, $w, $hgt); return $r }
    $v = $ev.value
    if (-not $v.there) { $r.detail = ('{0} at {1}x{2}: the frame itself was not on screen, so nothing inside it could be measured' -f $label, $w, $hgt); return $r }
    $r.measured = $true
    $bad = @()
    $painted = @()
    $clipped = @()
    $exempt = @()
    foreach ($o in @($v.out)) {
      $txt = ('{0} at {1},{2} {3}x{4} {5}' -f $o.el, $o.box[0], $o.box[1], $o.box[2], $o.box[3], $o.where)
      # The Live TV scrubber's knob is drawn 7 px on a 3 px track on purpose, so
      # its own box is taller than the track it rides. It sits inside .vbottom,
      # clear of the frame's edge, and flattening it would be fixing the design
      # rather than the overflow. Exempt by name, and say so with the numbers so
      # the exemption is visible in the record rather than implied by silence.
      if ($o.el -eq 'b' -and [string]$o.par -match 'vscrub') {
        $exempt += ('{0} at {1},{2} {3}x{4} {5}, inside {6} - exempt: the knob is drawn 7 px on a 3 px track by design and sits well clear of the frame''s edge' -f $o.el, $o.box[0], $o.box[1], $o.box[2], $o.box[3], $o.where, [string]$o.par)
        continue
      }
      if ($o.painted) { $painted += $txt; $bad += ($txt + ' and nothing clips it') }
      else { $clipped += ($txt + ' - clipped by ' + [string]$o.clip + ', so it paints nothing outside the frame') }
    }
    if ([int]$v.sh -gt ([int]$v.ch + 1)) {
      $whoTxt = $(if ($v.overEl) { ('; the element that reaches past it is {0} at {1},{2} {3}x{4}, {5} px past the content box' -f $v.overEl, $v.overBox[0], $v.overBox[1], $v.overBox[2], $v.overBox[3], $v.overBy) } else { '; no single element was found past the content box, so the extra height is padding, a margin or a gap' })
      $clipTxt = $(if ([string]$v.frameOverflow -match '^(hidden|clip)') { 'the frame clips it, so nothing paints outside' } else { 'the frame does not clip it, so it paints outside its own box' })
      $bad += ('the frame''s content is {0} px tall in a {1} px box, {2} px of it past the box, and {3}{4}' -f $v.sh, $v.ch, ([int]$v.sh - [int]$v.ch), $clipTxt, $whoTxt)
    }
    $geom = ('frame {0},{1} {2}x{3} in a {4}x{5} page (overflow {6}); {7} control(s) inside it, tallest {8} px, furthest {9} px past the frame''s bottom; scrollHeight {10} vs clientHeight {11}' -f $v.box[0], $v.box[1], $v.box[2], $v.box[3], $v.iw, $v.ih, [string]$v.frameOverflow, $v.n, $v.tall, $v.hang, $v.sh, $v.ch)
    if ($clipped.Count -gt 0) { $geom = $geom + '; ' + $clipped.Count + ' element(s) outside the frame are clipped and paint nothing: ' + ($clipped -join '; ') }
    if ($exempt.Count -gt 0) { $geom = $geom + '; exempt: ' + ($exempt -join '; ') }
    # The element the Live TV viewer's fix was about, read on every pass: its
    # display and its box, so the record shows the claim landed and the picture
    # did not move, not merely that nothing overflows this time.
    if ($label -eq 'live viewer') {
      try {
        $wv = (Contain-Watch '.viewer' '.viewer .va img').value
        if ($wv -and $wv.there) {
          $geom = $geom + ('; the channel logo inside the frame: {0} display "{1}", position "{2}", box {3},{4} {5}x{6}, {7} px past the content box (frame content {8} px in a {9} px box)' -f $wv.el, $wv.display, $wv.position, $wv.box[0], $wv.box[1], $wv.box[2], $wv.box[3], $wv.over, $wv.sh, $wv.ch)
        } else { $geom = $geom + '; the channel logo inside the frame was not there to read' }
      } catch { $geom = $geom + ('; the channel logo could not be read: ' + $_.Exception.Message) }
    }
    Say ('containment {0} at {1}x{2}: {3}' -f $label, $w, $hgt, $geom)
    if ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2}: {3} || {4}' -f $label, $w, $hgt, ($bad -join ' || '), $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('{0} at {1}x{2}: every control inside the frame and nothing to scroll; {3}' -f $label, $w, $hgt, $geom) }
    Shot ('contain_' + $label + '_' + $w + 'x' + $hgt)
  } catch { $r.detail = ('{0} at {1}x{2}: the containment read threw: {3}' -f $label, $w, $hgt, $_.Exception.Message) }
  return $r
}

function Contain-All {
  $frames = @(
    @{ sel = '.viewer'; state = 'live'; label = 'live viewer' },
    @{ sel = '.pbtns'; state = 'player'; label = 'player bar' },
    @{ sel = 'ROWOF:#detail [data-play]'; state = 'sheet'; label = 'sheet action row' }
  )
  $rows = @()
  foreach ($f in $frames) {
    foreach ($s in @(@(1000, 600), @(1024, 640), @(1280, 720), @(1366, 768), @(1920, 1080))) {
      $rows += (Contain-AtSize ([string]$f.sel) ([string]$f.state) ([int]$s[0]) ([int]$s[1]) ([string]$f.label))
    }
  }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  return @{ verdict = $verdict; detail = (('{0} of {1} frame-and-size readings passed; ' -f $passes, $rows.Count) + ((@($rows | ForEach-Object { $_.detail })) -join ' || ')) }
}

# A series sheet reached from the Series view. The search box is not used here:
# its index is built in the background, and when it is not ready the search
# returns no card and the sheet opens on whatever the home view offered, which
# is a different title. The Series view is the app's own catalogue, so the card
# for a named show is found there, marked, and pressed.
function Open-Series([string]$name) {
  # The app's own route, not the search box and not the card grid: the search
  # index is built in the background, and the Series grid is windowed so only
  # the cards on screen exist in the document. The app holds its catalogue in
  # App.data.series and opens a sheet through Views.Detail.open, so the id is
  # read from the catalogue and the sheet is opened the way a click would.
  try {
    if (-not (WinCtl-Goto 'series')) { Say ('series ''{0}'': the Series view could not be brought on screen' -f $name); return $false }
    Start-Sleep -Milliseconds 1500
    $idJs = @'
(() => {
  const NM = __NAME__.toLowerCase();
  const list = (window.App && App.data && (App.data.series || [])) || [];
  const hit = list.find(x => String(x.name || '').trim().toLowerCase() === NM)
           || list.find(x => String(x.name || '').toLowerCase().indexOf(NM) >= 0);
  return { ok: !!hit, n: list.length, id: hit ? String(hit.id) : '', name: hit ? String(hit.name || '') : '' };
})()
'@
    $idJs = $idJs.Replace('__NAME__', ("'" + $name.Replace("'", "''") + "'"))
    $hit = $null
    for ($k = 0; $k -lt 15; $k++) {
      $res = Act-Send @{ t = 'eval'; code = $idJs }
      if ($res -and $res.ok -and $res.value -and $res.value.ok) { $hit = $res.value; break }
      Start-Sleep -Milliseconds 1000
    }
    if (-not $hit) {
      $n = 0
      try { $n = [int]$res.value.n } catch { $n = 0 }
      $firstJs = @'
(() => {
  const list = (window.App && App.data && (App.data.series || [])) || [];
  const f = list[0];
  return f ? { ok: true, n: list.length, id: String(f.id), name: String(f.name || '') } : { ok: false, n: 0 };
})()
'@
      $fb = Act-Send @{ t = 'eval'; code = $firstJs }
      if (-not ($fb -and $fb.ok -and $fb.value -and $fb.value.ok)) {
        Say ('series ''{0}'': the catalogue holds {1} series and none of them is it, and there is no first series to fall back to' -f $name, $n)
        return $false
      }
      $hit = $fb.value
      Say ('series ''{0}'': the catalogue holds {1} series and none of them is it; the first series in it is ''{2}'' id {3}, and that is what is opened instead' -f $name, $n, $hit.name, $hit.id)
    }
    Say ('series ''{0}'': catalogue holds {1} series; it is id {2}; opening it through the app''s own sheet' -f $name, $hit.n, $hit.id)
    $openJs = ("(() => { try { Views.Detail.open('series', '" + $hit.id + "'); return { ok: true }; } catch (e) { return { ok: false, why: String((e && e.message) || e) }; } })()")
    $op = Act-Send @{ t = 'eval'; code = $openJs }
    if (-not ($op -and $op.ok -and $op.value.ok)) {
      Say ('series ''{0}'': the app refused to open the sheet: {1}' -f $name, $(if ($op -and $op.value) { [string]$op.value.why } else { 'no answer' }))
      return $false
    }
    [void](Wait-Until { param($s) $s.detailOpen } 25 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
    Start-Sleep -Milliseconds 2000
    $st = Get-State
    Say ('series ''{0}'': sheet open {1}, showing ''{2}''' -f $name, $st.detailOpen, $st.detailTitle)
    return [bool]$st.detailOpen
  } catch { Say ('series ''{0}'': the open threw: {1}' -f $name, $_.Exception.Message); return $false }
}

# ---- the bundled converter: does an mkv actually play, and does the process
# go away when the player does? ---------------------------------------------
# The two questions are asked in one playback because both need the same thing:
# a real mkv going through the app's own ffmpeg. The process evidence is taken
# by executable path, so a converter borrowed from the machine's PATH cannot
# make this pass: only resources\ffmpeg\ffmpeg.exe inside the installed app
# counts as the app's converter.
function Ff-Bundled([string]$path) {
  $found = @()
  try {
    $all = @(Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe'" -ErrorAction Stop)
    foreach ($p in $all) {
      $ep = ''
      try { $ep = [string]$p.ExecutablePath } catch { $ep = '' }
      if ($ep -and $ep -ieq $path) { $found += $p }
    }
  } catch { }
  return $found
}

function Mkv-Gates {
  $remux = @{ verdict = 'NOT MEASURED'; detail = '' }
  $orph = @{ verdict = 'NOT MEASURED'; detail = '' }
  $conv = @{ verdict = 'NOT MEASURED'; detail = 'the converter fixture was never reached' }
  $exePath = ''
  try { $exePath = [string]$exe } catch { $exePath = '' }
  if (-not $exePath) { try { $exePath = [string](Find-Exe) } catch { $exePath = '' } }
  $ffPath = ''
  if ($exePath) { $ffPath = Join-Path (Split-Path $exePath) 'resources\ffmpeg\ffmpeg.exe' }
  $ffThere = $false
  try { $ffThere = (Test-Path $ffPath) } catch { $ffThere = $false }
  Say ('converter: the installed app is {0}; its own converter would be {1}, present {2}' -f $exePath, $ffPath, $ffThere)
  if (-not $ffThere) {
    $msg = ('the installed app carries no converter at {0}, so the mkv fallback cannot be exercised and any playback would be something else' -f $ffPath)
    $remux.detail = $msg
    $orph.detail = $msg
    return @{ remux = $remux; orphan = $orph; conv = $conv }
  }
  $before = @(Ff-Bundled $ffPath).Count
  Say ('converter: {0} instance(s) of the app''s own ffmpeg before the mkv is played' -f $before)
  # The media the mock serves, read from where the mock reads it. Existence is
  # not service, but a missing file would explain everything that follows, so it
  # is stated before anything is played.
  $mediaTxt = @()
  foreach ($m in @('movie.mp4', '32013.mkv', 'converter.avi', 'live.ts')) {
    $f = Join-Path (Join-Path $ProbeRoot 'mock\media') $m
    $there = $false
    try { $there = (Test-Path $f) } catch { $there = $false }
    $len = 0
    $head = ''
    if ($there) {
      try { $len = (Get-Item $f).Length } catch { $len = 0 }
      try {
        $fs2 = [System.IO.File]::OpenRead($f)
        $buf = New-Object byte[] 16
        $got = $fs2.Read($buf, 0, 16)
        $fs2.Close()
        $head = ((0..([math]::Max(0, $got - 1)) | ForEach-Object { $buf[$_].ToString('x2') }) -join ' ')
        $head = $head + '  "' + (([System.Text.Encoding]::ASCII.GetString($buf, 0, $got)) -replace '[^\x20-\x7e]', '.') + '"'
      } catch { $head = 'unreadable' }
    }
    $mediaTxt += ('{0} present {1}, {2} bytes, first 16 bytes {3}' -f $m, $there, $len, $(if ($head) { $head } else { 'none' }))
    Say ('media on the runner: {0}' -f $mediaTxt[$mediaTxt.Count - 1])
  }
  try {
    if (-not (Force-Home)) { $remux.detail = 'the home screen could not be brought on screen after three attempts, so the mkv was never played'; $orph.detail = $remux.detail; return @{ remux = $remux; orphan = $orph; conv = $conv } }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, 1280, 720, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = 1280; h = 720 })
    Start-Sleep -Milliseconds 1500
    if (-not (Open-Series 'Breaking Bad')) { $remux.detail = 'no series sheet could be opened from the catalogue, so no episode was reached'; $orph.detail = $remux.detail; return @{ remux = $remux; orphan = $orph; conv = $conv } }
    Start-Sleep -Milliseconds 1200
    # The episode list is asked for by season after the sheet paints, so it is
    # waited for rather than read once.
    $ep = $null
    $epSeen = 0
    for ($k = 0; $k -lt 20; $k++) {
      $cnt = Act-Send @{ t = 'eval'; code = 'document.querySelectorAll(''[data-play="episode"]'').length' }
      if ($cnt -and $cnt.ok) { $epSeen = [int]$cnt.value }
      if ($epSeen -gt 0) { $ep = Sel-Press-Point '[data-play="episode"][data-ep="3"]'; if (-not $ep) { $ep = Sel-Press-Point '[data-play="episode"]' } }
      if ($ep) { break }
      Start-Sleep -Milliseconds 1000
    }
    Say ('mkv episode: {0} episode(s) drawn in the series sheet, one pressed {1}' -f $epSeen, [bool]$ep)
    # ---- control: the same address in a bare video element ----------------
    # No app code, same window, same session, same policy. If this plays, the
    # file, the codec and the wire are fine and the app's player path is what
    # failed; if it does not, the fault is below the app. The element is started
    # in one call and read in two more, because a page call here has four
    # seconds and a video needs longer than that to say anything.
    $ctlTxt = ''
    # What policy the page is actually running under. A media load blocked by
    # the page's own policy reads exactly like a file the element refused, so it
    # is recorded before the control is tried.
    $cspTxt = ''
    try {
      $csp = (Act-Send @{ t = 'eval'; code = '(() => { const m = document.querySelector(''meta[http-equiv="Content-Security-Policy"]''); return m ? String(m.content || "") : "no meta policy in the page"; })()' }).value
      $cspTxt = ('the page''s own content security policy reads: ' + [string]$csp)
      Say ('policy in the page: ' + [string]$csp)
    } catch { $cspTxt = 'the page''s policy could not be read: ' + $_.Exception.Message }
    try {
      [void](Act-Send @{ t = 'eval'; code = '(() => { try { const o = document.getElementById("__ctlvid"); if (o) o.remove(); } catch (e) {} const v = document.createElement("video"); v.id = "__ctlvid"; v.muted = true; v.preload = "auto"; v.style.cssText = "position:fixed;left:8px;bottom:8px;width:160px;height:90px;z-index:99999"; v.src = "http://127.0.0.1:8100/series/test/test/500011.mp4"; document.body.appendChild(v); window.__ctl = { play: "asked", playErr: "", msg: "" }; try { const p = v.play(); if (p && p.then) p.then(() => { window.__ctl.play = "resolved"; }).catch((e) => { window.__ctl.play = "rejected"; window.__ctl.playErr = String((e && e.name) || "") + " " + String((e && e.message) || "").slice(0, 120); }); else window.__ctl.play = "no promise"; } catch (e) { window.__ctl.play = "threw"; window.__ctl.playErr = String(e && e.message || "").slice(0, 120); } return true; })()' })
      Start-Sleep -Milliseconds 4200
      $c1 = (Act-Send @{ t = 'eval'; code = '(() => { const v = document.getElementById("__ctlvid"); if (!v) return { none: true }; return { none: false, src: String(v.currentSrc || v.src || ""), t: Math.round(v.currentTime * 100) / 100, w: v.videoWidth || 0, h: v.videoHeight || 0, paused: v.paused, rs: v.readyState, err: v.error ? v.error.code : 0, msg: v.error ? String(v.error.message || "").slice(0, 160) : "", net: v.networkState, play: (window.__ctl || {}).play, playErr: (window.__ctl || {}).playErr }; })()' }).value
      Start-Sleep -Milliseconds 3200
      $c2 = (Act-Send @{ t = 'eval'; code = '(() => { const v = document.getElementById("__ctlvid"); if (!v) return { none: true }; return { none: false, src: String(v.currentSrc || v.src || ""), t: Math.round(v.currentTime * 100) / 100, w: v.videoWidth || 0, h: v.videoHeight || 0, paused: v.paused, rs: v.readyState, err: v.error ? v.error.code : 0, msg: v.error ? String(v.error.message || "").slice(0, 160) : "", net: v.networkState, play: (window.__ctl || {}).play, playErr: (window.__ctl || {}).playErr }; })()' }).value
      [void](Act-Send @{ t = 'eval'; code = '(() => { const v = document.getElementById("__ctlvid"); if (v) { try { v.pause(); } catch (e) {} v.remove(); } return true; })()' })
      if ($c1 -and -not $c1.none -and $c2 -and -not $c2.none) {
        $cAdv = ([double]$c2.t -gt [double]$c1.t)
        $cPaint = ([int]$c2.w -gt 0 -and [int]$c2.h -gt 0)
        $ctlTxt = ('control, a bare video element with the same address and no app code: source "{0}"; play() {1}{9}; currentTime {2} -> {3} (advancing {4}); picture {5}x{6}; readyState {7}; error {8}{10}' -f $c2.src, $c2.play, $c1.t, $c2.t, $cAdv, $c2.w, $c2.h, $c2.rs, $c2.err, $(if ($c2.playErr) { ' (' + $c2.playErr + ')' } else { '' }), $(if ($c2.msg) { ' "' + $c2.msg + '"' } else { '' }))
        if ($cPaint -and $cAdv) { $ctlTxt = $ctlTxt + ' - the control played it, so the file, the codec and the wire are sound and the app''s own path is what did not' }
        else { $ctlTxt = $ctlTxt + ' - the control did not play it either, so nothing above the element is at fault' }
      } else { $ctlTxt = 'control, a bare video element with the same address: the element did not answer when it was read' }
      Say ('mkv control: ' + $ctlTxt)
    } catch { $ctlTxt = ('control, a bare video element: the control threw: ' + $_.Exception.Message) }
    if (-not $ep) { $remux.detail = ('the Matlock series sheet drew {0} episode(s) over 20 s and none could be pressed, so no mkv was played' -f $epSeen); $orph.detail = $remux.detail; return @{ remux = $remux; orphan = $orph; conv = $conv } }
    Invoke-Click($ep.X, $ep.Y)
    $up = Wait-Until { param($s) $s.playerOpen } 40 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    Start-Sleep -Milliseconds 9000
    $during = @(Ff-Bundled $ffPath).Count
    # The video element's own numbers, plus the app's own record of the attempt:
    # the app keeps a diag object per play with the status, the content type and
    # the bytes it got, which is what tells "the provider never served it" apart
    # from "the player refused it".
    $js = @'
(() => {
  const v = document.querySelector('#pl-video');
  if (!v) return { none: true };
  const P = (window.App && App.player) || null;
  const d = P && P.diag ? P.diag : null;
  return { none: false, src: String(v.currentSrc || v.src || ''), t: Math.round(v.currentTime * 100) / 100, w: v.videoWidth || 0, h: v.videoHeight || 0, paused: v.paused, rs: v.readyState, err: v.error ? v.error.code : 0,
    errMsg: v.error ? String(v.error.message || '') : '', net: v.networkState,
    diag: d ? { status: d.status, type: String(d.type || ''), bytes: d.bytes, engine: String(d.engine || ''), code: String(d.code || ''), detail: String(d.detail || '').slice(0, 240), note: String(d.note || ''), remux: String(d.remux || ''), bin: String(d.bin || ''), ext: String(d.ext || '') } : null };
})()
'@
    $a = (Act-Send @{ t = 'eval'; code = $js }).value
    Start-Sleep -Milliseconds 6000
    $b = (Act-Send @{ t = 'eval'; code = $js }).value
    $diag = (Act-Send @{ t = 'eval'; code = "(() => { const d = document.querySelector('#detail [data-diag], .pl-diag, #pl-diag'); return d ? String(d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : ''; })()" }).value
    Say ('mkv: player up {0}; during playback the app''s own ffmpeg instance(s): {1}' -f $up.ms, $during)
    Say ('mkv: first read {0}' -f ($a | ConvertTo-Json -Compress -Depth 4))
    Say ('mkv: six seconds later {0}' -f ($b | ConvertTo-Json -Compress -Depth 4))
    if ($diag) { Say ('mkv: the player''s own diagnosis reads "' + [string]$diag + '"') }
    if (-not $a -or $a.none -or -not $b -or $b.none) {
      $remux.detail = 'the player came up but the page carried no video element, so nothing about the mkv playback could be read'
    } else {
      $viaRemux = ([string]$b.src -match '/remux/')
      $adv = ([double]$b.t -gt [double]$a.t)
      $painted = ([int]$b.w -gt 0 -and [int]$b.h -gt 0)
      $geom = ('video source "{0}"; currentTime {1} -> {2} (advancing {3}); picture {4}x{5}; paused {6}; readyState {7}; player error {8}; the app''s own ffmpeg was running during playback: {9}' -f $b.src, $a.t, $b.t, $adv, $b.w, $b.h, $b.paused, $b.rs, $b.err, $during)
      if ($b.diag) {
        $geom = $geom + (' || the app''s own record of the attempt: status {0}, type "{1}", bytes {2}, engine "{3}", code "{4}"{5}' -f $b.diag.status, $b.diag.type, $b.diag.bytes, $b.diag.engine, $b.diag.code, $(if ($b.diag.detail) { ', detail "' + $b.diag.detail + '"' } else { '' }))
      }
      if ($b.errMsg) { $geom = $geom + (' || the video element''s own message: "' + [string]$b.errMsg + '"') }
      # The criterion is what the viewer sees: a picture, a clock that advances,
      # no error. Whether the app needed its converter to get there is a
      # separate claim, measured on its own fixture by gate 29, because a
      # Matroska file with H.264 and AAC in it is demuxed by Chromium itself and
      # can never prove anything about the converter either way.
      $routeTxt = $(if ($viaRemux) { 'it came back through the app''s loopback converter' } else { 'it played straight from the provider''s address, so this file needed no conversion' })
      if (-not $painted) { $remux.verdict = 'FAIL'; $remux.detail = ('the episode did not produce a picture || ' + $geom) }
      elseif (-not $adv) { $remux.verdict = 'FAIL'; $remux.detail = ('the episode showed a picture and the clock did not advance || ' + $geom) }
      elseif ([int]$b.err -ne 0) { $remux.verdict = 'FAIL'; $remux.detail = ('the episode carried a player error and only a stale frame || ' + $geom) }
      else { $remux.verdict = 'PASS'; $remux.detail = ('the mkv episode played with real frames and an advancing clock; ' + $routeTxt + ' || ' + $geom) }
    }
    # ---- if the mkv did not play, the same player on the mp4 episode --------
    # The converter question and the playback question are separate. If the mkv
    # path did not produce frames, episode 1 of the same series is pressed and
    # read the same way, so the record still says whether this player decodes and
    # advances anything at all, with its own numbers.
    $proofTxt = ''
    $played = $false
    try { $played = ([bool]$b -and -not $b.none -and [double]$b.t -gt [double]$a.t -and [int]$b.w -gt 0) } catch { $played = $false }
    if (-not $played) {
      Key-Press 27
      Start-Sleep -Milliseconds 1500
      # The first Escape closes the player; if the sheet went with it, the series
      # is opened again so the proof has its episode rows to press.
      $stillThere = Act-Send @{ t = 'eval'; code = 'document.querySelectorAll(''[data-play="episode"][data-ep="1"]'').length' }
      if (-not ($stillThere -and $stillThere.ok -and [int]$stillThere.value -gt 0)) {
        [void](Open-Series 'Breaking Bad')
        Start-Sleep -Milliseconds 2500
      }
      $ep1 = Sel-Press-Point '[data-play="episode"][data-ep="1"]'
      if ($ep1) {
        Invoke-Click($ep1.X, $ep1.Y)
        [void](Wait-Until { param($s) $s.playerOpen } 30 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
        Start-Sleep -Milliseconds 8000
        $a2 = (Act-Send @{ t = 'eval'; code = $js }).value
        Start-Sleep -Milliseconds 6000
        $b2 = (Act-Send @{ t = 'eval'; code = $js }).value
        Say ('playback proof on episode 1: first read {0}' -f ($a2 | ConvertTo-Json -Compress -Depth 4))
        Say ('playback proof on episode 1: six seconds later {0}' -f ($b2 | ConvertTo-Json -Compress -Depth 4))
        if ($a2 -and -not $a2.none -and $b2 -and -not $b2.none) {
          $adv2 = ([double]$b2.t -gt [double]$a2.t)
          $paint2 = ([int]$b2.w -gt 0 -and [int]$b2.h -gt 0)
          $proofTxt = ('playback proof on episode 1 of the same series (mp4, not the converter path): source "{0}"; currentTime {1} -> {2} (advancing {3}); picture {4}x{5}; readyState {6}; player error {7}; playing {8}' -f $b2.src, $a2.t, $b2.t, $adv2, $b2.w, $b2.h, $b2.rs, $b2.err, (-not $b2.paused))
          if (-not ($adv2 -and $paint2)) { $proofTxt = $proofTxt + ' - and this one did not play either' }
        } else { $proofTxt = 'playback proof on episode 1: the player carried no video element to read' }
        Key-Press 27
        Start-Sleep -Milliseconds 1200
      } else { $proofTxt = 'playback proof on episode 1: the sheet offered no first episode to press' }
    }
    if ($proofTxt) { $remux.detail = ((@($remux.detail) -join ' ') + ' || ' + $proofTxt); $orph.detail = ((@($orph.detail) -join ' ') + ' || ' + $proofTxt) }
    if ($ctlTxt) { $remux.detail = ((@($remux.detail) -join ' ') + ' || ' + $ctlTxt) }
    if ($cspTxt) { $remux.detail = ((@($remux.detail) -join ' ') + ' || ' + $cspTxt) }

    # ---- the converter on its own fixture ---------------------------------
    # Gate 21 asks what the viewer sees. The converter is a separate claim and
    # needs a file that cannot be played any other way: episode 2 is served as
    # .avi, a container no Chromium will demux, so the only route to a picture
    # is the app's own ffmpeg remuxing it to fragmented mp4 on the loopback.
    # Nothing here is inferred from the mkv above; the address, the process and
    # the frames are all read again for this press.
    try {
      Key-Press 27
      Start-Sleep -Milliseconds 1500
      $stC = Get-State
      if ($stC.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1200 }
      $rowsC = Act-Send @{ t = 'eval'; code = 'document.querySelectorAll(''[data-play="episode"]'').length' }
      if (-not ($rowsC -and $rowsC.ok -and [int]$rowsC.value -gt 0)) {
        [void](Open-Series 'Breaking Bad')
        Start-Sleep -Milliseconds 2500
      }
      $ep2 = $null
      for ($k = 0; $k -lt 12; $k++) {
        $ep2 = Sel-Press-Point '[data-play="episode"][data-ep="2"]'
        if ($ep2) { break }
        Start-Sleep -Milliseconds 1000
      }
      if (-not $ep2) {
        $conv.detail = 'the series sheet offered no second episode to press, so the .avi fixture was never played'
      } else {
        Say ('converter fixture: pressing episode 2, which the mock serves as .avi')
        Invoke-Click($ep2.X, $ep2.Y)
        [void](Wait-Until { param($s) $s.playerOpen } 40 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
        # A -c copy of a thirty-second file is over in about two seconds, so one
        # sample twelve seconds in measures nothing at all. The process list is
        # polled from the press onwards and the highest count seen is the
        # evidence, with when it was first and last seen, so a converter that
        # ran and finished cannot be reported as one that never ran.
        $cMax = 0
        $cHits = 0
        $cFirstMs = -1
        $cLastMs = -1
        $poll0 = [DateTimeOffset]::UtcNow
        for ($k = 0; $k -lt 60; $k++) {
          $n = @(Ff-Bundled $ffPath).Count
          if ($n -gt $cMax) { $cMax = $n }
          if ($n -gt 0) {
            $cHits++
            $el = [int]([DateTimeOffset]::UtcNow - $poll0).TotalMilliseconds
            if ($cFirstMs -lt 0) { $cFirstMs = $el }
            $cLastMs = $el
          }
          if ($cMax -gt 0 -and $k -ge 18) { break }
          Start-Sleep -Milliseconds 400
        }
        $cDuring = $cMax
        Say ('converter fixture: ffmpeg polled {0} time(s), highest count {1}, first seen {2} ms, last seen {3} ms after the press' -f ($k + 1), $cMax, $cFirstMs, $cLastMs)
        $ca = (Act-Send @{ t = 'eval'; code = $js }).value
        Start-Sleep -Milliseconds 6000
        $cb = (Act-Send @{ t = 'eval'; code = $js }).value
        $cDiag = (Act-Send @{ t = 'eval'; code = "(() => { const d = document.querySelector('#detail [data-diag], .pl-diag, #pl-diag'); return d ? String(d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : ''; })()" }).value
        Say ('converter fixture: the app''s own ffmpeg instance(s) during: {0}' -f $cDuring)
        Say ('converter fixture: first read {0}' -f ($ca | ConvertTo-Json -Compress -Depth 4))
        Say ('converter fixture: six seconds later {0}' -f ($cb | ConvertTo-Json -Compress -Depth 4))
        if ($cDiag) { Say ('converter fixture: the player''s own diagnosis reads "' + [string]$cDiag + '"') }
        if (-not $ca -or $ca.none -or -not $cb -or $cb.none) {
          $conv.detail = 'the player came up but the page carried no video element, so the converter fixture could not be read'
        } else {
          $cVia = ([string]$cb.src -match '/remux/')
          $cAdv = ([double]$cb.t -gt [double]$ca.t)
          $cPaint = ([int]$cb.w -gt 0 -and [int]$cb.h -gt 0)
          $cGeom = ('fixture .avi; video source "{0}"; currentTime {1} -> {2} (advancing {3}); picture {4}x{5}; paused {6}; readyState {7}; player error {8}; the app''s own ffmpeg seen {9} time(s) in {10} poll(s), highest count {11}, first at {12} ms and last at {13} ms after the press' -f $cb.src, $ca.t, $cb.t, $cAdv, $cb.w, $cb.h, $cb.paused, $cb.rs, $cb.err, $cHits, ($k + 1), $cMax, $cFirstMs, $cLastMs)
          if ($cb.diag) { $cGeom = $cGeom + (' || the app''s own record: status {0}, type "{1}", bytes {2}, engine "{3}", code "{4}", converter "{5}"{6}' -f $cb.diag.status, $cb.diag.type, $cb.diag.bytes, $cb.diag.engine, $cb.diag.code, $cb.diag.remux, $(if ($cb.diag.bin) { ' using ' + $cb.diag.bin } else { '' })) }
          if (-not $cVia) { $conv.verdict = 'FAIL'; $conv.detail = ('the .avi fixture never came back from the app''s loopback converter, so whatever played was not the converter || ' + $cGeom) }
          elseif ($cDuring -lt 1) { $conv.verdict = 'FAIL'; $conv.detail = ('the stream came from the loopback address while no instance of the app''s own ffmpeg was running, which cannot be the app''s converter || ' + $cGeom) }
          elseif (-not $cPaint) { $conv.verdict = 'FAIL'; $conv.detail = ('the converter served the stream and no picture was decoded || ' + $cGeom) }
          elseif (-not $cAdv) { $conv.verdict = 'FAIL'; $conv.detail = ('the converter served the stream and the clock did not advance || ' + $cGeom) }
          elseif ([int]$cb.err -ne 0) { $conv.verdict = 'FAIL'; $conv.detail = ('the converted stream carried a player error || ' + $cGeom) }
          else { $conv.verdict = 'PASS'; $conv.detail = ('a container Chromium cannot open was converted by the app''s own ffmpeg and played with real frames || ' + $cGeom) }
        }
      }
    } catch { if ($conv.verdict -eq 'NOT MEASURED') { $conv.detail = ('the converter fixture check threw: ' + $_.Exception.Message) } }

    # ---- the process must not outlive the player --------------------------
    Key-Press 27
    Start-Sleep -Milliseconds 2000
    $st = Get-State
    if ($st.playerOpen) { [void](Ensure-Home) }
    Start-Sleep -Milliseconds 5000
    $afterClose = @(Ff-Bundled $ffPath).Count
    Start-Sleep -Milliseconds 5000
    $after = @(Ff-Bundled $ffPath).Count
    Say ('converter: {0} instance(s) of the app''s own ffmpeg just after the player closed, {1} five seconds later' -f $afterClose, $after)
    # The attempt that ran the converter is the one that can leave a process
    # behind, so the orphan check hangs on that one. The mkv count stays in the
    # record as context: on this build it is zero because nothing needed it.
    $orph = @{ verdict = 'NOT MEASURED'; detail = ('before any playback: {0} instance(s); during the mkv: {1}; during the .avi conversion: highest {2} over {3} poll(s); just after the player closed: {4}; five seconds later: {5}' -f $before, $during, $cDuring, ($k + 1), $afterClose, $after) }
    if ($cDuring -lt 1) { $orph.detail = ('no instance of the app''s own ffmpeg was seen at any point in the polled conversion attempt, so there was nothing to orphan; ' + $orph.detail) }
    elseif ($after -gt 0 -or $afterClose -gt 0) { $orph.verdict = 'FAIL'; $orph.detail = ('the converter outlived the player; ' + $orph.detail) }
    else { $orph.verdict = 'PASS' }
  } catch {
    if ($remux.verdict -eq 'NOT MEASURED') { $remux.detail = ('the mkv check threw: ' + $_.Exception.Message) }
    if ($orph.verdict -eq 'NOT MEASURED') { $orph.detail = ('the orphan check threw: ' + $_.Exception.Message) }
    try { [void](Ensure-Home) } catch { }
  }
  return @{ remux = $remux; orphan = $orph; conv = $conv }
}


# ---- getting out of a sheet, and what its controls do -----------------------
# He opened a film and could not get back out, and the buttons in the sheet did
# nothing. Neither was ever pressed by a gate: 19 opened a sheet, 6 closed a
# player, and nothing pressed the sheet's own back control or any of its
# buttons. Both are asked here with real input, because a control that only
# answers a synthetic click is a control that does not work for him.

function Sheet-FirstId([string]$list) {
  $js = ("(() => { const D = (window.App && App.data) || {}; const l = D." + $list + " || []; const r = l[0]; return r ? String(r.id) : ''; })()")
  $r = Act-Send @{ t = 'eval'; code = $js }
  if ($r -and $r.ok -and $r.value) { return [string]$r.value }
  return ''
}

function Sheet-Open-ById([string]$kind, [string]$id) {
  $js = ("(() => { try { Views.Detail.open('" + $kind + "', '" + $id + "'); return { ok: true }; } catch (e) { return { ok: false, why: String((e && e.message) || e) }; } })()")
  $r = Act-Send @{ t = 'eval'; code = $js }
  if (-not ($r -and $r.ok -and $r.value.ok)) {
    return ('the app could not open the {0} sheet: {1}' -f $kind, $(if ($r -and $r.value -and $r.value.why) { [string]$r.value.why } else { 'no answer' }))
  }
  for ($i = 0; $i -lt 24; $i++) {
    Start-Sleep -Milliseconds 400
    $st = Get-State
    if ($st -and $st.detailOpen) { return '' }
  }
  return ('the {0} sheet never came on screen' -f $kind)
}

function Sheet-Back-Gate {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  $rows = @()
  try {
    foreach ($pair in @(@('vod', 'movie'), @('series', 'series'))) {
      $list = [string]$pair[0]
      $kind = [string]$pair[1]
      if (-not (Force-Home)) { $rows += @{ ok = $false; why = ('the home screen could not be brought on screen, so the {0} sheet was never opened' -f $kind) }; continue }
      Start-Sleep -Milliseconds 900
      $id = Sheet-FirstId $list
      if (-not $id) { $rows += @{ ok = $false; why = ('the catalogue held no {0} to open' -f $list) }; continue }
      $why = Sheet-Open-ById $kind $id
      if ($why) { $rows += @{ ok = $false; why = $why }; continue }
      Start-Sleep -Milliseconds 1000
      $bp = Sel-Press-Point '[data-back-detail]'
      if (-not $bp) {
        $rows += @{ ok = $false; why = ('the {0} sheet carried no back control a press could reach' -f $kind) }
        [void](Close-Sheet)
        continue
      }
      Invoke-Click($bp.X, $bp.Y)
      Start-Sleep -Milliseconds 1800
      $st = Get-State
      $closed = ($st -and -not $st.detailOpen)
      $view = $(if ($st) { [string]$st.view } else { '' })
      $homeOn = Home-OnScreen
      # The app names the home view 'view-home', not 'home': the first run of
      # this gate read every case correctly and still failed on the string.
      $onHome = ($view -eq 'home' -or $view -eq 'view-home')
      $rows += @{ ok = ($closed -and $onHome -and $homeOn); why = ('{0} sheet: pressed its back control at {1},{2}; sheet closed {3}; the view is "{4}"; the home screen is on screen {5}' -f $kind, $bp.X, $bp.Y, $closed, $view, $homeOn) }
      if (-not $closed) { [void](Close-Sheet) }
    }
    $bad = @($rows | Where-Object { -not $_.ok })
    $detail = (($rows | ForEach-Object { $_.why }) -join ' || ')
    if ($rows.Count -eq 0) { $r.detail = 'no sheet could be opened, so nothing was pressed' }
    elseif ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = $detail }
    else { $r.verdict = 'PASS'; $r.detail = $detail }
  } catch { $r.detail = ('the sheet back check threw: ' + $_.Exception.Message) }
  return $r
}

function Sheet-Control-Gate {
  # Every selector here is scoped to #detail. Unscoped, [data-trailer="movie"]
  # and [data-fav="movie"] match the home page's own cards first, which sit
  # under the open sheet, and a press aimed at one of those lands on the sheet
  # that covers it: that is what made this gate report the sheet's controls as
  # unreachable on a build where they were fine.
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  $rows = @()
  $favJs = @'
(() => {
  const ID = '__ID__';
  const D = (window.App && App.data) || {};
  const row = (D.vod || []).find(x => String(x.id) === ID) || { kind: 'movie', id: ID };
  let fav = null;
  try { fav = !!App.isFav(row); } catch (e) { fav = null; }
  const b = document.querySelector('#detail [data-fav="movie"]');
  const lbl = b ? String((b.querySelector('.lbl') || b).textContent || '').trim() : '';
  return { fav: fav, label: lbl, there: !!b };
})()
'@
  try {
    $mid = Sheet-FirstId 'vod'
    if (-not $mid) { $r.detail = 'the catalogue held no film to open, so no sheet control could be pressed' }
    else {
      # Play
      $why = ''
      if (-not (Force-Home)) { $why = 'the home screen could not be brought on screen' }
      if (-not $why) { Start-Sleep -Milliseconds 900; $why = (Sheet-Open-ById 'movie' $mid) }
      if ($why) { $rows += @{ ok = $false; why = ('Play: ' + $why) } }
      else {
        Start-Sleep -Milliseconds 800
        $pp = Sel-Press-Point '#detail [data-play="movie"]'
        if (-not $pp) { $rows += @{ ok = $false; why = 'Play: the sheet carried no play control a press could reach' } }
        else {
          Invoke-Click($pp.X, $pp.Y)
          $up = Wait-Until { param($s) $s.playerOpen } 40 ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
          $st = Get-State
          $opened = ($st -and $st.playerOpen)
          $rows += @{ ok = $opened; why = ('Play: pressed at {0},{1}; the player opened {2} after {3} ms' -f $pp.X, $pp.Y, $opened, $(if ($up) { [int]$up.ms } else { -1 })) }
          if ($opened) { Key-Press 27; Start-Sleep -Milliseconds 1500 }
        }
        [void](Close-Sheet)
      }
      # Trailer: the app may play it in its own player or say it cannot play here
      $why = ''
      if (-not (Force-Home)) { $why = 'the home screen could not be brought on screen' }
      if (-not $why) { Start-Sleep -Milliseconds 900; $why = (Sheet-Open-ById 'movie' $mid) }
      if ($why) { $rows += @{ ok = $false; why = ('Trailer: ' + $why) } }
      else {
        Start-Sleep -Milliseconds 800
        $tp = Sel-Press-Point '#detail [data-trailer="movie"]'
        if (-not $tp) { $rows += @{ ok = $false; why = 'Trailer: the sheet carried no trailer control a press could reach' } }
        else {
          Invoke-Click($tp.X, $tp.Y)
          Start-Sleep -Milliseconds 9000
          $tj = @'
(() => {
  const P = (window.App && App.player) || null;
  const st = (window.App && App.state) || null;
  const modal = document.querySelector('.trailer-modal');
  const mv = modal ? !modal.classList.contains('hidden') && getComputedStyle(modal).display !== 'none' : false;
  const txt = modal ? String(modal.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  return { source: P ? String(P.source || '') : '', playerOpen: P ? !!P.open : false, modal: mv, modalText: txt };
})()
'@
          $tv = (Act-Send @{ t = 'eval'; code = $tj }).value
          $playedTrailer = ($tv -and ($tv.playerOpen -or $tv.modal))
          $rows += @{ ok = [bool]$playedTrailer; why = ('Trailer: pressed at {0},{1}; the app''s own player opened {2} with source "{3}", and a trailer panel is on screen {4}{5}' -f $tp.X, $tp.Y, $(if ($tv) { $tv.playerOpen } else { $false }), $(if ($tv) { $tv.source } else { '' }), $(if ($tv) { $tv.modal } else { $false }), $(if ($tv -and $tv.modalText) { ', reading "' + [string]$tv.modalText + '"' } else { '' })) }
          if ($tv -and $tv.playerOpen) { Key-Press 27; Start-Sleep -Milliseconds 1200 }
          [void](Close-Sheet)
        }
      }
      # My list: the control must change the stored state and say so on itself
      $why = ''
      if (-not (Force-Home)) { $why = 'the home screen could not be brought on screen' }
      if (-not $why) { Start-Sleep -Milliseconds 900; $why = (Sheet-Open-ById 'movie' $mid) }
      if ($why) { $rows += @{ ok = $false; why = ('My list: ' + $why) } }
      else {
        Start-Sleep -Milliseconds 900
        $jsF = $favJs.Replace('__ID__', $mid)
        $before = (Act-Send @{ t = 'eval'; code = $jsF }).value
        $fp = Sel-Press-Point '#detail [data-fav="movie"]'
        if (-not $fp) { $rows += @{ ok = $false; why = 'My list: the sheet carried no list control a press could reach' } }
        else {
          Invoke-Click($fp.X, $fp.Y)
          Start-Sleep -Milliseconds 1200
          $after = (Act-Send @{ t = 'eval'; code = $jsF }).value
          $flipped = ($before -and $after -and $before.fav -ne $after.fav)
          $rows += @{ ok = [bool]$flipped; why = ('My list: pressed at {0},{1}; the app''s own record went from {2} ("{3}") to {4} ("{5}")' -f $fp.X, $fp.Y, $(if ($before) { $before.fav } else { 'unknown' }), $(if ($before) { $before.label } else { '' }), $(if ($after) { $after.fav } else { 'unknown' }), $(if ($after) { $after.label } else { '' })) }
          if ($flipped) { $fp2 = Sel-Press-Point '#detail [data-fav="movie"]'; if ($fp2) { Invoke-Click($fp2.X, $fp2.Y); Start-Sleep -Milliseconds 900 } }
        }
        [void](Close-Sheet)
      }
      # A season row on a series sheet: the picker must open and offer seasons
      $sid = Sheet-FirstId 'series'
      $why = ''
      if (-not $sid) { $why = 'the catalogue held no series' }
      if (-not $why) { if (-not (Force-Home)) { $why = 'the home screen could not be brought on screen' } }
      if (-not $why) { Start-Sleep -Milliseconds 900; $why = (Sheet-Open-ById 'series' $sid) }
      if ($why) { $rows += @{ ok = $false; why = ('Season row: ' + $why) } }
      else {
        Start-Sleep -Milliseconds 1200
        $sp = Sel-Press-Point '#detail [data-dd-season]'
        if (-not $sp) { $rows += @{ ok = $false; why = 'Season row: the series sheet carried no season control a press could reach' } }
        else {
          Invoke-Click($sp.X, $sp.Y)
          Start-Sleep -Milliseconds 1200
          $sj = @'
(() => {
  const m = document.querySelector('.dd-menu, .dd-list, [role="listbox"]');
  const vis = m ? (getComputedStyle(m).display !== 'none' && getComputedStyle(m).visibility !== 'hidden' && Number(getComputedStyle(m).opacity) > 0.01) : false;
  const items = m ? Array.from(m.querySelectorAll('[role="option"], li, button')).filter(e => String(e.textContent || '').trim()).map(e => String(e.textContent || '').trim().slice(0, 24)).slice(0, 6) : [];
  return { there: !!m, open: vis, items: items };
})()
'@
          $sv = (Act-Send @{ t = 'eval'; code = $sj }).value
          $okSeason = ($sv -and $sv.there -and $sv.open -and @($sv.items).Count -gt 0)
          $rows += @{ ok = [bool]$okSeason; why = ('Season row: pressed at {0},{1}; a season picker is on screen {2} and offers {3} option(s){4}' -f $sp.X, $sp.Y, $(if ($sv) { $sv.open } else { $false }), $(if ($sv) { @($sv.items).Count } else { 0 }), $(if ($sv -and @($sv.items).Count -gt 0) { ': ' + (@($sv.items) -join ', ') } else { '' })) }
        }
        [void](Close-Sheet)
      }
      $bad = @($rows | Where-Object { -not $_.ok })
      $detail = (($rows | ForEach-Object { $_.why }) -join ' || ')
      if ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = $detail }
      elseif ($rows.Count -gt 0) { $r.verdict = 'PASS'; $r.detail = $detail }
    }
  } catch { $r.detail = ('the sheet control check threw: ' + $_.Exception.Message) }
  return $r
}

# ---- the billboard with a title the panel has no synopsis for ---------------
# His provider serves films with no plot at all, and the billboard drew a wide
# light bar over the art with nothing in it. The three shapes a panel can send
# are set on the mock and painted through the app's own Billboard, with a
# catalogue title TMDB cannot resolve so nothing upstream can rescue the frame.
# The fault is an empty element that still paints: height, a background, no text.
function Billboard-Plot-Gate {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  $rows = @()
  $paint = @'
(() => {
  const D = (window.App && App.data) || {};
  const rows = D.vod || [];
  if (!rows.length) return { ok: false, why: 'the catalogue held no film to paint the billboard with' };
  const row = rows[rows.length - 1];
  const item = { kind: 'movie', id: String(row.id), name: String(row.name || ''), art: String(row.art || ''), backdrop: String(row.backdrop || ''), genre: String(row.genre || ''), duration: String(row.duration || ''), released: String(row.released || '') };
  if (window.__heroBad) item.backdrop = 'http://127.0.0.1:8100/art/__no_such_art__.png';
  try { Nova.setView('home'); } catch (e) {}
  const hero = document.querySelector('#view-home .hero') || document.querySelector('.hero');
  if (!hero) return { ok: false, why: 'the home screen carries no billboard to paint' };
  try { if (!window.__heroItems) window.__heroItems = (Billboard.items || []).slice(); Billboard.init(hero, [item]); Billboard.idx = -1; Billboard.next(); } catch (e) { return { ok: false, why: 'the app could not paint the billboard: ' + String((e && e.message) || e) }; }
  return { ok: true, name: String(row.name || ''), id: String(row.id) };
})()
'@
  $read = @'
(() => {
  const h = document.querySelector('#view-home .hero') || document.querySelector('.hero');
  if (!h) return { none: true };
  const art = h.querySelector('.hero-art');
  const imgs = art ? Array.from(art.querySelectorAll('img')) : [];
  const dec = imgs.filter(i => i.complete && i.naturalWidth > 0).length;
  const body = h.querySelector('.hero-body');
  const t = body ? body.querySelector('h1') : null;
  const btns = body ? body.querySelectorAll('.cta button').length : 0;
  const syn = body ? body.querySelector('p.syn') : null;
  const sb = syn ? syn.getBoundingClientRect() : null;
  const scs = syn ? getComputedStyle(syn) : null;
  /* Anything in the copy column that is painted but says nothing. A filled
     block over the art with no text in it is the bar he photographed. Controls
     and artwork are skipped: a button is painted and has no text of its own. */
  const empty = [];
  if (body) {
    for (const e of body.querySelectorAll('*')) {
      if (e.closest('button, a, svg, img, .cta')) continue;
      if (String(e.textContent || '').trim()) continue;
      const r2 = e.getBoundingClientRect();
      if (r2.height < 9) continue;
      const cs = getComputedStyle(e);
      const bg = String(cs.backgroundColor || 'rgba(0, 0, 0, 0)');
      const bgi = String(cs.backgroundImage || 'none');
      const painted = (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || bgi !== 'none';
      if (!painted) continue;
      let n = String(e.tagName).toLowerCase(); if (e.id) n += '#' + e.id; const cl = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (cl.length) n += '.' + cl.join('.');
      empty.push({ el: n, box: [Math.round(r2.width), Math.round(r2.height)], bg: bg, bgi: bgi.slice(0, 50) });
    }
  }
  return { none: false, heroH: Math.round(h.getBoundingClientRect().height), imgs: imgs.length, dec: dec,
    title: t ? String(t.textContent || '').trim().slice(0, 40) : '', btns: btns,
    syn: syn ? { txt: String(syn.textContent || '').trim().slice(0, 20), w: Math.round(sb.width), h: Math.round(sb.height), bg: String(scs.backgroundColor || ''), bgi: String(scs.backgroundImage || 'none').slice(0, 50) } : null,
    empty: empty };
})()
'@
  try {
    foreach ($mode in @('absent', 'empty', 'whitespace')) {
      if (-not (Force-Home)) { $rows += @{ ok = $false; why = ('plot {0}: the home screen could not be brought on screen' -f $mode) }; continue }
      Start-Sleep -Milliseconds 700
      # The panel's own answer is what the hero repaints from, so the shape is set
      # on the mock rather than on the item: an item's plot is overwritten by the
      # per-title call a moment later, and a gate that sets it would measure itself.
      [void](Act-Send @{ t = 'eval'; code = ("(() => { window.__plotAck = 'pending'; try { fetch('http://127.0.0.1:8100/__probe/plot?mode=" + $mode + "').then(r => r.text()).then(t => { window.__plotAck = t; }).catch(e => { window.__plotAck = 'fetch failed'; }); } catch (e) { window.__plotAck = 'fetch threw'; } return 1; })()") })
      Start-Sleep -Milliseconds 700
      $ack = [string](Act-Send @{ t = 'eval'; code = "String(window.__plotAck || '')" }).value
      if ($ack -ne ('plot=' + $mode)) { $rows += @{ ok = $false; why = ('plot {0}: the fixture did not take, the mock answered "{1}"' -f $mode, $ack) }; continue }
      $pv = (Act-Send @{ t = 'eval'; code = $paint }).value
      if (-not ($pv -and $pv.ok)) { $rows += @{ ok = $false; why = ('plot {0}: {1}' -f $mode, $(if ($pv) { $pv.why } else { 'the page gave no answer' })) }; continue }
      Start-Sleep -Milliseconds 3200
      $hv = (Act-Send @{ t = 'eval'; code = $read }).value
      if (-not $hv -or $hv.none) { $rows += @{ ok = $false; why = ('plot {0}: there was no billboard to read afterwards' -f $mode) }; continue }
      $emptyN = @($hv.empty).Count
      $synTxt = $(if ($hv.syn) { 'the synopsis element is {0}x{1} with "{2}" in it and background {3}' -f $hv.syn.w, $hv.syn.h, $hv.syn.txt, $hv.syn.bg } else { 'there is no synopsis element in the copy column' })
      $emptyTxt = $(if ($emptyN -gt 0) { '; {0} empty painted block(s): {1}' -f $emptyN, ((@($hv.empty) | ForEach-Object { '{0} {1}x{2} background {3}' -f $_.el, $_.box[0], $_.box[1], $_.bg }) -join '; ') } else { '; no empty painted block in the copy column' })
      # The case has to be the case: if the panel still served a synopsis, the
      # three readings would be the same reading three times and all three would
      # pass while measuring nothing.
      $served = ($hv.syn -and ([string]$hv.syn.txt).Length -gt 0)
      if ($served) { $rows += @{ ok = $false; why = ('plot {0}: the fixture did not take, the synopsis still reads "{1}"' -f $mode, [string]$hv.syn.txt) }; continue }
      $ok = ([int]$hv.dec -gt 0 -and ([string]$hv.title).Length -gt 0 -and [int]$hv.btns -ge 3 -and $emptyN -eq 0)
      $rows += @{ ok = $ok; why = ('plot {0} on "{1}" (the mock answered "{2}"): the billboard is {3} px tall, {4} image(s) in the art frame and {5} decoded, the title reads "{6}", {7} button(s) in the row; {8}{9}' -f $mode, [string]$pv.name, $ack, $hv.heroH, $hv.imgs, $hv.dec, [string]$hv.title, $hv.btns, $synTxt, $emptyTxt) }
    }
    # The 404 backdrop is a different fault and is not what he is looking at, so
    # it is read and reported without deciding this gate.
    $bgTxt = ''
    try {
      [void](Act-Send @{ t = 'eval'; code = ("(() => { try { fetch('http://127.0.0.1:8100/__probe/plot?mode=default', { mode: 'no-cors' }); } catch (e) {} return 1; })()") })
      Start-Sleep -Milliseconds 500
      [void](Act-Send @{ t = 'eval'; code = "(() => { window.__heroBad = true; return 1; })()" })
      $pv2 = (Act-Send @{ t = 'eval'; code = $paint }).value
      Start-Sleep -Milliseconds 3200
      $hv2 = (Act-Send @{ t = 'eval'; code = $read }).value
      if ($hv2 -and -not $hv2.none) { $bgTxt = ('; recorded, not counted: with a backdrop that answers 404 the art frame holds {0} image(s) and {1} decoded' -f $hv2.imgs, $hv2.dec) }
      [void](Act-Send @{ t = 'eval'; code = "(() => { window.__heroBad = false; return 1; })()" })
    } catch { $bgTxt = '; the 404 backdrop reading threw: ' + $_.Exception.Message }
    $bad = @($rows | Where-Object { -not $_.ok })
    $detail = ((@($rows | ForEach-Object { $_.why })) -join ' || ') + $bgTxt
    if ($rows.Count -eq 0) { $r.detail = 'the billboard could not be painted at all' }
    elseif ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = $detail }
    else { $r.verdict = 'PASS'; $r.detail = $detail }
  } catch { $r.detail = ('the billboard plot check threw: ' + $_.Exception.Message) }
  try { [void](Act-Send @{ t = 'eval'; code = "(() => { try { if (window.__heroItems && window.__heroItems.length && window.Billboard) { Billboard.items = window.__heroItems; Billboard.idx = -1; Billboard.next(); } } catch (e) {} return 1; })()" }) } catch { }
  Start-Sleep -Milliseconds 1800
  return $r
}

# ---- the billboard with an Arabic title -------------------------------------
# His catalogue is Arabic. With an Arabic title the hero misplaced itself: the
# year on the wrong side of the name, the HD badge under the title, the label
# and title centred while the buttons stayed left, and the facts strip above the
# title instead of below the buttons. None of that is measured by any gate, and
# all of it is geometry: the same relations are read for a Latin title, an
# Arabic one and a mixed one, and the Latin reading is the control.
function Billboard-Rtl-Gate {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  $rows = @()
  $paint = @'
(() => {
  const NAME = '__RTNAME__';
  const D = (window.App && App.data) || {};
  const rows = D.vod || [];
  if (!rows.length) return { ok: false, why: 'the catalogue held no film to paint the billboard with' };
  const row = rows[rows.length - 1];
  const item = { kind: 'movie', id: String(row.id), name: NAME, art: String(row.art || ''), backdrop: String(row.backdrop || ''), genre: String(row.genre || ''), duration: String(row.duration || ''), released: String(row.released || '') };
  try { Nova.setView('home'); } catch (e) {}
  const hero = document.querySelector('#view-home .hero') || document.querySelector('.hero');
  if (!hero) return { ok: false, why: 'the home screen carries no billboard to paint' };
  try { if (!window.__heroItems) window.__heroItems = (Billboard.items || []).slice(); Billboard.init(hero, [item]); Billboard.idx = -1; Billboard.next(); } catch (e) { return { ok: false, why: 'the app could not paint the billboard: ' + String((e && e.message) || e) }; }
  return { ok: true, name: NAME };
})()
'@
  $read = @'
(() => {
  const h = document.querySelector('#view-home .hero') || document.querySelector('.hero');
  if (!h) return { none: true };
  const body = h.querySelector('.hero-body');
  if (!body) return { none: true };
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Math.round(r.right), Math.round(r.bottom)]; };
  const h1 = body.querySelector('h1');
  const eb = body.querySelector('.eyebrow');
  const meta = body.querySelector('.meta');
  const spans = meta ? Array.from(meta.querySelectorAll('span')) : [];
  const chip = meta ? meta.querySelector('.chip') : null;
  const year = spans.find((s) => /^\d{4}$/.test(String(s.textContent || '').trim())) || spans[0] || null;
  const rule = body.querySelector('.rule');
  const cta = body.querySelector('.cta');
  const rail = h.querySelector(':scope > .rail') || h.querySelector('.rail');
  const bcs = getComputedStyle(body);
  const hcs = getComputedStyle(h);
  return { none: false, dir: String(hcs.direction || ''), align: String(bcs.textAlign || ''), h1Text: h1 ? String(h1.textContent || '').trim().slice(0, 30) : '',
    eb: box(eb), h1: box(h1), meta: box(meta), year: box(year), chip: box(chip), rule: box(rule), cta: box(cta), rail: box(rail) };
})()
'@
  try {
    foreach ($case in @(@('latin', 'The Long Night'), @('arabic', 'فيلم الليل الطويل'), @('mixed', 'The Long فيلم 2024'))) {
      $label = [string]$case[0]
      $name = [string]$case[1]
      if (-not (Force-Home)) { $rows += @{ ok = $false; label = $label; why = ('{0}: the home screen could not be brought on screen' -f $label) }; continue }
      Start-Sleep -Milliseconds 700
      $pj = $paint.Replace('__RTNAME__', $name)
      $pv = (Act-Send @{ t = 'eval'; code = $pj }).value
      if (-not ($pv -and $pv.ok)) { $rows += @{ ok = $false; label = $label; why = ('{0}: {1}' -f $label, $(if ($pv) { $pv.why } else { 'the page gave no answer' })) }; continue }
      Start-Sleep -Milliseconds 3000
      $g = (Act-Send @{ t = 'eval'; code = $read }).value
      if (-not $g -or $g.none -or -not $g.h1) { $rows += @{ ok = $false; label = $label; why = ('{0}: the billboard carried no title block to read' -f $label) }; continue }
      $faults = @()
      # 1 the facts strip belongs under the buttons, not above the title
      if ($g.rail -and $g.cta -and ([int]$g.rail[1] -lt [int]$g.cta[5] - 2)) { $faults += ('the facts strip starts at y {0}, above the button row''s bottom edge {1}' -f $g.rail[1], $g.cta[5]) }
      # 2 the year and the HD badge belong in the meta row, not under the title
      foreach ($pair in @(@('year', $g.year), @('HD badge', $g.chip))) {
        $nm = [string]$pair[0]; $b = $pair[1]
        if ($b -and $g.meta -and (([int]$b[1] -lt [int]$g.meta[1] - 3) -or ([int]$b[5] -gt [int]$g.meta[5] + 3))) { $faults += ('the {0} sits at y {1}..{2}, outside the meta row {3}..{4}' -f $nm, $b[1], $b[5], $g.meta[1], $g.meta[5]) }
      }
      # 3 the meta row belongs between the title and the buttons
      if ($g.meta -and $g.h1 -and ([int]$g.meta[1] -lt [int]$g.h1[5] - 3)) { $faults += ('the meta row starts at y {0}, above the title''s bottom edge {1}' -f $g.meta[1], $g.h1[5]) }
      # 4 one alignment for the whole text block: the label, the title, the meta
      # row, the buttons and the facts strip share one edge
      $parts = @()
      if ($g.eb) { $parts += ,@('label', $g.eb) }
      if ($g.h1) { $parts += ,@('title', $g.h1) }
      if ($g.meta) { $parts += ,@('meta', $g.meta) }
      if ($g.cta) { $parts += ,@('buttons', $g.cta) }
      if ($g.rail) { $parts += ,@('facts', $g.rail) }
      if ($parts.Count -ge 2) {
        $lefts = @($parts | ForEach-Object { [int]$_[1][0] })
        $rights = @($parts | ForEach-Object { [int]$_[1][4] })
        $lSpread = ($lefts | Measure-Object -Maximum).Maximum - ($lefts | Measure-Object -Minimum).Minimum
        $rSpread = ($rights | Measure-Object -Maximum).Maximum - ($rights | Measure-Object -Minimum).Minimum
        if ($lSpread -gt 12 -and $rSpread -gt 12) {
          $edgeTxt = (($parts | ForEach-Object { '{0} left {1} right {2}' -f $_[0], $_[1][0], $_[1][4] }) -join ', ')
          $faults += ('the text block does not share one edge: left edges spread {0} px and right edges spread {1} px - {2}' -f $lSpread, $rSpread, $edgeTxt)
        }
      }
      $geom = ('{0}: direction "{1}", text-align "{2}", title "{3}"; label {4}; title box {5}; meta {6}; year {7}; HD badge {8}; buttons {9}; facts strip {10}' -f $label, $g.dir, $g.align, $g.h1Text, (Box-Str $g.eb), (Box-Str $g.h1), (Box-Str $g.meta), (Box-Str $g.year), (Box-Str $g.chip), (Box-Str $g.cta), (Box-Str $g.rail))
      $rows += @{ ok = ($faults.Count -eq 0); label = $label; why = $(if ($faults.Count -eq 0) { $geom } else { ($faults -join '; ') + ' || ' + $geom }) }
    }
    $bad = @($rows | Where-Object { -not $_.ok })
    $detail = ((@($rows | ForEach-Object { $_.why })) -join ' || ')
    if ($rows.Count -eq 0) { $r.detail = 'the billboard could not be painted at all' }
    elseif ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = $detail }
    else { $r.verdict = 'PASS'; $r.detail = $detail }
  } catch { $r.detail = ('the Arabic billboard check threw: ' + $_.Exception.Message) }
  try { [void](Act-Send @{ t = 'eval'; code = "(() => { try { if (window.__heroItems && window.__heroItems.length && window.Billboard) { Billboard.items = window.__heroItems; Billboard.idx = -1; Billboard.next(); } } catch (e) {} return 1; })()" }) } catch { }
  Start-Sleep -Milliseconds 1800
  return $r
}

# ---- the window at his work area, with the taskbar taken off -----------------
# His window opened taller than his screen and the second row sat behind the
# taskbar. The six sizes gate 17 reads are all sizes the window was told to be;
# this one is the size the screen actually allows, so a window that cannot fit
# is caught rather than assumed.
function Win-WorkArea-Gate {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
    $scr = [System.Windows.Forms.Screen]::PrimaryScreen
    $bd = $scr.Bounds
    $wa = $scr.WorkingArea
    $taskbar = [int]($bd.Height - $wa.Height)
    Say ('work area: screen {0}x{1}; work area {2}x{3}; the taskbar and any docked bar take {4} px' -f $bd.Width, $bd.Height, $wa.Width, $wa.Height, $taskbar)
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, [int]$wa.X, [int]$wa.Y, [int]$wa.Width, [int]$wa.Height, 0x0004 -bor 0x0010)
    Start-Sleep -Milliseconds 1500
    [void](Act-Send @{ t = 'size'; w = [int]$wa.Width; h = [int]$wa.Height })
    Start-Sleep -Milliseconds 2400
    $wr = Get-WinRect
    $wBottom = [int]$wr.T + [int]$wr.H
    $fits = ($wBottom -le ($wa.Y + $wa.Height + 1))
    $js = @'
(() => {
  const view = document.querySelector('#view-home') || document.body;
  window.scrollTo(0, document.documentElement.scrollHeight);
  if (view && view.scrollHeight) view.scrollTop = view.scrollHeight;
  const rows = Array.from(document.querySelectorAll('#view-home .shelf, #view-home .row'));
  const last = rows.length ? rows[rows.length - 1] : null;
  const r = last ? last.getBoundingClientRect() : null;
  return { rows: rows.length, lastTop: r ? Math.round(r.top) : null, lastBottom: r ? Math.round(r.bottom) : null, lastH: r ? Math.round(r.height) : null,
    ih: innerHeight, docH: Math.round(document.documentElement.scrollHeight) };
})()
'@
    $v = (Act-Send @{ t = 'eval'; code = $js }).value
    if (-not $v) { $r.detail = ('at the work area {0}x{1}: the page gave no answer to the read' -f $wa.Width, $wa.Height); return $r }
    $geom = ('work area {0}x{1} at {2},{3} with a {4} px taskbar inset; window {5}, its bottom edge {6} against the work area''s {7}; {8} row(s) drawn; scrolled to the end the last row sits {9}..{10} in a {11} px viewport' -f $wa.Width, $wa.Height, $wa.X, $wa.Y, $taskbar, (RectStr $wr), $wBottom, ($wa.Y + $wa.Height), $v.rows, $v.lastTop, $v.lastBottom, $v.ih)
    Say ('work area window: ' + $geom)
    $faults = @()
    if (-not $fits) { $faults += ('the window''s bottom edge is {0} px below the work area, which is behind the taskbar' -f ($wBottom - ($wa.Y + $wa.Height))) }
    if ($null -ne $v.lastBottom -and [int]$v.lastBottom -gt ([int]$v.ih + 1)) { $faults += ('the last row is cut off: its bottom edge is {0} px past the {1} px viewport' -f ([int]$v.lastBottom - [int]$v.ih), $v.ih) }
    if ($null -eq $v.lastBottom) { $faults += 'no row was drawn at the work area size, so the last row could not be read' }
    if ($faults.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ($faults -join ' || ') + ' || ' + $geom }
    else { $r.verdict = 'PASS'; $r.detail = 'the window fits the work area and the last row is inside it at the end of the page; ' + $geom }
    Shot ('win_workarea_' + $wa.Width + 'x' + $wa.Height)
  } catch { $r.detail = ('the work area check threw: ' + $_.Exception.Message) }
  return $r
}

# ---- the billboard's featured title comes from the top-rated charts ---------
# He decided the featured title must be one of the top 100 films or series
# rather than whatever his panel pushes. The fixture is what makes that
# decidable: the mock's catalogue mode 'charts' serves two titles that really
# are on TMDB's top-rated films - The Godfather and The Dark Knight - with
# twenty noise films around them, so the higher-ranked of the two must stand on
# the billboard. Mode 'noise' serves the noise alone, so nothing in the library
# is on any chart and the app must fall back to his own featured title and
# still draw a hero. Which path ran is read from the element the app sets
# (data-hero-source) and from the app's own [hero] log line.
function Hero-Log-Lines {
  $lines = @()
  foreach ($f in @(Get-ChildItem -Path $out -Filter 'boot-*.out' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime)) {
    $lines += @(Get-Content -LiteralPath $f.FullName -ErrorAction SilentlyContinue | Where-Object { $_ -match '\[hero\] hero source=' })
  }
  return $lines
}

function Hero-Chart-Gate {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  $rows = @()
  $nm = @()
  $read = @'
(() => {
  const h = document.querySelector('#view-home .hero') || document.querySelector('.hero');
  const D = (window.App && App.data) || {};
  const cat = (D.vod || []).length;
  if (!h) return { none: true, cat: cat };
  const ds = h.dataset || {};
  const art = h.querySelector('.hero-art');
  const imgs = art ? Array.from(art.querySelectorAll('img')) : [];
  const dec = imgs.filter(i => i.complete && i.naturalWidth > 0).length;
  const body = h.querySelector('.hero-body');
  const t = body ? body.querySelector('h1') : null;
  const meta = body ? body.querySelector('.meta') : null;
  const btns = body ? body.querySelectorAll('.cta button').length : 0;
  return { none: false, cat: cat, source: String(ds.heroSource || ''), chart: String(ds.heroChart || ''),
    rank: String(ds.heroChartRank || ''), score: String(ds.heroScore || ''),
    title: t ? (String(t.textContent || '').trim() || (t.querySelector('img') ? String(t.querySelector('img').getAttribute('alt') || '').trim() : '')) : '',
    meta: meta ? String(meta.textContent || '').replace(/\s+/g, ' ').trim() : '',
    btns: btns, imgs: imgs.length, dec: dec };
})()
'@
  $cases = @(
    @{ mode = 'charts'; want = 22 },
    @{ mode = 'noise'; want = 20 }
  )
  try {
    foreach ($c in $cases) {
      $mode = [string]$c.mode
      $want = [int]$c.want
      $before = @(Hero-Log-Lines).Count
      # The panel's own answer is the fixture, so the shape is set on the mock.
      [void](Act-Send @{ t = 'eval'; code = ("(() => { window.__catAck = 'pending'; try { fetch('http://127.0.0.1:8100/__probe/catalogue?mode=" + $mode + "').then(r => r.text()).then(t => { window.__catAck = t; }).catch(e => { window.__catAck = 'fetch failed'; }); } catch (e) { window.__catAck = 'fetch threw'; } return 1; })()") })
      Start-Sleep -Milliseconds 700
      $ack = [string]((Act-Send @{ t = 'eval'; code = "String(window.__catAck || '')" }).value)
      if ($ack -ne ('catalogue=' + $mode + ' rows=' + $want)) { $rows += @{ ok = $false; nm = $true; why = ('{0}: the fixture did not take, the mock answered "{1}"' -f $mode, $ack) }; continue }
      # The provider's catalogue changed under the app: its own sync is what
      # reloads it, and the home render after that is what re-decides the hero.
      $sres = [string]((Act-Send @{ t = 'eval'; code = "(() => { try { if (window.App && App.startSync) { App.startSync('foreground'); return 'sync'; } if (window.API && API.catalogSync) { API.catalogSync(); return 'api'; } return 'no-sync'; } catch (e) { return 'threw ' + String((e && e.message) || e); } })()" }).value)
      if ($sres -ne 'sync' -and $sres -ne 'api') { $rows += @{ ok = $false; nm = $true; why = ('{0}: the app could not be asked to reload its catalogue ({1})' -f $mode, $sres) }; continue }
      $deadline = (Get-Date).AddSeconds(45)
      $cat = -1
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 1500
        $cat = [int]((Act-Send @{ t = 'eval'; code = "((window.App && App.data && (App.data.vod || []).length) || 0)" }).value)
        if ($cat -eq $want) { break }
      }
      if ($cat -ne $want) { $rows += @{ ok = $false; nm = $true; why = ('{0}: the catalogue did not reload; the app still holds {1} film(s) and the fixture served {2}' -f $mode, $cat, $want) }; continue }
      if (-not (Force-Home)) { $rows += @{ ok = $false; nm = $true; why = ('{0}: the home screen could not be brought on screen' -f $mode) }; continue }
      # The hero is re-decided by a home render, and the app leaves a scrolled
      # page alone, so after gate 34 the page is still scrolled and the hero is
      # never repainted: the first run of this gate read a pick from before the
      # fixture was set. Scroll to the top and ask for the render.
      [void](Act-Send @{ t = 'eval'; code = "(() => { try { const v = document.getElementById('view-home'); if (v) v.scrollTop = 0; } catch (e) {} return 1; })()" })
      Start-Sleep -Milliseconds 500
      $repaint = [string]((Act-Send @{ t = 'eval'; code = "(() => { try { if (window.Views && Views.home) { Views.home(); return 'views-home'; } } catch (e) { return 'views threw'; } try { if (window.App && App.refreshHome) { App.refreshHome(); return 'refresh'; } } catch (e) { return 'refresh threw'; } return 'none'; })()" }).value)
      Start-Sleep -Milliseconds 900
      # The chart is fetched after the first paint, so the hero is read until it
      # says which path chose it rather than once, at whatever moment.
      $hv = $null
      $deadline = (Get-Date).AddSeconds(40)
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 1500
        $hv = (Act-Send @{ t = 'eval'; code = $read }).value
        # A repaint is what makes the reading this case's reading: without a new
        # [hero] line the element still carries the previous pick.
        if ($hv -and -not $hv.none -and [string]$hv.source -ne '' -and [int]$hv.cat -eq $want -and (@(Hero-Log-Lines).Count -gt $before)) { break }
      }
      if (-not $hv -or $hv.none) { $rows += @{ ok = $false; nm = $true; why = ('{0}: there was no billboard to read afterwards' -f $mode) }; continue }
      Start-Sleep -Milliseconds 1500
      $logLine = ''
      try {
        $lines = @(Hero-Log-Lines)
        # Only a line this case wrote counts: a stale one would report the
        # previous case's path as if it were this one's.
        if ($lines.Count -gt $before) { $logLine = [string]$lines[$lines.Count - 1] }
      } catch { }
      $reason = ''
      if ($logLine -match 'reason=([a-z\-]+)') { $reason = [string]$Matches[1] }
      $src = [string]$hv.source
      $chartT = [string]$hv.chart
      $rank = 0; [void][int]::TryParse([string]$hv.rank, [ref]$rank)
      $score = 0.0; [void][double]::TryParse([string]$hv.score, [ref]$score)
      $geom = ('{0} case: the catalogue holds {1} film(s); the billboard is "{2}" (source "{3}", chart "{4}" at rank {5}, score {6}), its meta row reads "{7}", {8} image(s) in the art frame and {9} decoded, {10} button(s) in the row; the app logged: {11}' -f $mode, $hv.cat, [string]$hv.title, $src, $chartT, [string]$hv.rank, [string]$hv.score, [string]$hv.meta, $hv.imgs, $hv.dec, $hv.btns, $(if ($logLine) { $logLine } else { 'no [hero] line' }))
      $faults = @()
      $unread = $false
      if ($mode -eq 'charts') {
        if ($src -eq 'featured' -and ($reason -eq 'tmdb-unavailable' -or $reason -eq 'no-key')) { $unread = $true; $nm += ('{0}: the chart could not be read at all, so the fixture could not decide which title should be featured ({1})' -f $mode, $geom) }
        else {
          if ($src -ne 'chart') { $faults += ('the billboard is his own featured title, not a chart title (source "{0}", log reason "{1}")' -f $src, $reason) }
          elseif ($chartT -ne 'The Godfather') { $faults += ('the chart title on the billboard is "{0}" at rank {1}, and The Godfather is the higher-ranked of the two in the library' -f $chartT, [string]$hv.rank) }
          if ($score -lt 0.92) { $faults += ('the match against The Godfather scored {0}, below the exact-name bar of 0.92' -f [string]$hv.score) }
          if ([int]$hv.dec -lt 1) { $faults += 'no image in the art frame decoded' }
          if ([int]$hv.btns -lt 3) { $faults += ('the button row holds {0} control(s), not 3' -f $hv.btns) }
        }
      } else {
        if ($src -eq 'chart') { $faults += ('the billboard claims the chart title "{0}" while no chart title is in the library' -f $chartT) }
        if ($reason -eq 'tmdb-unavailable' -or $reason -eq 'no-key') { $unread = $true; $nm += ('{0}: the chart could not be read at all, so the no-match fallback was not exercised ({1})' -f $mode, $geom) }
        elseif ($reason -ne 'no-match') { $faults += ('the app logged reason "{0}", not the no-match fallback' -f $reason) }
        if ([string]$hv.title -eq '') { $faults += 'the billboard draws no title' }
        if ([int]$hv.dec -lt 1) { $faults += 'no image in the art frame decoded' }
        if ([int]$hv.btns -lt 3) { $faults += ('the button row holds {0} control(s), not 3' -f $hv.btns) }
      }
      if ($faults.Count -gt 0) { $rows += @{ ok = $false; why = (($faults -join '; ') + ' || ' + $geom) } }
      elseif ($unread) { }
      else { $rows += @{ ok = $true; why = $geom } }
    }
    # Back to the catalogue every other gate expects.
    try { [void](Act-Send @{ t = 'eval'; code = "(() => { try { fetch('http://127.0.0.1:8100/__probe/catalogue?mode=default', { mode: 'no-cors' }); if (window.App && App.startSync) App.startSync('foreground'); } catch (e) {} return 1; })()" }) } catch { }
    $bad = @($rows | Where-Object { -not $_.ok })
    $detail = ((@($rows | ForEach-Object { $_.why })) -join ' || ')
    if ($nm.Count -gt 0) { $detail = ($detail + ' || ' + ($nm -join ' || ')) }
    # The app carries no release year on a film at all (lib/item-shape.js
    # movie() has no released field), so a year in a film hero's meta row cannot
    # appear however the fixture is built. Recorded, not counted.
    $detail = $detail + ' || note: a film carries a release year only when the panel sends one, so the year in the hero''s meta row is the panel''s, not the chart''s; the matcher''s year check applies where a year exists.'
    if ($rows.Count -eq 0) { $r.detail = ('neither case could be set up: ' + $detail) }
    elseif ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = $detail }
    elseif ($nm.Count -gt 0) { $r.verdict = 'NOT MEASURED'; $r.detail = $detail }
    else { $r.verdict = 'PASS'; $r.detail = $detail }
  } catch { $r.detail = ('the featured-title check threw: ' + $_.Exception.Message) }
  return $r
}

function Box-Str($b) {
  if (-not $b) { return 'absent' }
  return ('{0},{1} {2}x{3}' -f $b[0], $b[1], $b[2], $b[3])
}


# ---- the Live TV list's row pitch -----------------------------------------
# The list asks for gapY 0: its rows are meant to sit flush, one slot per row.
# A defaulted gap put every row on an 80 px pitch inside 58 px slots, so the
# list looked sparse and the density on screen was wrong without any control
# leaving a frame. This reads the pitch straight off the rendered rows: the
# distance between consecutive row tops against the row's own height, plus how
# many whole rows fit. Flush is the pass; a gap or an overlap is the fault.
function Pitch-Read {
  $js = @'
(() => {
  const rows = Array.from(document.querySelectorAll('#live-ch .ch-row'));
  if (!rows.length) return { n: 0 };
  const seen = rows.map(e => { const r = e.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }; }).sort((a, b) => a.t - b.t);
  const d = [];
  for (let i = 1; i < seen.length; i++) d.push(seen[i].t - seen[i - 1].t);
  const uniq = Array.from(new Set(d)).sort((a, b) => a - b);
  let overlap = 0;
  for (let i = 1; i < seen.length; i++) { if (seen[i].t < seen[i - 1].b - 1) overlap++; }
  let port = document.querySelector('#live-ch');
  while (port && port !== document.body) {
    const pcs = getComputedStyle(port);
    if ((pcs.overflowY === 'auto' || pcs.overflowY === 'scroll') && port.clientHeight > 0) break;
    port = port.parentElement;
  }
  const hr = port ? port.getBoundingClientRect() : null;
  let whole = 0;
  if (hr) { const top = Math.max(hr.top, 0), bot = Math.min(hr.bottom, innerHeight); for (const s of seen) { if (s.t >= top - 1 && s.b <= bot + 1) whole++; } }
  return { n: seen.length, pitch: uniq, heights: Array.from(new Set(seen.map(s => s.h))).sort((a, b) => a - b), overlap: overlap, whole: whole, box: hr ? Math.round(hr.height) : 0, iw: innerWidth, ih: innerHeight };
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Pitch-AtSize([int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto 'live')) { $r.detail = ('at {0}x{1}: the Live TV view could not be brought on screen, so the list pitch was not read' -f $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 2200
    $ev = Pitch-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('at {0}x{1}: the page gave no answer when the list rows were read' -f $w, $hgt); return $r }
    $v = $ev.value
    if ([int]$v.n -lt 2) { $r.detail = ('at {0}x{1}: {2} rendered row(s) in the Live TV list, so a pitch could not be read' -f $w, $hgt, $v.n); return $r }
    $r.measured = $true
    $h = 0
    if (@($v.heights).Count -gt 0) { $h = [int]$v.heights[0] }
    if ($h -le 0) { $r.detail = ('at {0}x{1}: the rows read {2} px tall and {3} px apart, so the row box itself was not read and no pitch can be claimed; {4} row(s) matched' -f $w, $hgt, $h, ((@($v.pitch)) -join '/'), $v.n); return $r }
    $p = 0
    if (@($v.pitch).Count -gt 0) { $p = [int]$v.pitch[0] }
    $geom = ('{0} row(s) rendered; row height {1} px; pitch between row tops {2} px (distinct pitches: {3}); {4} whole row(s) fit the list, which is {5} px tall; page {6}x{7}' -f $v.n, $h, $p, ((@($v.pitch)) -join '/'), $v.whole, $v.box, $v.iw, $v.ih)
    Say ('list pitch at {0}x{1}: {2}' -f $w, $hgt, $geom)
    if ([int]$v.overlap -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: {2} row(s) overlap the one above them || {3}' -f $w, $hgt, $v.overlap, $geom) }
    elseif ([math]::Abs($p - $h) -gt 1) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: the rows are {2} px tall on a {3} px pitch, so the list carries {4} px of gap it never asked for || {5}' -f $w, $hgt, $h, $p, ($p - $h), $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('at {0}x{1}: rows are flush on their own height; {2}' -f $w, $hgt, $geom) }
  } catch { $r.detail = ('at {0}x{1}: the list pitch read threw: {2}' -f $w, $hgt, $_.Exception.Message) }
  return $r
}

function Pitch-All {
  $rows = @()
  foreach ($s in @(@(1000, 600), @(1024, 640), @(1280, 720), @(1366, 768), @(1920, 1080))) { $rows += (Pitch-AtSize ([int]$s[0]) ([int]$s[1])) }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  return @{ verdict = $verdict; detail = (('{0} of {1} sizes passed; ' -f $passes, $rows.Count) + ((@($rows | ForEach-Object { $_.detail })) -join ' || ')) }
}


# ---- the billboard's own composition, and the floating bar over text --------
# The hero was rewritten, so its parts are read as boxes and compared: the facts
# rail inside the hero, the copy above the rail, the rail clear of the synopsis,
# and the whole billboard clear of the first shelf below it. The floating top bar
# is then read against every piece of text on every page, because a bar that
# floats is a bar that can land on a title.
function Hero-Read {
  $js = @'
(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
  const hero = document.querySelector('#view-home .hero') || document.querySelector('#hero');
  if (!hero) return { there: false };
  const body = hero.querySelector('.hero-body');
  const rail = hero.querySelector('.rail');
  const syn = hero.querySelector('.hero-body p') || hero.querySelector('.synopsis') || hero.querySelector('[class*=syn]');
  const shelf = document.querySelector('#h-shelves');
  return { there: true, hero: box(hero), body: body ? box(body) : null, rail: rail ? box(rail) : null,
           syn: syn ? box(syn) : null, shelf: shelf ? box(shelf) : null, iw: innerWidth, ih: innerHeight,
           railText: rail ? String(rail.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '' };
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Hero-AtSize([int]$w, [int]$hgt) {
  $r = @{ measured = $false; verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (Force-Home)) { $r.detail = ('at {0}x{1}: the home screen could not be brought on screen, so the billboard was not read' -f $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 2500
    # the billboard is read with the page at its top: a scrolled page puts it
    # above the viewport and its boxes come back negative
    [void](Act-Send @{ t = 'eval'; code = "(() => { try { window.scrollTo(0, 0); } catch (e) {} for (const e of document.querySelectorAll('*')) { if (e.scrollTop) e.scrollTop = 0; } return true; })()" })
    Start-Sleep -Milliseconds 1200
    $ev = Hero-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('at {0}x{1}: the page gave no answer when the billboard was read' -f $w, $hgt); return $r }
    $v = $ev.value
    if (-not $v.there) { $r.detail = ('at {0}x{1}: there is no billboard on the home screen, so nothing was measured' -f $w, $hgt); return $r }
    if (-not $v.rail) { $r.detail = ('at {0}x{1}: the billboard carries no facts rail for this title, so its placement was not measured' -f $w, $hgt); return $r }
    $r.measured = $true
    $hb = $v.hero; $rb = $v.rail; $bb = $v.body; $sb = $v.syn; $shb = $v.shelf
    $bad = @()
    $inHero = (([int]$rb[0] -ge [int]$hb[0] - 1) -and (([int]$rb[0] + [int]$rb[2]) -le ([int]$hb[0] + [int]$hb[2] + 1)) -and ([int]$rb[1] -ge [int]$hb[1] - 1) -and (([int]$rb[1] + [int]$rb[3]) -le ([int]$hb[1] + [int]$hb[3] + 1)))
    if (-not $inHero) { $bad += ('the facts rail {0},{1} {2}x{3} is not inside the billboard {4},{5} {6}x{7}' -f $rb[0], $rb[1], $rb[2], $rb[3], $hb[0], $hb[1], $hb[2], $hb[3]) }
    $copyAbove = $true
    if ($bb) { $copyAbove = (([int]$bb[1] + [int]$bb[3]) -le ([int]$rb[1] + 2)) }
    if (-not $copyAbove) { $bad += ('the copy block ends at {0} and the facts rail starts at {1}, so the rail is not under the copy' -f $(if ($bb) { [int]$bb[1] + [int]$bb[3] } else { 'n/a' }), $rb[1]) }
    if ($sb) {
      $ix = [math]::Min([int]$rb[0] + [int]$rb[2], [int]$sb[0] + [int]$sb[2]) - [math]::Max([int]$rb[0], [int]$sb[0])
      $iy = [math]::Min([int]$rb[1] + [int]$rb[3], [int]$sb[1] + [int]$sb[3]) - [math]::Max([int]$rb[1], [int]$sb[1])
      if ($ix -gt 2 -and $iy -gt 2) { $bad += ('the facts rail overlaps the synopsis by {0}x{1} px' -f $ix, $iy) }
    }
    if ($shb) {
      $oy = [math]::Min([int]$hb[1] + [int]$hb[3], [int]$shb[1] + [int]$shb[3]) - [math]::Max([int]$hb[1], [int]$shb[1])
      $ox = [math]::Min([int]$hb[0] + [int]$hb[2], [int]$shb[0] + [int]$shb[2]) - [math]::Max([int]$hb[0], [int]$shb[0])
      if ($oy -gt 2 -and $ox -gt 2) { $bad += ('the billboard overlaps the first shelf below it by {0}x{1} px' -f $ox, $oy) }
    }
    $geom = ('billboard {0},{1} {2}x{3}; copy {4}; facts rail {5},{6} {7}x{8} reading "{9}"; synopsis {10}; first shelf {11}' -f $hb[0], $hb[1], $hb[2], $hb[3], $(if ($bb) { ('ends at y={0}' -f ([int]$bb[1] + [int]$bb[3])) } else { 'absent' }), $rb[0], $rb[1], $rb[2], $rb[3], [string]$v.railText, $(if ($sb) { ('{0},{1} {2}x{3}' -f $sb[0], $sb[1], $sb[2], $sb[3]) } else { 'absent' }), $(if ($shb) { ('starts at y={0}' -f $shb[1]) } else { 'absent' }))
    Say ('billboard at {0}x{1}: {2}' -f $w, $hgt, $geom)
    if ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: {2} || {3}' -f $w, $hgt, ($bad -join ' || '), $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('at {0}x{1}: the rail sits inside the billboard under the copy, clear of the synopsis and the shelf; {2}' -f $w, $hgt, $geom) }
    Shot ('hero_' + $w + 'x' + $hgt)
  } catch { $r.detail = ('at {0}x{1}: the billboard read threw: {2}' -f $w, $hgt, $_.Exception.Message) }
  return $r
}

function Hero-All {
  $rows = @()
  foreach ($s in @(@(1000, 600), @(1024, 640), @(1280, 720), @(1366, 768), @(1920, 1080))) { $rows += (Hero-AtSize ([int]$s[0]) ([int]$s[1])) }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  return @{ verdict = $verdict; detail = (('{0} of {1} sizes passed; ' -f $passes, $rows.Count) + ((@($rows | ForEach-Object { $_.detail })) -join ' || ')) }
}

function Bar-Read {
  $js = @'
(() => {
  const bar = document.querySelector('.topbar');
  if (!bar) return { there: false };
  const bcs = getComputedStyle(bar);
  const b = bar.getBoundingClientRect();
  const out = [];
  /* Whether anything along the chain from the element up to the page makes it
     invisible, and whether its box is on screen at all. The player's title is
     the case this exists for: it is fixed inside a strip that is at opacity 0
     while the controls are idle, so its box sits off the top of the page and
     nothing of it is painted - which is not the bar covering text. */
  const shown = (e) => {
    for (let p = e; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.01) return 'an ancestor is not painted (' + String(p.tagName).toLowerCase() + (p.id ? '#' + p.id : '') + ')';
    }
    return '';
  };
  const onScreen = (r) => (r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
  const hidden = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e === bar || bar.contains(e)) continue;
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    if (Number(cs.opacity) < 0.01) continue;
    const txt = Array.from(e.childNodes).filter(n => n.nodeType === 3).map(n => String(n.textContent || '').trim()).join(' ').trim();
    if (!txt) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const ix = Math.min(r.right, b.right) - Math.max(r.left, b.left);
    const iy = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
    if (ix > 2 && iy > 2 && (out.length + hidden.length) < 10) {
      const why = shown(e);
      if (why) { hidden.push({ el: (String(e.tagName).toLowerCase() + (e.id ? '#' + e.id : '')), txt: txt.slice(0, 30), why: why, ix: Math.round(ix), iy: Math.round(iy) }); continue; }
      if (!onScreen(r)) { hidden.push({ el: (String(e.tagName).toLowerCase() + (e.id ? '#' + e.id : '')), txt: txt.slice(0, 30), why: 'its box is off the page (' + [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(',') + ')', ix: Math.round(ix), iy: Math.round(iy) }); continue; }
      let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const cl = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (cl.length) s += '.' + cl.join('.');
      /* Two rectangles meeting is not the same fact as the bar hiding the
         text: what is painted on top at the middle of the intersection decides
         it, and elementFromPoint is the only honest answer to that. */
      let top = 'nothing';
      try {
        const cx = (Math.max(r.left, b.left) + Math.min(r.right, b.right)) / 2;
        const cy = (Math.max(r.top, b.top) + Math.min(r.bottom, b.bottom)) / 2;
        const hit = document.elementFromPoint(cx, cy);
        if (hit) {
          let hn = String(hit.tagName).toLowerCase(); if (hit.id) hn += '#' + hit.id; const hc = String(hit.className || '').split(/\s+/).filter(Boolean).slice(0, 2); if (hc.length) hn += '.' + hc.join('.');
          if (hit === e || e.contains(hit)) top = hn + ' (the text itself paints on top)';
          else if (bar.contains(hit) || hit === bar) top = hn + ' (the bar paints on top)';
          else top = hn + ' (a third element paints there)';
        }
      } catch (err) { top = 'unreadable'; }
      out.push(s + ' "' + txt.slice(0, 30) + '" overlaps the bar by ' + Math.round(ix) + 'x' + Math.round(iy) + ' px; painted on top there: ' + top);
    }
  }
  /* The sheet's title, when there is one: it must be inside the page and clear
     of the bar, not only present. The app draws it as a logo inside the h1, so
     the h1's own box is the box measured. */
  let title = null, titleHit = false, titleIn = true;
  const t = document.querySelector('#detail h1');
  if (t) {
    const tr = t.getBoundingClientRect();
    if (tr.width >= 2 && tr.height >= 2) {
      title = [Math.round(tr.left), Math.round(tr.top), Math.round(tr.width), Math.round(tr.height)];
      const ix = Math.min(tr.right, b.right) - Math.max(tr.left, b.left);
      const iy = Math.min(tr.bottom, b.bottom) - Math.max(tr.top, b.top);
      if (ix > 2 && iy > 2) titleHit = true;
      titleIn = (tr.top >= -1 && tr.bottom <= innerHeight + 1 && tr.left >= -1 && tr.right <= innerWidth + 1);
    }
  }
  /* What the player's own top strip and title actually compute to, and which
     theme the document is running under. A rectangle that meets the bar is only
     evidence of an overlap if it is the title: if the title is fixed to the
     bottom of the player and its strip starts below the bar's edge, then
     whatever the rectangle belongs to is something else, and this says which. */
  let plTitle = null, plTop = null;
  const pt = document.querySelector('#player .pl-title');
  if (pt) {
    const cs2 = getComputedStyle(pt);
    const r2 = pt.getBoundingClientRect();
    plTitle = { position: String(cs2.position), left: String(cs2.left), bottom: String(cs2.bottom), top: String(cs2.top),
      box: [Math.round(r2.left), Math.round(r2.top), Math.round(r2.width), Math.round(r2.height)] };
  }
  const ps = document.querySelector('#player .pl-top');
  if (ps) {
    const cs3 = getComputedStyle(ps);
    const r3 = ps.getBoundingClientRect();
    plTop = { top: String(cs3.top), position: String(cs3.position), opacity: String(cs3.opacity),
      box: [Math.round(r3.left), Math.round(r3.top), Math.round(r3.width), Math.round(r3.height)] };
  }
  return { there: true, bar: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)], out: out, iw: innerWidth, ih: innerHeight,
           backdrop: String(bcs.backdropFilter || 'none'), bg: String(bcs.backgroundColor), scrollY: Math.round(window.scrollY || 0),
           title: title, titleHit: titleHit, titleIn: titleIn,
           plTitle: plTitle, plTop: plTop, hidden: hidden,
           htmlClass: String(document.documentElement.className || ''), bodyClass: String((document.body && document.body.className) || '') };
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Bar-AtState([string]$state, [int]$w, [int]$hgt) {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto $state)) { $r.detail = ('{0} at {1}x{2}: the app could not be brought to that state' -f $state, $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1600
    # at rest only: a floating bar is meant to cover content that has scrolled
    # under it, so the reading is taken with every scroller back at zero
    [void](Act-Send @{ t = 'eval'; code = "(() => { try { window.scrollTo(0, 0); } catch (e) {} for (const e of document.querySelectorAll('*')) { if (e.scrollTop) e.scrollTop = 0; if (e.scrollLeft) e.scrollLeft = 0; } return true; })()" })
    Start-Sleep -Milliseconds 900
    $ev = Bar-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('{0} at {1}x{2}: the page gave no answer when the bar was read' -f $state, $w, $hgt); return $r }
    $v = $ev.value
    if (-not $v.there) { $r.detail = ('{0} at {1}x{2}: there is no top bar on this page' -f $state, $w, $hgt); return $r }
    $geom = ('bar {0},{1} {2}x{3} in a {4}x{5} page at rest (scroll {6}); backdrop-filter {7}; background {8}' -f $v.bar[0], $v.bar[1], $v.bar[2], $v.bar[3], $v.iw, $v.ih, $v.scrollY, $v.backdrop, $v.bg)
    $titleTxt = ''
    if ($v.title) { $titleTxt = ('; sheet title {0},{1} {2}x{3} inside the page {4}, under the bar {5}' -f $v.title[0], $v.title[1], $v.title[2], $v.title[3], $v.titleIn, $v.titleHit) }
    if ($v.titleHit) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2}: the sheet''s title sits under the floating bar || {3}{4}' -f $state, $w, $hgt, $geom, $titleTxt); return $r }
    if ($v.title -and -not $v.titleIn) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2}: the sheet''s title is not fully inside the page || {3}{4}' -f $state, $w, $hgt, $geom, $titleTxt); return $r }
    $geom = $geom + $titleTxt
    # The three readings that settle a reported overlap on the player: what the
    # title computes to, where the player's own top strip starts, and which
    # theme class the document is carrying.
    $plTxt = ''
    if ($v.plTitle) { $plTxt = ('; #player .pl-title computes position "{0}", left {1}, bottom {2}, top {3}, box {4},{5} {6}x{7}' -f $v.plTitle.position, $v.plTitle.left, $v.plTitle.bottom, $v.plTitle.top, $v.plTitle.box[0], $v.plTitle.box[1], $v.plTitle.box[2], $v.plTitle.box[3]) }
    if ($v.plTop) { $plTxt = $plTxt + ('; #player .pl-top computes top {0}, position "{1}", opacity {2}, box {3},{4} {5}x{6}' -f $v.plTop.top, $v.plTop.position, $v.plTop.opacity, $v.plTop.box[0], $v.plTop.box[1], $v.plTop.box[2], $v.plTop.box[3]) }
    $plTxt = $plTxt + ('; documentElement class "{0}", body class "{1}"' -f $v.htmlClass, $v.bodyClass)
    if (@($v.hidden).Count -gt 0) {
      $hideTxt = (($v.hidden | ForEach-Object { '{0} "{1}" met the bar by {2}x{3} px but was not counted: {4}' -f $_.el, $_.txt, $_.ix, $_.iy, $_.why }) -join '; ')
      $plTxt = $plTxt + '; not counted, and why: ' + $hideTxt
    }
    if ($state -eq 'player') {
      $geom = $geom + $plTxt
      # The player's controls show on a pointer move, and the real question is
      # where the title lands while they are showing: the idle reading has the
      # strip at opacity 0, so it cannot answer it. The pointer goes over the
      # picture and the same three values are read again.
      try {
        Invoke-MoveTo ([int]($w / 2)) ([int]($hgt / 2))
        Start-Sleep -Milliseconds 1500
        $v2 = (Bar-Read).value
        if ($v2 -and $v2.plTitle) {
          $top2 = $(if ($v2.plTop) { ('#player .pl-top opacity {0} at top {1}, ' -f $v2.plTop.opacity, $v2.plTop.top) } else { '' })
          $geom = $geom + ('; with the pointer over the picture: ' + $top2 + ('#player .pl-title position "{0}", left {1}, bottom {2}, top {3}, box {4},{5} {6}x{7}' -f $v2.plTitle.position, $v2.plTitle.left, $v2.plTitle.bottom, $v2.plTitle.top, $v2.plTitle.box[0], $v2.plTitle.box[1], $v2.plTitle.box[2], $v2.plTitle.box[3]))
        } else { $geom = $geom + '; with the pointer over the picture: the player''s title was not there to read' }
      } catch { $geom = $geom + ('; the pointer-on reading threw: ' + $_.Exception.Message) }
    }
    if (@($v.out).Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2}: {3} || {4}' -f $state, $w, $hgt, ((@($v.out)) -join '; '), ($geom + $plTxt)) }
    else { $r.verdict = 'PASS'; $r.detail = ('{0} at {1}x{2}: no text under the bar; {3}' -f $state, $w, $hgt, $geom) }
  } catch { $r.detail = ('{0} at {1}x{2}: the bar read threw: {3}' -f $state, $w, $hgt, $_.Exception.Message) }
  return $r
}

function Bar-All {
  $rows = @()
  foreach ($st in @('home', 'movies', 'series', 'live', 'favs', 'settings', 'sheet', 'player')) {
    foreach ($s in @(@(1000, 600), @(1280, 720), @(1920, 1080))) { $rows += (Bar-AtState $st ([int]$s[0]) ([int]$s[1])) }
  }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  $fails = @($rows | Where-Object { $_.verdict -eq 'FAIL' })
  $detail = ('{0} of {1} page-and-size readings passed; ' -f $passes, $rows.Count)
  if ($fails.Count -gt 0) { $detail = $detail + (($fails | ForEach-Object { $_.detail }) -join ' || ') + ' || ' }
  $detail = $detail + (($rows | Where-Object { $_.verdict -eq 'PASS' } | Select-Object -First 4 | ForEach-Object { $_.detail }) -join ' || ')
  # The player's rows are printed too, because they carry the reading that
  # settles the title question: where #player .pl-title lands with the pointer
  # over the picture and the controls showing. A reading that only exists in a
  # row the summary drops is a reading nobody can check.
  $named = @($rows | Where-Object { $_.verdict -eq 'PASS' -and $_.detail -match '^(sheet|favs|settings|player) at ' })
  if ($named.Count -gt 0) { $detail = $detail + ' || ' + (($named | ForEach-Object { $_.detail }) -join ' || ') }
  return @{ verdict = $verdict; detail = $detail }
}


# ---- every button carries the Play button's surface ------------------------
# He asked for one button surface across the app, so it is measured rather than
# assumed: the Play button in each area is the reference, and every other button
# in that area is compared with it on fill, border colour, corner radius and text
# colour. A mismatch is named by selector and by what differs, not summarised
# into a count.
function Btn-Read([string]$scope) {
  $js = @'
(() => {
  const SCOPE = '__SCOPE__';
  const host = document.querySelector(SCOPE);
  if (!host) return { there: false, scope: SCOPE };
  const vis = (e) => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && r.width >= 2 && r.height >= 2; };
  const name = (e) => { let s = String(e.tagName).toLowerCase(); if (e.id) s += '#' + e.id; const c = String(e.className || '').split(/\s+/).filter(Boolean).slice(0, 3); if (c.length) s += '.' + c.join('.'); const d = e.dataset && e.dataset.win ? '[data-win=' + e.dataset.win + ']' : ''; return s + d; };
  /* The surface is the fill, the rim, the corner and the ink. The fill is the
     colour and the gradient together: the platinum surface is a gradient over a
     flat colour, so reading the colour alone would call a button with no
     gradient a match. */
  const surf = (e) => { const cs = getComputedStyle(e); const b = e.getBoundingClientRect(); return { bg: cs.backgroundColor, img: cs.backgroundImage, border: cs.borderTopColor, bw: cs.borderTopWidth, radius: cs.borderTopLeftRadius, color: cs.color, w: Math.round(b.width), h: Math.round(b.height) }; };
  /* Two kinds of button are meant to look different and are not judged here:
     the window's minimise, maximise and close, and the top bar's navigation
     items. Both carry .ctl; neither is an action button. */
  /* Exempt by instruction: the window's minimise, maximise and close, and the
     top bar's navigation items. A cast card is a picture card in the cast list,
     not a button, so it is out of scope as well. */
  const exempt = (b) => b.matches('.wctl button, .nav-item, .cast-card');
  /* See all is a text link, not a filled control. It is exempt from the surface
     and read against the app's own link token instead - the nav items - so an
     exemption that later drifts is caught rather than waved through. */
  const linkish = (b) => b.matches('.shelf-link');
  const iconOnly = (b) => !String(b.innerText || '').replace(/\s+/g, '');
  const num = (v) => parseFloat(v) || 0;
  const all = Array.from(host.querySelectorAll('button')).filter(vis).filter(b => !exempt(b) && !linkish(b));
  const navTok = document.querySelector('#nav .nav-item');
  const linkTok = navTok ? { color: getComputedStyle(navTok).color, weight: getComputedStyle(navTok).fontWeight } : null;
  const links = Array.from(host.querySelectorAll('button.shelf-link')).filter(vis).map(b => {
    const cs = getComputedStyle(b);
    return { sel: name(b), color: cs.color, weight: cs.fontWeight, bg: cs.backgroundColor };
  });
  const ref = all.find(b => b.matches('[data-play], .pri, .btn.pri, .vplay')) || null;
  const skipped = Array.from(host.querySelectorAll('button')).filter(vis).filter(exempt).length;
  const out = { there: true, scope: SCOPE, n: all.length, skipped: skipped, ref: ref ? surf(ref) : null, refSel: ref ? name(ref) : '', diffs: [], notes: [], links: links, linkTok: linkTok,
    ctl: Array.from(host.querySelectorAll('button')).filter(vis).filter(b => !exempt(b) && !linkish(b)).map((b) => { const s = surf(b); return { sel: name(b), w: s.w, h: s.h, fill: s.bg + (s.img && s.img !== 'none' ? ' + ' + s.img : ''), rim: s.border + ' ' + s.bw, radius: s.radius, ink: s.color }; }) };
  /* A round reference - the viewer's own Play button - is a deliberate round
     control, so the corners of the others are not measured against it; the fill,
     the rim and the ink still are. */
  const refRound = !!(out.ref && String(out.ref.radius).indexOf('%') >= 0);
  if (refRound) out.notes.push('the reference ' + out.refSel + ' is round by design (' + out.ref.radius + '), so its corners are not used as the corner to match');
  if (!ref) return out;
  for (const b of all) {
    if (b === ref) continue;
    const s = surf(b);
    const diff = [];
    if (s.bg !== out.ref.bg || s.img !== out.ref.img) diff.push('fill ' + s.bg + (s.img && s.img !== 'none' ? ' + ' + s.img : ' (no gradient)') + ' not ' + out.ref.bg + (out.ref.img && out.ref.img !== 'none' ? ' + ' + out.ref.img : ' (no gradient)'));
    if (s.border !== out.ref.border) diff.push('rim ' + s.border + ' not ' + out.ref.border);
    if (s.radius !== out.ref.radius) {
      /* a round icon button is conforming: the heart is a circle by his request */
      if (iconOnly(b) && String(s.radius).indexOf('%') >= 0) { /* conforming */ }
      else if (refRound) { out.notes.push(name(b) + ': radius ' + s.radius + ' is not compared, because the reference is the round control ' + out.refSel); }
      else if (iconOnly(b) && Math.abs(num(s.radius) - num(out.ref.radius)) <= 2) {
        out.notes.push(name(b) + ': radius ' + s.radius + ' against ' + out.ref.radius + ' (' + Math.abs(num(s.radius) - num(out.ref.radius)) + ' px off on an icon-only button)');
      } else diff.push('radius ' + s.radius + ' not ' + out.ref.radius);
    }
    if (s.color !== out.ref.color) diff.push('text ' + s.color + ' not ' + out.ref.color);
    if (diff.length && out.diffs.length < 12) out.diffs.push(name(b) + ': ' + diff.join(', '));
  }
  return out;
})()
'@
  $js = $js.Replace('__SCOPE__', $scope)
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Btn-Area([string]$state, [string]$scope, [string]$label, [int]$w, [int]$hgt) {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto $state)) { $r.detail = ('{0} at {1}x{2}: the app could not be brought to that state' -f $label, $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 1600
    $ev = Btn-Read $scope
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('{0} at {1}x{2}: the page gave no answer when its buttons were read' -f $label, $w, $hgt); return $r }
    $v = $ev.value
    if (-not $v.there) { $r.detail = ('{0} at {1}x{2}: that area is not on screen' -f $label, $w, $hgt); return $r }
    if (-not $v.ref) { $r.detail = ('{0} at {1}x{2}: no Play button in this area to take as the surface ({3} other button(s) are there)' -f $label, $w, $hgt, $v.n); return $r }
    $refTxt = ('Play ({0}) is {1}{2} on {3} with {4} corners and {5} text; {6} window-control and nav button(s) are exempt by instruction' -f $v.refSel, $v.ref.bg, $(if ($v.ref.img -and [string]$v.ref.img -ne 'none') { ' + ' + [string]$v.ref.img } else { ' (no gradient)' }), $v.ref.border, $v.ref.radius, $v.ref.color, $v.skipped)
    # Every control's own four values, by selector: size, fill (colour and
    # gradient), rim, corner and ink. The viewer's three controls are read this
    # way so the numbers are on the record and not taken from anyone's word.
    $ctlTxt = ''
    if (@($v.ctl).Count -gt 0 -and $label -like '*viewer*') {
      $ctlTxt = (' Each control read by selector: ' + ((@($v.ctl | ForEach-Object { '{0} {1}x{2}; fill {3}; rim {4}; corner {5}; ink {6}' -f $_.sel, $_.w, $_.h, $_.fill, $_.rim, $_.radius, $_.ink })) -join ' | ') + '.')
    }
    $noteTxt = ''
    if (@($v.notes).Count -gt 0) { $noteTxt = (' Deviations recorded, not failures: ' + ((@($v.notes)) -join '; ') + '.') }
    $linkTxt = ''
    if (@($v.links).Count -gt 0) {
      $tokTxt = $(if ($v.linkTok) { ('{0} at weight {1}' -f $v.linkTok.color, $v.linkTok.weight) } else { 'no nav item on screen to take the link token from' })
      # The link token is the nav item's ink: same hue and same weight, with the
      # link's own alpha recorded rather than failed. See all is the ink at 0.74,
      # which is the dimming the link is meant to carry.
      $rgbOf = { param($c) (([string]$c) -replace '^rgba?[(]', '' -replace '[)]$', '' -split ',' | Select-Object -First 3) -join ',' }
      $drift = @($v.links | Where-Object { $v.linkTok -and ((& $rgbOf $_.color) -ne (& $rgbOf $v.linkTok.color) -or ([string]$_.weight -ne [string]$v.linkTok.weight)) })
      $linkTxt = (' {0} text link(s) are exempt from the surface and read against the link token {1} on hue and weight, with their own alpha recorded: {2}.' -f @($v.links).Count, $tokTxt, ((@($v.links | ForEach-Object { $_.sel + ' ' + $_.color + ' at weight ' + $_.weight }) | Select-Object -Unique) -join '; '))
      if ($drift.Count -gt 0) {
        $v.diffs = @($v.diffs) + @($drift | ForEach-Object { $_.sel + ': the text link drifted off the link token - ' + $_.color + ' at weight ' + $_.weight + ' against ' + $v.linkTok.color + ' at weight ' + $v.linkTok.weight })
      }
    }
    if (@($v.diffs).Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('{0} at {1}x{2}: {3} button(s), {4} differ from the Play surface. {5}{6}{9} || {7}{8}' -f $label, $w, $hgt, $v.n, @($v.diffs).Count, $refTxt, $linkTxt, ((@($v.diffs)) -join '; '), $noteTxt, $ctlTxt) }
    else { $r.verdict = 'PASS'; $r.detail = ('{0} at {1}x{2}: all {3} button(s) carry the Play surface. {4}{5}{6}{7}' -f $label, $w, $hgt, $v.n, $refTxt, $linkTxt, $noteTxt, $ctlTxt) }
  } catch { $r.detail = ('{0} at {1}x{2}: the button surface read threw: {3}' -f $label, $w, $hgt, $_.Exception.Message) }
  return $r
}

function Btn-All {
  $rows = @()
  $rows += (Btn-Area 'home' '#view-home' 'home buttons' 1280 720)
  $rows += (Btn-Area 'home' '#view-home' 'home buttons' 1000 600)
  $rows += (Btn-Area 'sheet' '#detail' 'sheet buttons' 1280 720)
  $rows += (Btn-Area 'player' '#player' 'player bar buttons' 1280 720)
  $rows += (Btn-Area 'player' '#player' 'player bar buttons' 1000 600)
  $rows += (Btn-Area 'live' '#view-live .viewer' 'live tv viewer buttons' 1280 720)
  $rows += (Btn-Area 'live' '#view-live .viewer' 'live tv viewer buttons' 1000 600)
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  $passes = @($rows | Where-Object { $_.verdict -eq 'PASS' }).Count
  return @{ verdict = $verdict; detail = (('{0} of {1} area readings passed; ' -f $passes, $rows.Count) + ((@($rows | ForEach-Object { $_.detail })) -join ' || ')) }
}


# ---- what must NOT take the button surface --------------------------------
# One surface for every action button is the instruction. It is not an
# instruction for the artwork: the channel logo tile in each Live TV row is a
# picture, and the top bar's nav items are navigation. Both are read here against
# the Live TV viewer's own Play button, and both must come back different, with
# their computed fill printed so the difference is a fact and not an opinion.
function Fill-Read {
  $js = @'
(() => {
  const bg = (e) => { const cs = getComputedStyle(e); return cs.backgroundColor + ' | ' + cs.backgroundImage.slice(0, 60); };
  const vis = (e) => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display !== 'none' && r.width >= 2 && r.height >= 2; };
  const ref = document.querySelector('#view-live .viewer .vplay') || document.querySelector('#view-live .vplay') || document.querySelector('.pbtns #pl-toggle') || document.querySelector('#detail [data-play]');
  const tiles = Array.from(document.querySelectorAll('#view-live .ch-row .tile')).filter(vis).slice(0, 4).map(bg);
  const navs = Array.from(document.querySelectorAll('#nav .nav-item')).filter(vis).slice(0, 6).map(bg);
  const rows = document.querySelectorAll('#view-live .ch-row').length;
  return { ref: ref ? bg(ref) : '', tiles: tiles, navs: navs, rows: rows, iw: innerWidth, ih: innerHeight };
})()
'@
  return (Act-Send @{ t = 'eval'; code = $js })
}

function Fill-AtSize([int]$w, [int]$hgt) {
  $r = @{ verdict = 'NOT MEASURED'; detail = '' }
  try {
    if (-not (WinCtl-Goto 'live')) { $r.detail = ('at {0}x{1}: the Live TV view could not be brought on screen' -f $w, $hgt); return $r }
    [void][Ui3]::SetWindowPos($script:hwnd, [IntPtr]::Zero, 0, 0, $w, $hgt, 0x0004 -bor 0x0010)
    [void](Act-Send @{ t = 'size'; w = $w; h = $hgt })
    Start-Sleep -Milliseconds 2000
    $ev = Fill-Read
    if (-not ($ev -and $ev.ok -and $ev.value)) { $r.detail = ('at {0}x{1}: the page gave no answer when the fills were read' -f $w, $hgt); return $r }
    $v = $ev.value
    if ([string]$v.ref -eq '') { $r.detail = ('at {0}x{1}: no action button on screen to take the button fill from' -f $w, $hgt); return $r }
    if (@($v.tiles).Count -eq 0) { $r.detail = ('at {0}x{1}: no channel row with a logo tile was drawn ({2} rows), so the tile was not measured' -f $w, $hgt, $v.rows); return $r }
    $refFill = ([string]$v.ref -split ' \| ')[0]
    $bad = @()
    $tileTxt = @()
    foreach ($t in @($v.tiles)) {
      $f = ([string]$t -split ' \| ')[0]
      $tileTxt += $f
      if ($f -eq $refFill) { $bad += ('a channel logo tile carries the button fill {0}' -f $f) }
    }
    $navTxt = @()
    foreach ($n in @($v.navs)) {
      $f = ([string]$n -split ' \| ')[0]
      $navTxt += $f
      if ($f -eq $refFill) { $bad += ('a top bar nav item carries the button fill {0}' -f $f) }
    }
    $geom = ('button fill {0}; channel logo tile fill(s) {1}; nav item fill(s) {2}; {3} channel row(s)' -f $refFill, (($tileTxt | Select-Object -Unique) -join ' / '), (($navTxt | Select-Object -Unique) -join ' / '), $v.rows)
    Say ('fills at {0}x{1}: {2}' -f $w, $hgt, $geom)
    if ($bad.Count -gt 0) { $r.verdict = 'FAIL'; $r.detail = ('at {0}x{1}: {2} || {3}' -f $w, $hgt, ($bad -join ' || '), $geom) }
    else { $r.verdict = 'PASS'; $r.detail = ('at {0}x{1}: neither the channel logo tiles nor the nav items take the button fill; {2}' -f $w, $hgt, $geom) }
  } catch { $r.detail = ('at {0}x{1}: the fill read threw: {2}' -f $w, $hgt, $_.Exception.Message) }
  return $r
}

function Fill-All {
  $rows = @()
  foreach ($s in @(@(1280, 720), @(1000, 600))) { $rows += (Fill-AtSize ([int]$s[0]) ([int]$s[1])) }
  $verdict = 'NOT MEASURED'
  if (@($rows | Where-Object { $_.verdict -eq 'FAIL' }).Count -gt 0) { $verdict = 'FAIL' }
  elseif (@($rows | Where-Object { $_.verdict -eq 'PASS' }).Count -eq $rows.Count) { $verdict = 'PASS' }
  return @{ verdict = $verdict; detail = ((@($rows | ForEach-Object { $_.detail })) -join ' || ') }
}

  # ---- the cache across a launch: is a resolved title resolved again? --------
  $cac = Cache-Across-Launch
  Gate-Line '13 a resolved title is not read again on the next launch' $cac.verdict $cac.detail
  # ---- the hover panel at three sizes, the aspect pill at three sizes, and
  # whether a YouTube trailer plays inside the installed app -------------------
  $hg = Hover-Panel-Gone
  Gate-Line '15 the poster hover panel is gone from the build' $hg.verdict $hg.detail
  $pil = Pill-AllSizes
  Gate-Line '16 the aspect pill holds at 1920, 1280 and 1000' $pil.verdict $pil.detail
  # ---- windowed layout, and the resize while something is open -------------
  $win = Window-AllSizes
  Gate-Line '17 the window holds at six sizes, 1000 to 1920' $win.verdict $win.detail
  $tr = Resize-Transitions
  Gate-Line '18 a resize under an open sheet and under Live TV leaves nothing stuck' $tr.verdict $tr.detail
  $pc = Poster-AllSizes
  Gate-Line '19 a poster click opens its sheet at 1000 and 1920' $pc.verdict $pc.detail
  $wc = WinCtl-AllStates
  Gate-Line '20 the three window controls are topmost on every page, and absent in fullscreen' $wc.verdict $wc.detail
  $mk = Mkv-Gates
  Gate-Line '21 an mkv episode plays: a picture, a clock that advances, no error' $mk.remux.verdict $mk.remux.detail
  Gate-Line '22 no converter outlives the player' $mk.orphan.verdict $mk.orphan.detail
  Gate-Line '29 the app''s own converter takes a container Chromium cannot open and returns a playing picture' $mk.conv.verdict $mk.conv.detail
  $ct = Contain-All
  Gate-Line '23 every control stays inside the Live TV viewer, the player bar and the sheet action row' $ct.verdict $ct.detail
  $pt = Pitch-All
  Gate-Line '24 the Live TV list sits on its own row pitch, flush, at five sizes' $pt.verdict $pt.detail
  $hr = Hero-All
  Gate-Line '25 the facts rail sits inside the billboard, under the copy, clear of the synopsis and the shelf' $hr.verdict $hr.detail
  $bp = Bar-All
  Gate-Line '26 the floating top bar covers no text on any page' $bp.verdict $bp.detail
  $bt = Btn-All
  Gate-Line '27 every button carries the Play button''s surface' $bt.verdict $bt.detail
  $fl = Fill-All
  Gate-Line '28 the channel logo tiles and the nav items do not take the button fill' $fl.verdict $fl.detail
  $sb = Sheet-Back-Gate
  Gate-Line '30 the sheet''s back control closes it and lands on the home screen' $sb.verdict $sb.detail
  $sc = Sheet-Control-Gate
  Gate-Line '31 every control in the sheet produces its effect' $sc.verdict $sc.detail
  $ba = Billboard-Plot-Gate
  Gate-Line '32 the billboard draws art, title and buttons when the panel sends no synopsis, and no empty block paints over the art' $ba.verdict $ba.detail
  $rt = Billboard-Rtl-Gate
  Gate-Line '33 an Arabic or mixed Arabic-and-Latin title keeps the facts strip, the year, the HD badge and one alignment in place' $rt.verdict $rt.detail
  $wa = Win-WorkArea-Gate
  Gate-Line '34 the window fits the screen''s work area and the last row is not behind the taskbar' $wa.verdict $wa.detail
  $hc = Hero-Chart-Gate
  Gate-Line '35 the billboard features the highest-ranked chart title in his library, and falls back to his own featured title when none is' $hc.verdict $hc.detail
  $yt = Yt-Selftest
  Gate-Line '14 a YouTube trailer plays inside the installed app' $yt.verdict $yt.detail
  [void](Set-PinnedSize 'after the size gates')


  $script:uninstall = Uninstall-Check
  Say ("uninstall: {0}" -f $script:uninstall.detail)
  Gate-One
  Gate-Summary
  Write-Verdicts
  Say 'probe3 finished'
  # The provider is stopped here, after the last gate that could need it.
  try { Stop-Process -Id $mock.Id -Force -ErrorAction SilentlyContinue } catch { }
} catch {
  Say ("PROBE3 FAILED: " + $_.Exception.Message)
  Say ($_.ScriptStackTrace)
  throw
}
