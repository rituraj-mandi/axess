const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.aac', '.opus', '.wma']);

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
  $tl = $s.GetTimelineProperties()
  $posSec = if ($tl) { [math]::Round([double]$tl.Position.TotalSeconds, 1) } else { 0 }
  $durSec = if ($tl) { [math]::Round([double]$tl.EndTime.TotalSeconds, 1) } else { 0 }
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
    positionSec = $posSec
    durationSec = $durSec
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
            positionSec: Number(parsed.positionSec) || 0,
            durationSec: Number(parsed.durationSec) || 0,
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

  _extractTrackThumbnail(filePath) {
    try {
      const ext = path.extname(filePath).toLowerCase();
      const fd = fs.openSync(filePath, 'r');
      const probe = Buffer.alloc(524288);
      const bytesRead = fs.readSync(fd, probe, 0, probe.length, 0);
      fs.closeSync(fd);
      const buf = probe.subarray(0, bytesRead);

      if (ext === '.mp3' && buf.length > 16 && buf.toString('ascii', 0, 3) === 'ID3') {
        const major = buf[3];
        let offset = 10;
        const apicIdx = buf.indexOf(Buffer.from('APIC'), offset);
        if (apicIdx !== -1 && apicIdx + 14 < buf.length) {
          const rawSize = buf.readUInt32BE(apicIdx + 4);
          const frameEnd = Math.min(buf.length, apicIdx + 10 + (major >= 4
            ? ((rawSize & 0x7f000000) >> 3) | ((rawSize & 0x7f0000) >> 2) | ((rawSize & 0x7f00) >> 1) | (rawSize & 0x7f)
            : rawSize));
          let p = apicIdx + 10;
          const encoding = buf[p++];
          const mimeEnd = buf.indexOf(0, p);
          if (mimeEnd !== -1 && mimeEnd < frameEnd) {
            const mimeRaw = buf.toString('ascii', p, mimeEnd) || 'image/jpeg';
            const mime = mimeRaw.includes('/') ? mimeRaw : `image/${mimeRaw}`;
            p = mimeEnd + 2; // skip null + picture type byte
            if (encoding === 1 || encoding === 2) {
              while (p + 1 < frameEnd && !(buf[p] === 0 && buf[p + 1] === 0)) p += 2;
              p += 2;
            } else {
              const descEnd = buf.indexOf(0, p);
              p = descEnd !== -1 ? descEnd + 1 : frameEnd;
            }
            if (p < frameEnd) {
              const img = buf.subarray(p, frameEnd);
              if (img.length > 32) return `data:${mime};base64,${img.toString('base64')}`;
            }
          }
        }
      } else if (ext === '.flac' && buf.length > 16 && buf.toString('ascii', 0, 4) === 'fLaC') {
        let pos = 4;
        while (pos + 4 <= buf.length) {
          const header = buf[pos];
          const isLast = (header & 0x80) !== 0;
          const blockType = header & 0x7f;
          const blockLen = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
          pos += 4;
          if (blockType === 6 && pos + 32 <= buf.length) {
            const end = Math.min(buf.length, pos + blockLen);
            let p = pos + 4;
            const mimeLen = buf.readUInt32BE(p); p += 4;
            const mime = buf.toString('ascii', p, Math.min(end, p + mimeLen)) || 'image/jpeg';
            p += mimeLen;
            const descLen = buf.readUInt32BE(p); p += 4 + descLen + 16;
            if (p + 4 <= end) {
              const imgLen = buf.readUInt32BE(p); p += 4;
              const img = buf.subarray(p, Math.min(end, p + imgLen));
              if (img.length > 32) return `data:${mime};base64,${img.toString('base64')}`;
            }
          }
          pos += blockLen;
          if (isLast) break;
        }
      }

      const dir = path.dirname(filePath);
      const base = path.basename(filePath, ext);
      const coverNames = [`${base}.jpg`, `${base}.jpeg`, `${base}.png`, 'cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'album.jpg', 'album.png', 'front.jpg', 'front.png'];
      for (const name of coverNames) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) {
          const st = fs.statSync(candidate);
          if (st.isFile() && st.size > 0 && st.size <= 524288) {
            const cExt = path.extname(name).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
            return `data:${cExt};base64,${fs.readFileSync(candidate).toString('base64')}`;
          }
        }
      }
    } catch {
      // Ignore malformed tag/cover art
    }
    return null;
  }

  listLocalTracks(musicDir) {
    if (!musicDir || !fs.existsSync(musicDir)) return [];
    const results = [];
    const walk = (dir, depth = 0) => {
      if (results.length >= 500 || depth > 4) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= 500) break;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
          const title = path.basename(entry.name, path.extname(entry.name));
          results.push({
            path: full,
            url: pathToFileURL(full).href,
            title,
            fileName: entry.name,
            thumbnail: this._extractTrackThumbnail(full),
          });
        }
      }
    };
    walk(musicDir, 0);
    results.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
    return results;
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
