# Installs the app like someone who downloaded it, opens it, looks at it, closes it, and removes it again.
param([string]$Setup, [string]$Picture = "windows.png")
$ErrorActionPreference = 'Stop'
$p = Start-Process $Setup '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=desktop' -PassThru -Wait
if ($p.ExitCode) { throw "The installer ended with $($p.ExitCode)" }
$at = "$env:LOCALAPPDATA\Programs\Open Model Chat"
$link = "$([Environment]::GetFolderPath('Programs'))\Open Model Chat.lnk"
if (-not (Test-Path $link) -or -not (Test-Path "$([Environment]::GetFolderPath('Desktop'))\Open Model Chat.lnk")) { throw 'No icon in the Start menu or on the desktop' }
& "$at\python\python.exe" -I -B -X utf8 "$at\app\launcher.py" --self-test
if ($LASTEXITCODE) { throw 'The self-test failed' }

function Answers { try { (Invoke-RestMethod http://127.0.0.1:18765/api/app -TimeoutSec 3).app -eq 'open-model-chat' } catch { $false } }
function Until($what, $seconds) { for ($i = 0; $i -lt $seconds * 2; $i++) { if (& $what) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
Start-Process $link
if (-not (Until { Answers } 60)) { throw 'It did not open from the Start menu' }
$window = { Get-Process msedge, chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Open Model Chat*' } | Select-Object -First 1 }
if (-not (Until { & $window } 60)) { throw 'No window appeared' }
Start-Sleep 12
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save("$PWD\$Picture")
$w = & $window; Write-Host "Window: $($w.ProcessName), '$($w.MainWindowTitle)'"
$null = $w.CloseMainWindow()
if (-not (Until { -not (Answers) } 60)) { throw 'It kept running after its window was closed' }
Write-Host 'Closing the window stopped it'
Start-Process $link
if (-not (Until { Answers } 60)) { throw 'It did not open a second time' }
$p = Start-Process "$at\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru -Wait
if (-not (Until { -not (Answers) } 30)) { throw 'Removing it left it running' }
if (-not (Until { -not (Test-Path "$at\app\app.py") } 30)) { throw 'Removing it left files behind' }
Write-Host 'Removed while it was open: fine'
