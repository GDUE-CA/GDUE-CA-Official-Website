# =============================================================================
# site.ps1 —— 按 backend/.env 的 ENVIRONMENT 启动整站（前后端模式始终一致）
#
# 端口固定：前端 3000、后端 8000。模式只有一处开关：backend/.env 的 ENVIRONMENT
#   dev  = 测试/开发模式：后端 dev（验证码写日志、不真发信、绑全接口）+ 前端 next dev
#   prod = 生产环境模式：后端 prod（仅回环、真实邮件通道）+ alembic upgrade head
#          + 前端 next build + next start
#
# 用法（仓库根目录）：
#   .\site.ps1                 按 .env 当前模式启动（先停掉旧进程，再按模式拉起）
#   .\site.ps1 -Mode dev       直接把 .env 改成 dev 再启动
#   .\site.ps1 -Mode prod      直接把 .env 改成 prod 再启动（会先 build）
#   .\site.ps1 -Status         只看当前模式与端口占用，不启停
#   .\site.ps1 -Stop           停止前后端（只停本仓库的进程）
#   .\site.ps1 -SkipBuild      prod 模式下复用已有 .next，跳过 build
#
# 访问：dev / prod 都是 http://localhost:3000（后端 8000 不对外，只经前端同源反代）
# =============================================================================
param(
    [ValidateSet("dev", "prod")][string]$Mode,
    [switch]$Stop,
    [switch]$Status,
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$Root        = Split-Path -Parent $MyInvocation.MyCommand.Definition
$Backend     = Join-Path $Root "backend"
$Frontend    = Join-Path $Root "frontend"
$EnvFile     = Join-Path $Backend ".env"
$Python      = Join-Path $Backend ".venv\Scripts\python.exe"
$RunPy       = Join-Path $Backend "run.py"
$NextBin     = Join-Path $Frontend "node_modules\next\dist\bin\next"
$BackendPort  = 8000
$FrontendPort = 3000

function Write-Info($Message) { Write-Host $Message -ForegroundColor Cyan }
function Write-Warn2($Message) { Write-Host $Message -ForegroundColor Yellow }

function Get-EnvMode {
    if (-not (Test-Path -LiteralPath $EnvFile)) { return "prod" }
    $line = Select-String -LiteralPath $EnvFile -Pattern "^ENVIRONMENT=" -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $line) { return "prod" }
    $value = ($line.Line -split "=", 2)[1].Trim()
    if ($value -notin @("dev", "prod")) {
        Write-Warn2 "backend/.env 的 ENVIRONMENT=$value 不是 dev/prod，按 prod 处理"
        return "prod"
    }
    return $value
}

function Set-EnvMode([string]$Target) {
    $lines = @(Get-Content -LiteralPath $EnvFile -Encoding utf8)
    $hit = $false
    $lines = $lines | ForEach-Object {
        if ($_ -match "^ENVIRONMENT=") { $hit = $true; "ENVIRONMENT=$Target" } else { $_ }
    }
    if (-not $hit) { $lines += "ENVIRONMENT=$Target" }
    Set-Content -LiteralPath $EnvFile -Value $lines -Encoding utf8NoBOM
    Write-Info "已写入 backend/.env：ENVIRONMENT=$Target"
}

function Test-Port([int]$Port) {
    [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Stop-Site {
    foreach ($port in @($FrontendPort, $BackendPort)) {
        foreach ($procId in (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty OwningProcess -Unique)) {
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
            if ($proc -and $proc.CommandLine -and $proc.CommandLine -like "*$Root*") {
                & taskkill.exe /PID $procId /T /F 2>&1 | Out-Null
                Write-Host "  已停止端口 $port 上的本仓库进程 PID=$procId" -ForegroundColor DarkGray
            } else {
                Write-Warn2 "  端口 $port 被非本仓库进程占用（PID=$procId），已跳过，未做任何处理"
            }
        }
    }
}

function Wait-Port([int]$Port, [int]$TimeoutSeconds = 60) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Port $Port) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

# ------------------------------------------------------------------ 只看状态
if ($Status) {
    $m = Get-EnvMode
    Write-Info "当前模式：ENVIRONMENT=$m（来自 backend/.env）"
    foreach ($item in @(@{ Port = $FrontendPort; Name = "前端" }, @{ Port = $BackendPort; Name = "后端" })) {
        $owner = (Get-NetTCPConnection -State Listen -LocalPort $item.Port -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty OwningProcess -Unique)
        if ($owner) {
            $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($owner[0])" -ErrorAction SilentlyContinue).CommandLine
            Write-Host "  $($item.Name) $($item.Port)：运行中（PID $($owner -join ',')）"
            if ($cmd) { Write-Host "    $cmd" -ForegroundColor DarkGray }
        } else {
            Write-Host "  $($item.Name) $($item.Port)：未启动"
        }
    }
    return
}

# ------------------------------------------------------------------ 切换模式 / 停服
if ($Mode) {
    if (-not (Test-Path -LiteralPath $EnvFile)) { throw "未找到 $EnvFile，请先 cp backend/.env.example 并配置" }
    Set-EnvMode $Mode
}
$Mode = Get-EnvMode

if ($Stop) {
    Write-Info "▶ 停止整站（$FrontendPort / $BackendPort）"
    Stop-Site
    Write-Info "✅ 已停止（模式保持 ENVIRONMENT=$Mode）"
    return
}

# ------------------------------------------------------------------ 前置检查
if (-not (Test-Path -LiteralPath $Python)) { throw "未找到后端虚拟环境：$Python" }
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "未找到 $EnvFile，请先按 backend/.env.example 配置" }
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "未找到 node，请安装 Node.js 后重开终端" }
if (-not (Test-Path -LiteralPath $NextBin)) { throw "未找到 next：$NextBin，请先在 frontend 目录 pnpm install" }

# ------------------------------------------------------------------ 重启
Write-Info "▶ 模式：ENVIRONMENT=$Mode ｜ 端口：前端 $FrontendPort / 后端 $BackendPort"
Stop-Site

if ($Mode -eq "prod") {
    Write-Info "▶ 迁移数据库到 alembic head"
    Push-Location -LiteralPath $Backend
    try {
        & $Python -m alembic -c alembic.ini upgrade head
        if ($LASTEXITCODE -ne 0) { throw "alembic upgrade 失败（exit=$LASTEXITCODE）" }
    } finally { Pop-Location }

    if (-not $SkipBuild) {
        Write-Info "▶ 构建前端（next build）"
        Push-Location -LiteralPath $Frontend
        try {
            & $node.Source "scripts\generate-locales.mjs"
            & $node.Source "scripts\check-i18n-keys.mjs" | Out-Host
            if ($LASTEXITCODE -ne 0) { throw "i18n 校验失败（exit=$LASTEXITCODE）" }
            & $node.Source $NextBin build
            if ($LASTEXITCODE -ne 0) { throw "next build 失败（exit=$LASTEXITCODE）" }
        } finally { Pop-Location }
    }
} else {
    # dev 与 prod 共用 .next：切回 dev 前清掉生产产物，避免 dev 复用陈旧 build
    $staleBuild = Join-Path $Frontend ".next\BUILD_ID"
    if (Test-Path -LiteralPath $staleBuild) {
        Write-Info "▶ 清理上一次的 prod 构建产物（frontend/.next）"
        Remove-Item -LiteralPath (Join-Path $Frontend ".next") -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ------------------------------------------------------------------ 后端窗口
$beCmd = @(
    "`$host.UI.RawUI.WindowTitle = 'GDUE-CA backend ($BackendPort) - $Mode'"
    "Set-Location -LiteralPath '$($Backend.Replace("'", "''"))'"
    "& '$($Python.Replace("'", "''"))' '$($RunPy.Replace("'", "''"))'"
) -join "; "
Start-Process -FilePath "powershell.exe" -WorkingDirectory $Backend `
    -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $beCmd) | Out-Null

if (-not (Wait-Port $BackendPort)) { throw "后端 $BackendPort 启动超时（prod 下若占用非回环会被 run.py 拒绝，请查看窗口日志）" }
Write-Info "✅ 后端就绪：http://127.0.0.1:$BackendPort"

# ------------------------------------------------------------------ 前端窗口
$feCmd = @(
    "`$host.UI.RawUI.WindowTitle = 'GDUE-CA frontend ($FrontendPort) - $Mode'"
    "Set-Location -LiteralPath '$($Frontend.Replace("'", "''"))'"
    "`$env:BACKEND_URL = 'http://127.0.0.1:$BackendPort'"
    if ($Mode -eq "dev") {
        "& '$($node.Source.Replace("'", "''"))' '$($NextBin.Replace("'", "''"))' dev -H :: -p $FrontendPort"
    } else {
        "& '$($node.Source.Replace("'", "''"))' '$($NextBin.Replace("'", "''"))' start -H 127.0.0.1 -p $FrontendPort"
    }
) -join "; "
Start-Process -FilePath "powershell.exe" -WorkingDirectory $Frontend `
    -ArgumentList @("-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $feCmd) | Out-Null

if (Wait-Port $FrontendPort 90) {
    Write-Info "✅ 前端就绪：http://localhost:$FrontendPort"
} else {
    Write-Warn2 "前端 $FrontendPort 仍在启动中，稍后刷新 http://localhost:$FrontendPort"
}

# ------------------------------------------------------------------ 收尾提示
Write-Info ""
Write-Info "整站入口：http://localhost:$FrontendPort   （模式：$Mode）"
try {
    # 走前端同源反代查询：prod 模式后端只接受域名 Host，直连 127.0.0.1:8000 会被 403
    $st = (Invoke-RestMethod -Uri "http://localhost:$FrontendPort/api/system-init/status" -TimeoutSec 15).data
    Write-Info "初始化状态：system_initialized = $($st.system_initialized)"
} catch { Write-Warn2 "初始化状态查询失败（前端可能仍在编译，刷新页面即可）：$($_.Exception.Message)" }

if ($Mode -eq "prod") {
    Write-Warn2 "⚠️ prod 模式的三个本地限制："
    Write-Host "   1. 注册 / 找回密码走真实邮件，.env 未配 SMTP_* 时验证码发不出去（日志里只有告警，没有验证码）" -ForegroundColor DarkGray
    Write-Host "   2. 后端只接受域名 Host：用 127.0.0.1 直连 8000 的接口会被 403，只能走 localhost:3000 同源反代" -ForegroundColor DarkGray
    Write-Host "   3. 首次初始化仍需 Break-Glass 应急账号（SUPER_ADMIN_ENABLED=true）" -ForegroundColor DarkGray
} else {
    Write-Host "   dev 模式：验证码只写后端窗口日志（不真发信），后端绑全接口方便手机联调" -ForegroundColor DarkGray
}
Write-Host "  切换模式：.\site.ps1 -Mode dev / .\site.ps1 -Mode prod ；停服：.\site.ps1 -Stop" -ForegroundColor DarkGray
