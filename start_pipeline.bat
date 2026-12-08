
@echo off
setlocal
echo Starting CertiVault Permanent Pipeline...

:: 1. Check if .env exists, if not ask for token
if not exist .env (
    echo.
    echo 🛑 Permanent Tunnel requires a Cloudflare Token.
    echo    Get it from Cloudflare Zero Trust ^> Networks ^> Tunnels
    echo.
    set /p "TOKEN=👉 Paste your Tunnel Token here: "
    
    if "%TOKEN%"=="" (
        echo ❌ Error: Token cannot be empty.
        pause
        exit /b
    )
    
    echo TUNNEL_TOKEN=%TOKEN%> .env
    echo ✅ Token saved to .env file.
    echo.
)

:: 2. Start Docker
echo 🐳 Starting Docker containers...
docker-compose up -d

echo.
echo ====================================================
echo ✅ PIPELINE RUNNING (Permanent Mode)
echo ====================================================
echo 🌍 Your App is live at the Public Hostname you configured
echo    in Cloudflare (e.g., https://certs.yourschool.com).
echo.
echo 👉 Use that URL in the Web App 'Connection Settings'.
echo ====================================================
pause
