$appRoot = Split-Path -Parent $PSScriptRoot
$electronExe = Join-Path $appRoot "node_modules\electron\dist\electron.exe"
$vbsPath = Join-Path $appRoot "scripts\launch-axess.vbs"

$vbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$electronExe"" ""$appRoot""", 0, False
"@
Set-Content -Path $vbsPath -Value $vbsContent -Encoding ASCII

$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
Set-ItemProperty -Path $regPath -Name "axess" -Value "wscript.exe `"$vbsPath`""
Write-Host "Registered axess to run on Windows startup: $vbsPath"
