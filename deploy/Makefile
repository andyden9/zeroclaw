# ZeroClaw Deployment Makefile
#
# Usage:
#   make local     — Start locally with Docker Compose (for testing)
#   make build     — Build production Docker image
#   make deploy    — Build + deploy to GCP VM
#   make fast      — Re-deploy without rebuilding image
#   make logs      — View remote ZeroClaw logs
#   make ssh       — SSH into GCP VM
#   make pairing   — Show pairing code from remote logs
#   make down      — Stop local services

SHELL := /bin/bash
.PHONY: local build deploy fast logs ssh pairing down clean help

# Load .env if it exists
-include .env
export

SCRIPT_DIR := $(dir $(abspath $(lastword $(MAKEFILE_LIST))))
PROJECT_ROOT := $(abspath $(SCRIPT_DIR)/..)
ZONE ?= asia-east1-b
VM_NAME ?= zeroclaw-prod

help: ## Show available commands
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

# ── Local Development ────────────────────────────────────

local: ## Start locally (docker compose up)
	docker compose -f docker-compose.prod.yml up --build

down: ## Stop local services
	docker compose -f docker-compose.prod.yml down

local-logs: ## View local ZeroClaw logs
	docker logs -f zeroclaw

local-pairing: ## Show local pairing code
	@docker logs zeroclaw 2>&1 | grep -A3 "PAIRING" || echo "No pairing code found — check if pairing is enabled"

# ── GCP Deployment ───────────────────────────────────────

setup: ## One-time GCP infrastructure setup
	chmod +x setup-gcp.sh && ./setup-gcp.sh

build: ## Build production Docker image only
	docker build --target release -t zeroclaw:latest -f $(PROJECT_ROOT)/Dockerfile $(PROJECT_ROOT)

deploy: ## Full build + deploy to GCP
	chmod +x deploy.sh && ./deploy.sh

fast: ## Re-deploy without rebuilding image (config/frontend changes only)
	chmod +x deploy.sh && ./deploy.sh --fast

# ── Remote Operations ────────────────────────────────────

ssh: ## SSH into GCP VM
	gcloud compute ssh $(VM_NAME) --zone=$(ZONE)

logs: ## View remote ZeroClaw logs (follow)
	gcloud compute ssh $(VM_NAME) --zone=$(ZONE) --command="sudo docker logs -f zeroclaw"

pairing: ## Show remote pairing code
	@gcloud compute ssh $(VM_NAME) --zone=$(ZONE) --command="sudo docker logs zeroclaw 2>&1 | grep -A3 'PAIRING'" 2>/dev/null || echo "No pairing code found"

status: ## Show remote service status
	gcloud compute ssh $(VM_NAME) --zone=$(ZONE) --command="sudo docker compose -f /opt/zeroclaw/deploy/docker-compose.prod.yml ps"

restart: ## Restart remote services
	gcloud compute ssh $(VM_NAME) --zone=$(ZONE) --command="cd /opt/zeroclaw/deploy && sudo docker compose -f docker-compose.prod.yml restart"
