// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import { spawnSync } from 'node:child_process';

// 仅原默认 context 的真实自有 Chrome 使用此窗口租约；CDP windowId 不是 HWND。
const nativeSource = String.raw`
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AuthorizationWindow {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr parameter);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr process, out long creation, out long exit, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", EntryPoint="SetLastError")] static extern void ClearError(uint error);
  [DllImport("user32.dll", SetLastError=true)] static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW", SetLastError=true)] static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError=true)] static extern bool GetWindowRect(IntPtr hwnd, out Rect rectangle);
  [DllImport("user32.dll", SetLastError=true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
  public static string Birth(uint pid) {
    var process=OpenProcess(0x1000,false,pid);
    if(process==IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    try { long creation,exit,kernel,user;
      if(!GetProcessTimes(process,out creation,out exit,out kernel,out user)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      return DateTime.FromFileTimeUtc(creation).Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture);
    } finally { CloseHandle(process); }
  }
  static string Class(IntPtr hwnd) { var text=new StringBuilder(256); if(GetClassName(hwnd,text,text.Capacity)==0) throw new InvalidOperationException("窗口class读取失败"); return text.ToString(); }
  public static string Title(IntPtr hwnd) { var text=new StringBuilder(2048); GetWindowText(hwnd,text,text.Capacity); return text.ToString(); }
  public static bool Topmost(IntPtr hwnd) {
    ClearError(0); var style=GetWindowLongPtr(hwnd,-20); var error=Marshal.GetLastWin32Error();
    if(style==IntPtr.Zero && error!=0) throw new System.ComponentModel.Win32Exception(error);
    return (style.ToInt64() & 8)!=0;
  }
  public static IntPtr[] MainWindows(uint pid) {
    var result=new List<IntPtr>();
    if(!EnumWindows((hwnd,unused)=>{ uint actual; GetWindowThreadProcessId(hwnd,out actual);
      if(actual==pid && GetWindow(hwnd,4)==IntPtr.Zero && Class(hwnd)=="Chrome_WidgetWin_1") result.Add(hwnd); return true;
    },IntPtr.Zero)) throw new InvalidOperationException("自有窗口枚举失败");
    return result.ToArray();
  }
  public static void Check(IntPtr hwnd,uint pid,string birth) {
    uint actual; GetWindowThreadProcessId(hwnd,out actual);
    if(actual!=pid || Birth(pid)!=birth || Class(hwnd)!="Chrome_WidgetWin_1" || GetWindow(hwnd,4)!=IntPtr.Zero)
      throw new InvalidOperationException("自有窗口身份漂移");
  }
  public static void Position(IntPtr hwnd,uint pid,string birth,bool topmost) {
    Check(hwnd,pid,birth);
    if(!SetWindowPos(hwnd,new IntPtr(topmost?-1:-2),0,0,0,0,0x13)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    Check(hwnd,pid,birth);
    if(Topmost(hwnd)!=topmost) throw new InvalidOperationException("自有窗口topmost读回不匹配");
  }
  public static object Snapshot(IntPtr hwnd,uint pid,string birth) {
    Check(hwnd,pid,birth); var rect=new Rect();
    if(!GetWindowRect(hwnd,out rect)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    return new { hwnd=hwnd.ToInt64().ToString(),title=Title(hwnd),topmost=Topmost(hwnd),visible=IsWindowVisible(hwnd),iconic=IsIconic(hwnd),foreground=GetForegroundWindow()==hwnd,rect=rect };
  }
}`;

function native(identity, action, window = null, topmost = null) {
  if (process.platform !== 'win32') throw new Error('真实自有窗口驱动仅适用于Windows');
  const data = Buffer.from(JSON.stringify({ identity, action, window, topmost }), 'utf8').toString('base64');
  const command = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$data=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))|ConvertFrom-Json
Add-Type -TypeDefinition @'
${nativeSource}
'@
function Read-Identity {
  $row=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath -Filter "ProcessId=$($data.identity.pid)"
  if(-not $row -or $row.ParentProcessId -ne $data.identity.parentPid -or $row.ExecutablePath -ne $data.identity.executable){throw '自有Chrome PID/parent/executable不匹配'}
  $birth=[AuthorizationWindow]::Birth($row.ProcessId)
  if($data.identity.nativeCreationUtcTicks -and $birth -ne $data.identity.nativeCreationUtcTicks){throw '自有Chrome完整native birth不匹配'}
  return [ordered]@{pid=[int]$row.ProcessId;parentPid=[int]$row.ParentProcessId;executable=$row.ExecutablePath;nativeCreationUtcTicks=$birth}
}
$identity=Read-Identity
$before=$null;$after=$null
if($data.action -ne 'identity'){
  if($data.window){$hwnd=[IntPtr][long]$data.window}else{
    $windows=@([AuthorizationWindow]::MainWindows($identity.pid))
    if($windows.Count -ne 1){throw "自有Chrome主窗口不唯一：$($windows.Count)"}
    $hwnd=$windows[0]
  }
  $before=[AuthorizationWindow]::Snapshot($hwnd,$identity.pid,$identity.nativeCreationUtcTicks)
  if($data.action -eq 'position'){[AuthorizationWindow]::Position($hwnd,$identity.pid,$identity.nativeCreationUtcTicks,[bool]$data.topmost)}
  $after=[AuthorizationWindow]::Snapshot($hwnd,$identity.pid,$identity.nativeCreationUtcTicks)
}
$verified=Read-Identity
if($verified.nativeCreationUtcTicks -ne $identity.nativeCreationUtcTicks){throw '自有Chrome采样期间birth变化'}
[ordered]@{action=$data.action;identity=$identity;before=$before;after=$after;sampleUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Depth 7 -Compress`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  if (result.status !== 0) throw new Error(`自有Chrome窗口核验失败：${result.error?.message ?? result.stderr}`);
  return JSON.parse(result.stdout.trim());
}

export function readAuthorizationBrowserIdentity(pid, parentPid, executable) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isSafeInteger(parentPid) || parentPid <= 0) throw new Error('自有Chrome进程身份无效');
  return native({ pid, parentPid, executable }, 'identity').identity;
}

export function createAuthorizationWindowLease(identity, report) {
  let bound, originalTopmost, released = false;
  const records = report.nativeWindow ??= [];
  return {
    show() {
      if (released) throw new Error('自有Chrome窗口租约已关闭');
      const before = native(identity, 'inspect', bound);
      if (!bound) { bound = before.after.hwnd; originalTopmost = before.after.topmost; }
      records.push(before);
      const shown = native(identity, 'position', bound, true);
      records.push(shown);
      return shown;
    },
    restore() {
      if (released) return;
      released = true;
      if (!bound) return;
      const restored = native(identity, 'position', bound, originalTopmost);
      records.push(restored);
      report.nativeWindowRestored = restored.after.topmost === originalTopmost;
    },
  };
}
