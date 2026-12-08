
#!/bin/bash

echo "🚀 Starting CertiVault Permanent Pipeline..."

# 1. Check for Tunnel Token
if [ ! -f .env ] || ! grep -q "TUNNEL_TOKEN" .env; then
  echo ""
  echo "🛑 Permanent Tunnel requires a Cloudflare Token."
  echo "   (Get it from Cloudflare Zero Trust > Networks > Tunnels)"
  echo ""
  read -p "👉 Paste your Tunnel Token here: " INPUT_TOKEN
  
  # Remove whitespace
  TOKEN=$(echo "$INPUT_TOKEN" | xargs)
  
  if [ -z "$TOKEN" ]; then
    echo "❌ Error: Token cannot be empty."
    exit 1
  fi

  echo "TUNNEL_TOKEN=$TOKEN" > .env
  echo "✅ Token saved to .env file."
  echo ""
fi

# 2. Start Docker Containers
echo "🐳 Starting Docker containers..."
docker-compose up -d

echo ""
echo "===================================================="
echo "✅ PIPELINE RUNNING (Permanent Mode)"
echo "===================================================="
echo "🌍 Your App is live at the Public Hostname you configured"
echo "   in the Cloudflare Dashboard (e.g., https://certs.yourschool.com)."
echo ""
echo "👉 Use that URL in the Web App 'Connection Settings'."
echo "===================================================="
