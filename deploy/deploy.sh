#!/usr/bin/env bash
# deploy.sh — Build and deploy ZeroClaw to GCP VM
#
# Usage:
#   ./deploy.sh          # Full build + deploy
#   ./deploy.sh --fast   # Skip build, just restart services

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Load config ───────────────────────────────────────────
if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a; source "$SCRIPT_DIR/.env"; set +a
fi

PROJECT="${GCP_PROJECT:?Set GCP_PROJECT in .env}"
ZONE="${GCP_ZONE:-asia-east1-b}"
VM_NAME="${GCP_VM_NAME:-zeroclaw-prod}"
REMOTE_DIR="/opt/zeroclaw"

echo "═══════════════════════════════════════════════"
echo "  ZeroClaw Deploy → $VM_NAME"
echo "═══════════════════════════════════════════════"

if [ "${1:-}" != "--fast" ]; then
    # ── 1. Build Docker image ────────────────────────────
    echo ""
    echo "▶ Building Docker image (release target)..."
    docker build \
        --target release \
        -t zeroclaw:latest \
        -f "$PROJECT_ROOT/Dockerfile" \
        "$PROJECT_ROOT"

    # ── 2. Save and compress image ───────────────────────
    echo ""
    echo "▶ Exporting image..."
    docker save zeroclaw:latest | gzip > /tmp/zeroclaw-image.tar.gz
    IMAGE_SIZE=$(du -h /tmp/zeroclaw-image.tar.gz | cut -f1)
    echo "  Image size: $IMAGE_SIZE"

    # ── 3. Upload to VM ──────────────────────────────────
    echo ""
    echo "▶ Uploading to $VM_NAME..."
    gcloud compute scp /tmp/zeroclaw-image.tar.gz "$VM_NAME:~/zeroclaw-image.tar.gz" \
        --zone="$ZONE"

    # ── 4. Load image on VM ──────────────────────────────
    echo ""
    echo "▶ Loading Docker image on VM..."
    gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="
        docker load < ~/zeroclaw-image.tar.gz
        rm -f ~/zeroclaw-image.tar.gz
    "
fi

# ── 5. Upload deploy configs + web frontend ─────────────
echo ""
echo "▶ Uploading deployment files..."
gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="
    sudo mkdir -p $REMOTE_DIR/deploy/nginx $REMOTE_DIR/web
"

# Upload deploy files
gcloud compute scp "$SCRIPT_DIR/docker-compose.prod.yml" "$VM_NAME:~/docker-compose.prod.yml" --zone="$ZONE"
gcloud compute scp "$SCRIPT_DIR/nginx/nginx.conf" "$VM_NAME:~/nginx.conf" --zone="$ZONE"
gcloud compute scp "$SCRIPT_DIR/.env" "$VM_NAME:~/deploy.env" --zone="$ZONE"

# Upload web frontend
gcloud compute scp --recurse "$PROJECT_ROOT/web/" "$VM_NAME:~/web/" --zone="$ZONE"

# Move files into place
gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="
    sudo cp ~/docker-compose.prod.yml $REMOTE_DIR/deploy/
    sudo mkdir -p $REMOTE_DIR/deploy/nginx
    sudo cp ~/nginx.conf $REMOTE_DIR/deploy/nginx/
    sudo cp ~/deploy.env $REMOTE_DIR/deploy/.env
    sudo cp -r ~/web/* $REMOTE_DIR/web/
    rm -rf ~/docker-compose.prod.yml ~/nginx.conf ~/deploy.env ~/web
"

# ── 6. Start services ───────────────────────────────────
echo ""
echo "▶ Starting services..."
gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="
    cd $REMOTE_DIR/deploy
    sudo docker compose -f docker-compose.prod.yml down 2>/dev/null || true
    sudo docker compose -f docker-compose.prod.yml up -d
    echo ''
    echo '▶ Waiting for health check...'
    sleep 5
    sudo docker compose -f docker-compose.prod.yml ps
    echo ''
    echo '▶ ZeroClaw logs (last 20 lines):'
    sudo docker logs zeroclaw --tail 20 2>&1
"

# ── Get IP ───────────────────────────────────────────────
STATIC_IP=$(gcloud compute instances describe "$VM_NAME" \
    --zone="$ZONE" \
    --format='get(networkInterfaces[0].accessConfigs[0].natIP)')

echo ""
echo "═══════════════════════════════════════════════"
echo "  ✅ Deployed!"
echo ""
echo "  Frontend:  http://$STATIC_IP"
echo "  API:       http://$STATIC_IP/api/health"
echo ""
echo "  To see pairing code:"
echo "    gcloud compute ssh $VM_NAME --zone=$ZONE --command='sudo docker logs zeroclaw 2>&1 | grep -A3 PAIRING'"
echo "═══════════════════════════════════════════════"
