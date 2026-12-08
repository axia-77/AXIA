<#
  TATU - Sonda de monitoramento da Axia (LYNX)
  -------------------------------------------------------------------------------------------
  Roda a cada 2 minutos (Agendador de Tarefas, conta SYSTEM). Em cada rodada:
    1) pede ao coletor a lista de alvos desta loja (sonda_config) - guarda em cache local;
    2) testa todos os alvos em paralelo: PING, porta TCP ou HTTP(S);
    3) le os recursos desta maquina (discos, memoria RAM, CPU);
    4) envia tudo (sonda_resultados). O coletor grava, e o robo da Axia leva para o APIS > LYNX.
    5) se o APIS pediu um teste de velocidade da internet, faz o teste e envia (sonda_velocidade);
    6) se a Axia publicou uma versao nova do Tatu, baixa, confere a assinatura (SHA-256) e se atualiza.
  Compativel com Windows Server 2012 / 2012 R2 (PowerShell 3.0+ e .NET 4.5).
  Nao precisa de porta aberta: so faz conexoes de saida HTTPS.

  Uso manual (teste):  powershell -ExecutionPolicy Bypass -File "C:\ProgramData\Tatu\Tatu.ps1" -Verbose
  Teste de velocidade manual (so mostra, nao envia):
    powershell -ExecutionPolicy Bypass -File "C:\ProgramData\Tatu\Tatu.ps1" -SoVelocidade -Verbose
#>
[CmdletBinding()]
param(
  [string]$Pasta = "$env:ProgramData\Tatu",
  [switch]$SoVelocidade
)

$ErrorActionPreference = 'Stop'
$VERSAO = 'Tatu 1.1.2'
$ArquivoConfig = Join-Path $Pasta 'tatu.json'
$ArquivoAlvos = Join-Path $Pasta 'alvos.json'
$ArquivoLog = Join-Path $Pasta 'tatu.log'
$MaxParalelo = 16
$TimeoutPingMs = 1000
$TimeoutTcpMs = 2000
$TimeoutHttpMs = 8000
$RenovarConfigMin = 30
# Teste de velocidade: servidores da Cloudflare (rede mundial, com ponto no Brasil).
$VelBase = 'https://speed.cloudflare.com'
$VelSegundos = 10
$VelConexoes = 4
# Atualizacao automatica: so aceita arquivo do site da Axia e com o SHA-256 informado pelo coletor.
$AtualizarDe = 'https://www.axiasuporte.com.br/tatu/'

# Google exige TLS 1.2 (o padrao do Server 2012 e TLS 1.0); equipamentos antigos ainda podem usar 1.0/1.1.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls
[Net.ServicePointManager]::DefaultConnectionLimit = 64
[Net.ServicePointManager]::Expect100Continue = $false
Add-Type -AssemblyName System.Security
# Equipamentos da rede (UniFi, NVR...) costumam ter certificado proprio: aceita nos testes HTTP,
# mas NUNCA nos enderecos do Google (coletor), da Axia (atualizacao) e do teste de velocidade.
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
    if (h.EndsWith("axiasuporte.com.br") || h.EndsWith("cloudflare.com")) return false;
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

# ------------------------------- recursos desta maquina -------------------------------
function Ler-Recursos {
  $r = @{}
  try {
    $os = Get-WmiObject Win32_OperatingSystem
    $r.ramTotalMB = [int]([double]$os.TotalVisibleMemorySize / 1024)
    $r.ramLivreMB = [int]([double]$os.FreePhysicalMemory / 1024)
    $r.ligadoH = [int]((Get-Date) - $os.ConvertToDateTime($os.LastBootUpTime)).TotalHours
    $r.so = [string]$os.Caption
  } catch { }
  try { $r.cpu = [int](@(Get-WmiObject Win32_Processor) | Measure-Object -Property LoadPercentage -Average).Average } catch { }
  try {
    $r.discos = @(Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
      @{ u = [string]$_.DeviceID; rot = [string]$_.VolumeName; totalGB = [Math]::Round([double]$_.Size / 1GB, 1); livreGB = [Math]::Round([double]$_.FreeSpace / 1GB, 1) }
    })
  } catch { }
  return $r
}

# ------------------------------- teste de velocidade -------------------------------
# Cada conexao baixa (ou envia) blocos ate o tempo acabar; devolve o total de bytes.
$BaixarBloco = {
  param($base, $ateTicks, $tam)
  $total = [long]0; $erro = ''
  $buf = New-Object byte[] 65536
  while ([DateTime]::UtcNow.Ticks -lt $ateTicks) {
    $req = [Net.HttpWebRequest]::Create($base + '/__down?bytes=' + $tam)
    $req.Timeout = 15000; $req.ReadWriteTimeout = 15000; $req.UserAgent = 'Mozilla/5.0 (Windows NT 6.3) Tatu'; $req.Referer = $base + '/'
    try {
      $resp = $req.GetResponse(); $s = $resp.GetResponseStream()
      while (($n = $s.Read($buf, 0, $buf.Length)) -gt 0) {
        $total += $n
        if ([DateTime]::UtcNow.Ticks -ge $ateTicks) { break }
      }
      $req.Abort(); $resp.Close()
    } catch {
      if (-not $erro) { $erro = ($_.Exception.Message -replace '\s+', ' ') }
      try { $req.Abort() } catch { }
      # Servidor recusou o bloco grande: tenta blocos menores
      if ($tam -gt 2000000) { $tam = [int]($tam / 4) }
      Start-Sleep -Milliseconds 300
    }
  }
  return @{ bytes = $total; erro = $erro }
}
$EnviarBloco = {
  param($base, $ateTicks, $tam)
  $total = [long]0; $erro = ''
  $dados = New-Object byte[] 65536
  (New-Object Random).NextBytes($dados)
  while ([DateTime]::UtcNow.Ticks -lt $ateTicks) {
    $req = [Net.HttpWebRequest]::Create($base + '/__up')
    $req.Method = 'POST'; $req.ContentType = 'application/octet-stream'; $req.ContentLength = $tam
    $req.AllowWriteStreamBuffering = $false; $req.SendChunked = $false
    $req.Timeout = 15000; $req.ReadWriteTimeout = 15000; $req.UserAgent = 'Tatu'
    try {
      $s = $req.GetRequestStream(); $falta = [long]$tam; $cortou = $false
      while ($falta -gt 0) {
        $n = [int][Math]::Min($falta, $dados.Length)
        $s.Write($dados, 0, $n); $falta -= $n; $total += $n
        if ([DateTime]::UtcNow.Ticks -ge $ateTicks) { $cortou = $true; break }
      }
      if ($cortou) { $req.Abort() } else { $s.Close(); $resp = $req.GetResponse(); $resp.Close() }
    } catch { if (-not $erro) { $erro = ($_.Exception.Message -replace '\s+', ' ') }; try { $req.Abort() } catch { }; Start-Sleep -Milliseconds 200 }
  }
  return @{ bytes = $total; erro = $erro }
}

function Medir-Fluxo($bloco, [int]$tam) {
  $pool = [RunspaceFactory]::CreateRunspacePool(1, $VelConexoes)
  $pool.Open()
  $ate = [DateTime]::UtcNow.AddSeconds($VelSegundos).Ticks
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $tarefas = @()
  for ($i = 0; $i -lt $VelConexoes; $i++) {
    $ps = [PowerShell]::Create(); $ps.RunspacePool = $pool
    [void]$ps.AddScript($bloco).AddArgument($VelBase).AddArgument($ate).AddArgument($tam)
    $tarefas += [pscustomobject]@{ ps = $ps; h = $ps.BeginInvoke() }
  }
  $bytes = [long]0; $erro = ''
  foreach ($t in $tarefas) {
    try { foreach ($x in $t.ps.EndInvoke($t.h)) { $bytes += [long]$x.bytes; if (-not $erro -and $x.erro) { $erro = [string]$x.erro } } } catch { if (-not $erro) { $erro = $_.Exception.Message } }
    $t.ps.Dispose()
  }
  $seg = [Math]::Max(1, $sw.Elapsed.TotalSeconds)
  $pool.Close(); $pool.Dispose()
  return @{ mbps = [Math]::Round($bytes * 8 / $seg / 1000000, 1); erro = $erro }
}

function Testar-Velocidade($alvos) {
  $inicio = Get-Date
  $r = @{ ok = $false; down = $null; up = $null; ping = $null; jitter = $null; perda = $null; ip = ''; operadora = ''; cidade = ''; ponto = ''; link = ''; erro = '' }
  try {
    # Quem somos na internet (IP publico e operadora). 1.1.1: se o /meta falhar, usa o /cdn-cgi/trace (texto simples).
    try {
      $req = [Net.HttpWebRequest]::Create($VelBase + '/meta'); $req.Timeout = 10000; $req.UserAgent = 'Mozilla/5.0 (Windows NT 6.3) Tatu'
      $req.Referer = $VelBase + '/'
      $resp = $req.GetResponse(); $leitor = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
      $meta = $leitor.ReadToEnd() | ConvertFrom-Json; $leitor.Close(); $resp.Close()
      $r.ip = [string]$meta.clientIp; $r.operadora = [string]$meta.asOrganization; $r.cidade = [string]$meta.city
      $r.ponto = if ($meta.colo -is [string]) { [string]$meta.colo } elseif ($meta.colo -and $meta.colo.iata) { [string]$meta.colo.iata } else { '' }
    } catch { Escrever-Log ('Velocidade: /meta falhou (' + $_.Exception.Message + '); tentando /cdn-cgi/trace.') }
    if (-not $r.ip) {
      try {
        $req = [Net.HttpWebRequest]::Create($VelBase + '/cdn-cgi/trace'); $req.Timeout = 10000; $req.UserAgent = 'Mozilla/5.0 (Windows NT 6.3) Tatu'
        $resp = $req.GetResponse(); $leitor = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
        $texto = $leitor.ReadToEnd(); $leitor.Close(); $resp.Close()
        foreach ($l in ($texto -split "`n")) {
          if ($l -match '^ip=(.+)$') { $r.ip = $Matches[1].Trim() }
          elseif ($l -match '^colo=(.+)$' -and -not $r.ponto) { $r.ponto = $Matches[1].Trim() }
        }
      } catch { Escrever-Log ('Velocidade: /cdn-cgi/trace falhou (' + $_.Exception.Message + ').') }
    }
    # Qual dos links cadastrados (categoria Links de internet) tem esse IP
    if ($r.ip) {
      foreach ($a in @($alvos)) {
        $h = [string]$a.h
        if (-not $h) { continue }
        if ($h -eq $r.ip) { $r.link = [string]$a.n; break }
        if ($h -match '[A-Za-z]' -and $h -notmatch '^https?:') {
          try { if (@([Net.Dns]::GetHostAddresses($h) | ForEach-Object { $_.ToString() }) -contains $r.ip) { $r.link = [string]$a.n; break } } catch { }
        }
      }
    }
    # Latencia, variacao (jitter) e perda: 20 pings para 1.1.1.1
    $ping = New-Object Net.NetworkInformation.Ping
    $tempos = @(); $falhas = 0
    for ($i = 0; $i -lt 20; $i++) {
      try { $p = $ping.Send('1.1.1.1', 1500); if ($p.Status -eq 'Success') { $tempos += [int]$p.RoundtripTime } else { $falhas++ } } catch { $falhas++ }
      Start-Sleep -Milliseconds 100
    }
    $r.perda = [int][Math]::Round($falhas / 20 * 100)
    if ($tempos.Count) {
      $r.ping = [int](($tempos | Sort-Object)[[int][Math]::Floor($tempos.Count / 2)])
      if ($tempos.Count -gt 1) {
        $dif = 0; for ($i = 1; $i -lt $tempos.Count; $i++) { $dif += [Math]::Abs($tempos[$i] - $tempos[$i - 1]) }
        $r.jitter = [Math]::Round($dif / ($tempos.Count - 1), 1)
      }
    }
    $d = Medir-Fluxo $BaixarBloco 25000000
    $u = Medir-Fluxo $EnviarBloco 4000000
    $r.down = $d.mbps; $r.up = $u.mbps
    $r.ok = ($r.down -gt 0 -or $r.up -gt 0)
    $erros = @()
    if ($r.down -le 0) { $erros += 'download: ' + $(if ($d.erro) { $d.erro } else { 'sem dados recebidos' }) }
    if ($r.up -le 0) { $erros += 'upload: ' + $(if ($u.erro) { $u.erro } else { 'sem dados enviados' }) }
    if ($erros.Count) { $r.erro = ($erros -join ' | '); if ($r.erro.Length -gt 200) { $r.erro = $r.erro.Substring(0, 200) } }
    if (-not $r.ok -and -not $r.erro) { $r.erro = 'Nao foi possivel trafegar dados com ' + $VelBase + ' (firewall/proxy?).' }
  } catch {
    $r.erro = ($_.Exception.Message -replace '\s+', ' ')
    if ($r.erro.Length -gt 200) { $r.erro = $r.erro.Substring(0, 200) }
  }
  $r.duracaoSeg = [int]((Get-Date) - $inicio).TotalSeconds
  return $r
}

# ------------------------------- atualizacao automatica -------------------------------
function Atualizar-Tatu($info) {
  try {
    $url = [string]$info.url; $hash = ([string]$info.sha256).ToLower(); $nova = [string]$info.versao
    if (-not $url.StartsWith($AtualizarDe) -or $hash -notmatch '^[a-f0-9]{64}$') { Escrever-Log 'Atualizacao ignorada: endereco ou assinatura invalidos.'; return }
    $destino = $PSCommandPath
    if (-not $destino) { $destino = Join-Path $Pasta 'Tatu.ps1' }
    $req = [Net.HttpWebRequest]::Create($url + '?v=' + [uri]::EscapeDataString($nova)); $req.Timeout = 30000; $req.UserAgent = $VERSAO
    $resp = $req.GetResponse(); $ms = New-Object IO.MemoryStream; $resp.GetResponseStream().CopyTo($ms); $resp.Close()
    $bytes = $ms.ToArray()
    $sha = [Security.Cryptography.SHA256]::Create()
    $calc = -join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
    if ($calc -ne $hash) { Escrever-Log ('Atualizacao para ' + $nova + ' recusada: assinatura nao confere.'); return }
    $tmp = $destino + '.novo'
    [IO.File]::WriteAllBytes($tmp, $bytes)
    Copy-Item $destino ($destino + '.anterior') -Force
    Move-Item $tmp $destino -Force
    Escrever-Log ('Atualizado de ' + $VERSAO + ' para ' + $nova + '. Vale a partir da proxima rodada.')
  } catch { Escrever-Log ('Falha ao atualizar: ' + $_.Exception.Message) }
}

# ------------------------------- rodada -------------------------------
try {
  $inicio = Get-Date
  if ($SoVelocidade) {
    $v = Testar-Velocidade @()
    $v.GetEnumerator() | Sort-Object Name | ForEach-Object { Write-Output ('{0,-12} {1}' -f $_.Name, $_.Value) }
    exit 0
  }
  $cfg = Ler-Config
  $base = @{ schema = 1; token = $cfg.token; sondaId = $cfg.sondaId; hostname = $env:COMPUTERNAME; ipLocal = (Ip-Local); versao = $VERSAO }
  $conf = Obter-Alvos $cfg $base $false
  $alvos = @($conf.alvos)
  if ($alvos.Count -eq 0) { Escrever-Log ('Nenhum alvo para a loja ' + $conf.loja + '. Cadastre no APIS > LYNX > Alvos.'); }
  $resultados = if ($alvos.Count) { @(Testar-Todos $alvos) } else { @() }
  $duracao = [int]((Get-Date) - $inicio).TotalSeconds
  $lista = @($resultados | ForEach-Object { @{ id = $_.id; ok = [bool]$_.ok; lat = $_.lat; perda = $_.perda; det = $_.det } })
  $recursos = Ler-Recursos
  $r = Enviar $cfg.endpoint ($base + @{ tipo = 'sonda_resultados'; duracaoSeg = $duracao; resultados = $lista; recursos = $recursos })
  if (-not $r.sucesso) { throw ('Coletor recusou os resultados: ' + $r.erro) }
  $fora = @($resultados | Where-Object { -not $_.ok }).Count
  Escrever-Log ("OK: $($lista.Count) alvos testados em ${duracao}s, $fora sem resposta" + $(if ($r.ignorado) { ' (envio ignorado: muito frequente)' } else { '' }))
  # A lista mudou no APIS: busca a nova ja na proxima rodada.
  if ($r.versaoAlvos -and $conf.versao -and $r.versaoAlvos -ne $conf.versao) { Remove-Item $ArquivoAlvos -Force -ErrorAction SilentlyContinue }
  # Teste de velocidade pedido no APIS (botao "Testar agora")
  if ($r.comando -and [string]$r.comando.tipo -eq 'velocidade') {
    Escrever-Log 'Teste de velocidade pedido no APIS: iniciando.'
    $v = Testar-Velocidade $alvos
    $v.pedidoId = [string]$r.comando.id
    $rv = Enviar $cfg.endpoint ($base + @{ tipo = 'sonda_velocidade'; velocidade = $v })
    Escrever-Log ('Velocidade: download ' + $v.down + ' Mbps, upload ' + $v.up + ' Mbps, ping ' + $v.ping + ' ms (' + $v.operadora + ' ' + $v.ip + ')' + $(if ($v.erro) { ' ERRO: ' + $v.erro } else { '' }) + $(if (-not $rv.sucesso) { ' - coletor recusou: ' + $rv.erro } else { '' }))
  }
  # Versao nova publicada pela Axia
  if ($r.tatu -and [string]$r.tatu.versao -and [string]$r.tatu.versao -ne $VERSAO) { Atualizar-Tatu $r.tatu }
  exit 0
} catch {
  Escrever-Log ('ERRO: ' + $_.Exception.Message)
  exit 1
}
