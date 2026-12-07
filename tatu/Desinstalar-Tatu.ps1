<#
  TATU - remove a sonda desta máquina (tarefa agendada e pasta C:\ProgramData\Tatu).
  Rode em um PowerShell aberto como Administrador:
    powershell -ExecutionPolicy Bypass -File .\Desinstalar-Tatu.ps1
  A sonda some do APIS > LYNX como "sem contato"; os alvos continuam cadastrados.
#>
param([string]$Pasta = "$env:ProgramData\Tatu")
$ErrorActionPreference = 'Continue'
Unregister-ScheduledTask -TaskName 'Axia Tatu' -Confirm:$false -ErrorAction SilentlyContinue
if (Test-Path $Pasta) { Remove-Item $Pasta -Recurse -Force }
Write-Host '  Tatu removido desta máquina.' -ForegroundColor Green
