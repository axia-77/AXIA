<#
  TATU - Sonda de monitoramento da Axia (LYNX)
  -------------------------------------------------------------------------------------------
  Roda a cada 2 minutos (Agendador de Tarefas, conta SYSTEM). Em cada rodada:
    1) pede ao coletor a lista de alvos desta loja (sonda_config) - guarda em cache local;
    2) testa todos os alvos em paralelo: PING, porta TCP ou HTTP(S);
    3) envia os resultados (sonda_resultados). O coletor grava, e o robo da Axia leva para o APIS > LYNX.
  Compativel com Windows Server 2012 / 2012 R2 (PowerShell 3.0+ e .NET 4.5).
  Nao precisa de porta aberta: so faz conexoes de saida HTTPS.

  Uso manual (teste):  powershell -ExecutionPolicy Bypass -File "C:\ProgramData\Tatu\Tatu.ps1" -Verbose
#>
[CmdletBinding()]
param(
  [string]$Pasta = "$env:ProgramData\Tatu"
)

$ErrorActionPreference = 'Stop'
$VERSAO = 'Tatu 1.0.0'
$ArquivoConfig = Join-Path $Pasta 'tatu.json'
$ArquivoAlvos = Join-Path $Pasta 'alvos.json'
$ArquivoLog = Join-Path $Pasta 'tatu.log'
$MaxParalelo = 16
$TimeoutPingMs = 1000
$TimeoutTcpMs = 2000
$TimeoutHttpMs = 8000
$RenovarConfigMin = 30

# Google exige TLS 1.2 (o padrao do Server 2012 e TLS 1.0); equipamentos antigos ainda podem usar 1.0/1.1.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls
Add-Type -AssemblyName System.Security
# Equipamentos da rede (UniFi, NVR...) costumam ter certificado proprio: aceita nos testes HTTP,
# mas NUNCA nos enderecos do Google (coletor), para o token nao ir a um servidor falso.
if (-not ('TatuCertificado' -as [type])) {
  Add-Type -TypeDefinition @"
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
public static class TatuCertificado {
  public static bool Validar(object remetente, X509Certificate cert, X509Chain cadeia, SslPolicyErrors erros) {
    if (erros == SslPolicyErrors.None) return true;
    HttpWebRequest req = remetente as HttpWebRequest;
    if (req == null) return false;
    string h = req.RequestUri.Host.ToLowerInvariant();
    if (h.EndsWith("google.com") || h.EndsWith("googleusercontent.com") || h.EndsWith("googleapis.com")) return false;
    return true;
  }
  public static void Ligar() { ServicePointManager.ServerCertificateValidationCallback = new RemoteCertificateValidationCallback(Validar); }
}
"@
}
[TatuCertificado]::Ligar()

function Escrever-Log([string]$texto) {
  $linha = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $texto
  Write-Verbose $linha
  try {
    if ((Test-Path $ArquivoLog) -and (Get-Item $ArquivoLog).Length -gt 1MB) {
      Move-Item $ArquivoLog ($ArquivoLog + '.1') -Force
    }
    Add-Content -Path $ArquivoLog -Value $linha -Encoding UTF8
  } catch { }
}

function Ler-Config {
  if (-not (Test-Path $ArquivoConfig)) { throw "Configuracao nao encontrada em $ArquivoConfig. Rode o Instalar-Tatu.ps1." }
  $c = Get-Content $ArquivoConfig -Raw -Encoding UTF8 | ConvertFrom-Json
  $protegido = [Convert]::FromBase64String($c.tokenProtegido)
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect($protegido, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  return [pscustomobject]@{ endpoint = $c.endpoint; sondaId = $c.sondaId; token = [Text.Encoding]::UTF8.GetString($bytes) }
}

function Ip-Local {
  try {
    $ip = [Net.Dns]::GetHostAddresses([Net.Dns]::GetHostName()) |
      Where-Object { $_.AddressFamily -eq 'InterNetwork' -and -not $_.ToString().StartsWith('169.254') -and $_.ToString() -ne '127.0.0.1' } |
      Select-Object -First 1
    if ($ip) { return $ip.ToString() }
  } catch { }
  return ''
}

# POST no Web App do Apps Script. Ele responde 302 para outro endereco, que deve ser lido com GET.
function Enviar([string]$url, [hashtable]$corpo) {
  $json = $corpo | ConvertTo-Json -Depth 6 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $req = [Net.HttpWebRequest]::Create($url)
  $req.Method = 'POST'
  $req.ContentType = 'application/json; charset=utf-8'
  $req.AllowAutoRedirect = $false
  $req.Timeout = 60000
  $req.UserAgent = $VERSAO
  $req.ContentLength = $bytes.Length
  $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  $resp = $null
  try { $resp = $req.GetResponse() } catch [Net.WebException] { if ($_.Exception.Response) { $resp = $_.Exception.Response } else { throw } }
  $codigo = [int]$resp.StatusCode
  if ($codigo -ge 300 -and $codigo -lt 400) {
    $destino = $resp.Headers['Location']; $resp.Close()
    $req2 = [Net.HttpWebRequest]::Create($destino)
    $req2.Method = 'GET'; $req2.Timeout = 60000; $req2.UserAgent = $VERSAO
    $resp = $req2.GetResponse()
  }
  $leitor = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  $texto = $leitor.ReadToEnd(); $leitor.Close(); $resp.Close()
  try { return $texto | ConvertFrom-Json } catch { throw "Resposta inesperada do coletor: " + $texto.Substring(0, [Math]::Min(200, $texto.Length)) }
}

# Teste de um alvo (roda dentro de um runspace: so usa .NET).
$TestarAlvo = {
  param($a, $tPing, $tTcp, $tHttp)
  $r = @{ id = [string]$a.id; ok = $false; lat = $null; perda = 0; det = '' }
  try {
    $metodo = ([string]$a.m).ToUpper()
    if ($metodo -eq 'TCP') {
      $cli = New-Object Net.Sockets.TcpClient
      $sw = [Diagnostics.Stopwatch]::StartNew()
      $ar = $cli.BeginConnect([string]$a.h, [int]$a.p, $null, $null)
      if ($ar.AsyncWaitHandle.WaitOne($tTcp) -and $cli.Connected) {
        $cli.EndConnect($ar); $r.ok = $true; $r.lat = [int]$sw.ElapsedMilliseconds
      } else { $r.det = 'Porta ' + $a.p + ' sem resposta' ; $r.perda = 100 }
      $cli.Close()
    }
    elseif ($metodo -eq 'HTTP') {
      $req = [Net.HttpWebRequest]::Create([string]$a.h)
      $req.Method = 'GET'; $req.Timeout = $tHttp; $req.AllowAutoRedirect = $true; $req.UserAgent = 'Tatu'
      $sw = [Diagnostics.Stopwatch]::StartNew()
      $resp = $null
      try { $resp = $req.GetResponse() } catch [Net.WebException] { if ($_.Exception.Response) { $resp = $_.Exception.Response } else { throw } }
      $cod = [int]$resp.StatusCode; $resp.Close()
      $r.lat = [int]$sw.ElapsedMilliseconds
      if ($cod -lt 500) { $r.ok = $true } else { $r.det = 'HTTP ' + $cod; $r.perda = 100 }
    }
    else {
      $ping = New-Object Net.NetworkInformation.Ping
      $oks = @(); $falhas = 0
      for ($i = 0; $i -lt 3; $i++) {
        try {
          $p = $ping.Send([string]$a.h, $tPing)
          if ($p.Status -eq 'Success') { $oks += [int]$p.RoundtripTime } else { $falhas++ }
        } catch { $falhas++ }
      }
      $r.perda = [int][Math]::Round($falhas / 3 * 100)
      if ($oks.Count -gt 0) { $r.ok = $true; $r.lat = [int][Math]::Round(($oks | Measure-Object -Average).Average) }
      else { $r.det = 'Sem resposta ao ping' }
    }
  } catch {
    $r.ok = $false; $r.perda = 100
    $r.det = ($_.Exception.Message -replace '\s+', ' ')
    if ($r.det.Length -gt 120) { $r.det = $r.det.Substring(0, 120) }
  }
  return $r
}

function Testar-Todos($alvos) {
  $pool = [RunspaceFactory]::CreateRunspacePool(1, $MaxParalelo)
  $pool.Open()
  $tarefas = @()
  foreach ($a in $alvos) {
    $ps = [PowerShell]::Create()
    $ps.RunspacePool = $pool
    [void]$ps.AddScript($TestarAlvo).AddArgument($a).AddArgument($TimeoutPingMs).AddArgument($TimeoutTcpMs).AddArgument($TimeoutHttpMs)
    $tarefas += [pscustomobject]@{ ps = $ps; h = $ps.BeginInvoke() }
  }
  $res = @()
  foreach ($t in $tarefas) {
    try { $res += $t.ps.EndInvoke($t.h) } catch { }
    $t.ps.Dispose()
  }
  $pool.Close(); $pool.Dispose()
  return $res
}

function Obter-Alvos($cfg, $base, [bool]$forcar) {
  $cache = $null
  if (Test-Path $ArquivoAlvos) { try { $cache = Get-Content $ArquivoAlvos -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $cache = $null } }
  $velho = (-not $cache) -or $forcar -or ((Get-Item $ArquivoAlvos).LastWriteTime -lt (Get-Date).AddMinutes(-$RenovarConfigMin))
  if (-not $velho) { return $cache }
  $c = Enviar $cfg.endpoint ($base + @{ tipo = 'sonda_config' })
  if (-not $c.sucesso) { if ($cache) { Escrever-Log ('Config recusada (' + $c.erro + '); usando a lista guardada.'); return $cache } throw ('Coletor recusou: ' + $c.erro) }
  $c | ConvertTo-Json -Depth 6 | Set-Content -Path $ArquivoAlvos -Encoding UTF8
  Escrever-Log ('Lista de alvos atualizada: loja ' + $c.loja + ', ' + @($c.alvos).Count + ' alvos (versao ' + $c.versao + ').')
  return $c
}

# ------------------------------- rodada -------------------------------
try {
  $inicio = Get-Date
  $cfg = Ler-Config
  $base = @{ schema = 1; token = $cfg.token; sondaId = $cfg.sondaId; hostname = $env:COMPUTERNAME; ipLocal = (Ip-Local); versao = $VERSAO }
  $conf = Obter-Alvos $cfg $base $false
  $alvos = @($conf.alvos)
  if ($alvos.Count -eq 0) { Escrever-Log ('Nenhum alvo para a loja ' + $conf.loja + '. Cadastre no APIS > LYNX > Alvos.'); }
  $resultados = if ($alvos.Count) { @(Testar-Todos $alvos) } else { @() }
  $duracao = [int]((Get-Date) - $inicio).TotalSeconds
  $lista = @($resultados | ForEach-Object { @{ id = $_.id; ok = [bool]$_.ok; lat = $_.lat; perda = $_.perda; det = $_.det } })
  $r = Enviar $cfg.endpoint ($base + @{ tipo = 'sonda_resultados'; duracaoSeg = $duracao; resultados = $lista })
  if (-not $r.sucesso) { throw ('Coletor recusou os resultados: ' + $r.erro) }
  $fora = @($resultados | Where-Object { -not $_.ok }).Count
  Escrever-Log ("OK: $($lista.Count) alvos testados em ${duracao}s, $fora sem resposta" + $(if ($r.ignorado) { ' (envio ignorado: muito frequente)' } else { '' }))
  # A lista mudou no APIS: busca a nova ja na proxima rodada.
  if ($r.versaoAlvos -and $conf.versao -and $r.versaoAlvos -ne $conf.versao) { Remove-Item $ArquivoAlvos -Force -ErrorAction SilentlyContinue }
  exit 0
} catch {
  Escrever-Log ('ERRO: ' + $_.Exception.Message)
  exit 1
}
