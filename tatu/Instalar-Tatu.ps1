<#
  TATU - instalador da sonda de monitoramento da Axia (LYNX)
  -------------------------------------------------------------------------------------------
  Rode no servidor ou PC da loja, em um PowerShell aberto como Administrador:

    powershell -ExecutionPolicy Bypass -File .\Instalar-Tatu.ps1 -Token "lnx_..."

  - Token: token da loja, gerado no APIS > LYNX > Configuração > Sondas Tatu (começa com lnx_).
    Na Valpemec, que ainda usa o SigaTI, o token sgt_ (SigaTI > Agentes > Tokens) também funciona.
  - Endpoint (opcional): o endereço certo é escolhido pelo tipo de token. O token fica guardado cifrado
    nesta máquina (DPAPI do Windows); só esta máquina consegue ler.
  O instalador copia o Tatu para C:\ProgramData\Tatu, cria a tarefa "Axia Tatu" (a cada 2 minutos, conta SYSTEM)
  e faz uma primeira rodada de teste.
  Para trocar o token ou o endereço, rode de novo. Para remover: Desinstalar-Tatu.ps1.
#>
param(
  [string]$Endpoint = '',
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$Pasta = "$env:ProgramData\Tatu"
)
$ErrorActionPreference = 'Stop'
$NomeTarefa = 'Axia Tatu'

function Passo([string]$t) { Write-Host ('  > ' + $t) -ForegroundColor Cyan }

Write-Host ''
Write-Host '  TATU - sonda de monitoramento Axia (LYNX)' -ForegroundColor Yellow
Write-Host ''

# 1) Pré-requisitos
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como Administrador (botão direito > Executar como administrador).' }
if ($PSVersionTable.PSVersion.Major -lt 3) { throw 'É preciso o PowerShell 3.0 ou mais novo (Windows Server 2012 já vem com ele).' }
$net = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -ErrorAction SilentlyContinue).Release
if (-not $net -or $net -lt 378389) { throw 'É preciso o .NET Framework 4.5 ou mais novo (para TLS 1.2).' }
# Endereço padrão: tokens lnx_ (APIS) vão para o coletor da Axia; tokens sgt_ (SigaTI da Valpemec) para o SigaTI_Coletor.
if (-not $Endpoint) {
  $Endpoint = if ($Token.StartsWith('lnx_')) { 'https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec' } else { 'https://script.google.com/macros/s/AKfycbyxJsTBHBrbN69I_vA6SyKbUUJFX72kZ_FDs4QiJqZVvRnDQNgeWlR0E5dhLHC0cl5PUA/exec' }
}
if ($Endpoint -notmatch '^https://script\.google\.com/macros/s/[A-Za-z0-9_\-]+/exec$') { throw 'Endpoint inválido. Use o endereço do SigaTI_Coletor que termina em /exec.' }
if ($Token -notmatch '^(sgt|lnx)_[A-Za-z0-9_\-]{20,100}$') { throw 'Token inválido. Gere no APIS > LYNX > Configuração (começa com lnx_) ou, na Valpemec, no SigaTI (sgt_).' }

# 2) Pasta e arquivos
Passo "Copiando para $Pasta"
New-Item -ItemType Directory -Path $Pasta -Force | Out-Null
$origem = Split-Path -Parent $MyInvocation.MyCommand.Path
Copy-Item (Join-Path $origem 'Tatu.ps1') (Join-Path $Pasta 'Tatu.ps1') -Force
if (Test-Path (Join-Path $origem 'tatu.ico')) { Copy-Item (Join-Path $origem 'tatu.ico') (Join-Path $Pasta 'tatu.ico') -Force }
# Só administradores e SYSTEM mexem na pasta (o token está nela, cifrado).
& icacls.exe $Pasta /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null

# 3) Configuração (token cifrado com a chave da máquina)
Add-Type -AssemblyName System.Security
$arqCfg = Join-Path $Pasta 'tatu.json'
$sondaId = $null
if (Test-Path $arqCfg) { try { $sondaId = (Get-Content $arqCfg -Raw -Encoding UTF8 | ConvertFrom-Json).sondaId } catch { } }
if (-not $sondaId) {
  $host2 = ($env:COMPUTERNAME.ToUpper() -replace '[^A-Z0-9\-]', '-')
  if ($host2.Length -gt 30) { $host2 = $host2.Substring(0, 30) }
  $sufixo = -join ((48..57) + (65..90) | Get-Random -Count 6 | ForEach-Object { [char]$_ })
  $sondaId = 'SD-TATU-' + $host2 + '-' + $sufixo
}
$protegido = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($Token), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
@{ endpoint = $Endpoint; sondaId = $sondaId; tokenProtegido = [Convert]::ToBase64String($protegido); instaladoEm = (Get-Date).ToString('s') } |
  ConvertTo-Json | Set-Content -Path $arqCfg -Encoding UTF8
Remove-Item (Join-Path $Pasta 'alvos.json') -Force -ErrorAction SilentlyContinue
Passo "Sonda: $sondaId"

# 4) Tarefa agendada (a cada 2 min, SYSTEM, sem janela)
Passo "Criando a tarefa agendada '$NomeTarefa'"
$script = Join-Path $Pasta 'Tatu.ps1'
$acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $script + '"') -WorkingDirectory $Pasta
$gatilho = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2) -RepetitionDuration (New-TimeSpan -Days 3650)
$quem = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Principal $quem -Settings $ajustes -Description 'Sonda de monitoramento Axia (LYNX). Testa os alvos da loja a cada 2 minutos.' -Force | Out-Null

# 5) Primeira rodada
Passo 'Primeira rodada de teste (pode levar até 1 minuto)'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Pasta 'Tatu.ps1')
$ultima = Get-Content (Join-Path $Pasta 'tatu.log') -Tail 3 -ErrorAction SilentlyContinue
Write-Host ''
$ultima | ForEach-Object { Write-Host ('    ' + $_) }
Write-Host ''
if ($LASTEXITCODE -eq 0) {
  Write-Host '  Tatu instalado. Em até 5 minutos a sonda aparece no APIS > LYNX > Painel.' -ForegroundColor Green
} else {
  Write-Host '  A tarefa foi criada, mas a primeira rodada falhou. Veja o erro acima e o log em ' $Pasta -ForegroundColor Red
}
Write-Host ''
