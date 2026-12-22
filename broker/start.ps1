# Chạy Mosquitto với cấu hình của dự án (giữ cửa sổ này mở)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (!(Test-Path passwd)) { throw 'Chưa có file passwd. Chạy .\add-user.ps1 backend <mật khẩu> trước.' }
New-Item -ItemType Directory -Force data | Out-Null
& 'C:\Program Files\mosquitto\mosquitto.exe' -c mosquitto.conf -v
