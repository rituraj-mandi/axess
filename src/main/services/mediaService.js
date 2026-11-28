const { spawn } = require('child_process');

const PS_MEDIA_SCRIPT = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]

function Await-Async($WinRtTask, $ResultType) {
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
  })[0]
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$mgr = Await-Async ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

function Get-State {
  $s = $mgr.GetCurrentSession()
  if (-not $s) {
    return @{ active = $false } | ConvertTo-Json -Compress
  }
  $info = Await-Async ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $pb = $s.GetPlaybackInfo()
  $status = if ($pb) { $pb.PlaybackStatus.ToString() } else { "Closed" }
  $thumbB64 = $null
  try {
    if ($info.Thumbnail) {
      $stream = Await-Async ($info.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
      $size = [uint32]$stream.Size
      if ($size -gt 0 -and $size -lt 524288) {
        $reader = [Windows.Storage.Streams.DataReader]::new($stream)
        $bytes = New-Object byte[] $size
        $loadOp = $reader.LoadAsync($size)
        $asTaskLoad = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
          $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
        })[0].MakeGenericMethod([uint32])
        $asTaskLoad.Invoke($null, @($loadOp)).Wait(-1) | Out-Null
        $reader.ReadBytes($bytes)
        $thumbB64 = [Convert]::ToBase64String($bytes)
        $reader.Dispose()
      }
      $stream.Dispose()
    }
  } catch {}
  return @{
    active = $true
    title = [string]$info.Title
    artist = [string]$info.Artist
    album = [string]$info.AlbumTitle
    app = [string]$s.SourceAppUserModelId
    playing = ($status -eq "Playing")
    status = $status
    thumbnail = $thumbB64
  } | ConvertTo-Json -Compress
}

while ($true) {
  try {
    Write-Output (Get-State)
  } catch {
    Write-Output '{"active":false}'
  }
  if ([Console]::KeyAvailable -or $false) {}
  Start-Sleep -Milliseconds 1500
}
`;

class MediaService {
  constructor() {
    this.proc = null;
    this.latest = {
      active: false,
      title: '',
      artist: '',
      album: '',
      app: '',
      playing: false,
      status: 'Closed',
      thumbnail: null,
    };
    this._listeners = new Set();
  }

  start() {
    if (this.proc) return;
    const encoded = Buffer.from(PS_MEDIA_SCRIPT, 'utf16le').toString('base64');
    this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });

    let buffer = '';
    this.proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          this.latest = {
            active: !!parsed.active,
            title: parsed.title || '',
            artist: parsed.artist || '',
            album: parsed.album || '',
            app: parsed.app || '',
            playing: !!parsed.playing,
            status: parsed.status || 'Closed',
            thumbnail: parsed.thumbnail ? `data:image/png;base64,${parsed.thumbnail}` : null,
          };
          for (const cb of this._listeners) cb(this.latest);
        } catch {
          // Ignore partial JSON
        }
      }
    });

    this.proc.on('exit', () => {
      this.proc = null;
    });
  }

  control(action) {
    // Send media key or GSMTC action via lightweight PowerShell one-shot
    const psCmd = {
      playpause: `Add-Type -AssemblyName System.Runtime.WindowsRuntime; $null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]; $t=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0].MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null,@([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync())); $t.Wait(-1); $s=$t.Result.GetCurrentSession(); if($s){$null=$s.TryTogglePlayPauseAsync()}`,
      next: `Add-Type -AssemblyName System.Runtime.WindowsRuntime; $null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]; $t=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0].MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null,@([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync())); $t.Wait(-1); $s=$t.Result.GetCurrentSession(); if($s){$null=$s.TrySkipNextAsync()}`,
      prev: `Add-Type -AssemblyName System.Runtime.WindowsRuntime; $null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]; $t=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0].MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null,@([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync())); $t.Wait(-1); $s=$t.Result.GetCurrentSession(); if($s){$null=$s.TrySkipPreviousAsync()}`,
    }[action];

    if (!psCmd) return;
    const encoded = Buffer.from(psCmd, 'utf16le').toString('base64');
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: 'ignore',
    });
  }

  onUpdate(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  stop() {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

module.exports = MediaService;
