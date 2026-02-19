#!/usr/bin/env bash
# setup-gcp.sh — One-time GCP infrastructure setup for ZeroClaw
#
# Prerequisites:
#   - gcloud CLI installed and authenticated (gcloud auth login)
#   - A GCP project created
#
# Usage:
#   cp .env.example .env   # fill in GCP_PROJECT, API_KEY
#   source .env
#   ./setup-gcp.sh

set -euo pipefail

# ── Load config ───────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a; source "$SCRIPT_DIR/.env"; set +a
fi

PROJECT="${GCP_PROJECT:?Set GCP_PROJECT in .env}"
ZONE="${GCP_ZONE:-asia-east1-b}"
VM_NAME="${GCP_VM_NAME:-zeroclaw-prod}"
MACHINE_TYPE="${GCP_MACHINE_TYPE:-e2-small}"

echo "═══════════════════════════════════════════════"
echo "  ZeroClaw GCP Setup"
echo "  Project:  $PROJECT"
echo "  Zone:     $ZONE"
echo "  VM:       $VM_NAME ($MACHINE_TYPE)"
echo "═══════════════════════════════════════════════"

# ── 1. Set project ───────────────────────────────────────
gcloud config set project "$PROJECT"

# ── 2. Create VM ─────────────────────────────────────────
echo ""
echo "▶ Creating VM..."
gcloud compute instances create "$VM_NAME" \
    --zone="$ZONE" \
    --machine-type="$MACHINE_TYPE" \
    --image-family=ubuntu-2404-lts-amd64 \
    --image-project=ubuntu-os-cloud \
    --boot-disk-size=20GB \
    --boot-disk-type=pd-ssd \
    --tags=http-server,https-server \
    --metadata=startup-script='#!/bin/bash
# Install Docker
curl -fsSL https://get.docker.com | sh
usermod -aG docker $(logname 2>/dev/null || echo ubuntu)
systemctl enable docker
systemctl start docker

# Install Docker Compose plugin
apt-get install -y docker-compose-plugin
'

# ── 3. Reserve static IP ────────────────────────────────
echo ""
echo "▶ Reserving static IP..."
STATIC_IP_NAME="${VM_NAME}-ip"
gcloud compute addresses create "$STATIC_IP_NAME" \
    --region="$(echo $ZONE | sed 's/-[a-z]$//')" \
    2>/dev/null || echo "  (IP already exists)"

STATIC_IP=$(gcloud compute addresses describe "$STATIC_IP_NAME" \
    --region="$(echo $ZONE | sed 's/-[a-z]$//')" \
    --format='get(address)')

# Assign to VM
gcloud compute instances delete-access-config "$VM_NAME" \
    --zone="$ZONE" \
    --access-config-name="External NAT" 2>/dev/null || true

gcloud compute instances add-access-config "$VM_NAME" \
    --zone="$ZONE" \
    --access-config-name="External NAT" \
    --address="$STATIC_IP"

# ── 4. Firewall rules ───────────────────────────────────
echo ""
echo "▶ Setting up firewall rules..."
gcloud compute firewall-rules create allow-http \
    --allow=tcp:80 \
    --target-tags=http-server \
    --description="Allow HTTP" \
    2>/dev/null || echo "  (HTTP rule already exists)"

gcloud compute firewall-rules create allow-https \
    --allow=tcp:443 \
    --target-tags=https-server \
    --description="Allow HTTPS" \
    2>/dev/null || echo "  (HTTPS rule already exists)"

# ── 5. Wait for VM to be ready ──────────────────────────
echo ""
echo "▶ Waiting for VM startup script to complete..."
sleep 30

# Test SSH connectivity
gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="docker --version" 2>/dev/null || {
    echo "  VM still starting up. Waiting 30 more seconds..."
    sleep 30
    gcloud compute ssh "$VM_NAME" --zone="$ZONE" --command="docker --version"
}

# ── Done ─────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════"
echo "  ✅ GCP Setup Complete!"
echo ""
echo "  VM:        $VM_NAME"
echo "  Static IP: $STATIC_IP"
echo "  SSH:       gcloud compute ssh $VM_NAME --zone=$ZONE"
echo ""
echo "  Next steps:"
echo "    1. Fill in API_KEY in deploy/.env"
echo "    2. Run: make deploy"
echo "═══════════════════════════════════════════════"
