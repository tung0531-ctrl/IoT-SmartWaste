# Tạo hoặc đổi mật khẩu tài khoản MQTT. Ví dụ: .\add-user.ps1 BIN-01 matkhau123
# Tên tài khoản của thùng phải trùng mã thùng trên web. Chạy xong thì khởi động lại broker.
param([Parameter(Mandatory)][string]$User, [Parameter(Mandatory)][string]$Password)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$tool = 'C:\Program Files\mosquitto\mosquitto_passwd.exe'
if (Test-Path passwd) { & $tool -b passwd $User $Password } else { & $tool -c -b passwd $User $Password }
if ($LASTEXITCODE -ne 0) { throw "mosquitto_passwd lỗi ($LASTEXITCODE)" }
Write-Host "Đã lưu tài khoản $User. Khởi động lại broker để áp dụng."
