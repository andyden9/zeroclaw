#!/usr/bin/env bash
# clean.sh — 清除 ZeroClaw 容器和 volume，保留构建缓存以加速重编译
# 用法: ./clean.sh
set -euo pipefail

COMPOSE_FILE="docker-compose.prod.yml"
cd "$(dirname "$0")"

echo "🧹 Stopping and removing containers..."
docker compose -f "$COMPOSE_FILE" down --remove-orphans 2>/dev/null || true

echo "🗑️  Removing data volumes..."
docker volume rm deploy_zeroclaw-data 2>/dev/null || true
docker volume rm zeroclaw-data 2>/dev/null || true

echo "🖼️  Removing ZeroClaw image (keeps base images & build cache)..."
docker rmi deploy-zeroclaw 2>/dev/null || true

echo ""
echo "✅ Clean complete. Cargo build cache preserved — rebuild will be faster."
echo "   Run 'make local' to rebuild."
