#!/usr/bin/env bash
# deploy.sh — Build, push and deploy AI Studio to the CTA cluster.
#
# Usage:
#   ./bin/deploy.sh <env>                   # auto-increment patch (v0.1.0 → v0.1.1)
#   ./bin/deploy.sh <env> --version 0.2.0   # explicit version
#   ./bin/deploy.sh <env> --dry-run         # print what would happen; change nothing
#   ./bin/deploy.sh <env> --clean           # fresh base images, no layer cache
#   ./bin/deploy.sh <env> --skip-migrate    # deploy without running migrations
#
#   <env> is qa or prod.
#
# Modeled on ~/projects/ACCESS/bin/deploy.sh. Steps:
#   1. build the web image (Dockerfile) and the migration image (Dockerfile.migrate)
#   2. tag and push both to Harbor
#   3. bump the image tags in .k8s/aistudio-<env>-*.yaml
#   4. run the migration Job and wait for it to succeed
#   5. apply the web and content-worker Deployments, Service and HTTPRoute,
#      and wait for both rollouts
#
# Version source of truth: the image tag in .k8s/aistudio-<env>-deployment.yaml.
# One-time setup (database, ConfigMap, Secrets, Gateway listener) is in
# docs/guides/cta-cluster-deploy.md; this script assumes it is done.

set -euo pipefail

REGISTRY="appdev-registry.apps.cascadetech.org/appdev"
# `kctl-new` is the new cluster (appdev namespace). These manifests use Gateway
# API routes and the `harbor` pull secret, which exist only there.
KUBECTL="${KUBECTL:-kctl-new}"
NAMESPACE="${NAMESPACE:-appdev}"
# The cluster's nodes are x86_64; Apple-silicon Macs build arm64 by default.
PLATFORM="linux/amd64"

ENV=""
VERSION_OVERRIDE=""
DRY_RUN=false
NO_CACHE=""
SKIP_MIGRATE=false

while [[ $# -gt 0 ]]; do
    case $1 in
        qa|prod) ENV="$1"; shift ;;
        --version|-v) VERSION_OVERRIDE="${2#v}"; shift 2 ;;
        --dry-run|-n) DRY_RUN=true; shift ;;
        --clean) NO_CACHE="--pull --no-cache"; shift ;;
        --skip-migrate) SKIP_MIGRATE=true; shift ;;
        -h|--help) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Unknown argument: $1  (use --help)"; exit 1 ;;
    esac
done

[[ -n "$ENV" ]] || { echo "Usage: ./bin/deploy.sh <qa|prod> [flags]"; exit 1; }
ENV_UPPER=$(echo "$ENV" | tr '[:lower:]' '[:upper:]')

if [[ "$ENV" == "prod" ]]; then
    APP_URL="https://aistudio.apps.mesd.k12.or.us"
else
    APP_URL="https://aistudio-${ENV}.apps.mesd.k12.or.us"
fi

WEB_REMOTE="${REGISTRY}/aistudio-${ENV}"
MIGRATE_REMOTE="${REGISTRY}/aistudio-${ENV}-migrate"
DEPLOY_FILE=".k8s/aistudio-${ENV}-deployment.yaml"
MIGRATE_FILE=".k8s/aistudio-${ENV}-migrate-job.yaml"
DEPLOY_NAME="aistudio-${ENV}-deployment"
WORKER_NAME="aistudio-${ENV}-content-worker"
MIGRATE_JOB="aistudio-${ENV}-migrate"

for f in Dockerfile Dockerfile.migrate "$DEPLOY_FILE" "$MIGRATE_FILE"; do
    [[ -f "$f" ]] || { echo "Missing required file: $f"; exit 1; }
done

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; BOLD='\033[1m'; NC='\033[0m'
info()    { echo -e "${BOLD}▶  $*${NC}"; }
success() { echo -e "${GREEN}✔  $*${NC}"; }
warn()    { echo -e "${YELLOW}⚠  $*${NC}"; }
die()     { echo -e "${RED}✖  $*${NC}" >&2; exit 1; }

run() {
    if [[ "$DRY_RUN" == true ]]; then
        echo -e "${YELLOW}  [dry-run] $*${NC}"
    else
        eval "$@"
    fi
}

# ── Safety gate ──────────────────────────────────────────────────────────────

BRANCH=$(git rev-parse --abbrev-ref HEAD)
COMMIT=$(git rev-parse --short HEAD)
if [[ "$DRY_RUN" == false && -n "$(git status --porcelain)" ]]; then
    if [[ "$ENV" == "prod" ]]; then
        die "Working tree is not clean — commit before a prod deploy, so the image matches a commit."
    fi
    warn "Working tree is not clean: the QA image will include uncommitted changes."
fi

# ── Version ──────────────────────────────────────────────────────────────────

CURRENT_TAG=$(grep -oE 'v[0-9]+\.[0-9]+\.[0-9]+' "$DEPLOY_FILE" | head -1) \
    || die "No version tag found in $DEPLOY_FILE"
CURRENT_SEMVER="${CURRENT_TAG#v}"
MAJOR=$(echo "$CURRENT_SEMVER" | cut -d. -f1)
MINOR=$(echo "$CURRENT_SEMVER" | cut -d. -f2)
PATCH=$(echo "$CURRENT_SEMVER" | cut -d. -f3)
if [[ -n "$VERSION_OVERRIDE" ]]; then
    NEW_SEMVER="$VERSION_OVERRIDE"
else
    NEW_SEMVER="${MAJOR}.${MINOR}.$((PATCH + 1))"
fi
NEW_TAG="v${NEW_SEMVER}"

echo ""
echo -e "${BOLD}AI Studio Deploy — ${ENV_UPPER}${NC}"
echo "  URL             : ${APP_URL}"
echo "  Branch / commit : ${BRANCH} @ ${COMMIT}"
echo "  Current version : ${CURRENT_TAG}"
echo "  New version     : ${NEW_TAG}"
echo "  Images          : ${WEB_REMOTE}, ${MIGRATE_REMOTE}"
echo "  Migrations      : $([[ "$SKIP_MIGRATE" == true ]] && echo skipped || echo "run as Job ${MIGRATE_JOB}")"
[[ "$DRY_RUN" == true ]] && warn "DRY RUN — no changes will be made"
echo ""

if [[ "$ENV" == "prod" ]]; then
    read -r -p "Type 'prod' to confirm a PRODUCTION deploy: " CONFIRM
    [[ "$CONFIRM" == "prod" ]] || { info "Aborted."; exit 0; }
else
    read -r -p "Continue? [y/N] " CONFIRM
    [[ "$(echo "$CONFIRM" | tr '[:upper:]' '[:lower:]')" == "y" ]] || { info "Aborted."; exit 0; }
fi
echo ""

# ── 1. Build ─────────────────────────────────────────────────────────────────

# No provenance/SBOM attestations: keeps the pushed manifest a plain image
# (see ACCESS's deploy.sh for the registry history behind this).
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

info "Step 1/5 — Building images for ${PLATFORM}..."
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they are build
# args per environment, not runtime settings.
run "docker build --platform ${PLATFORM} ${NO_CACHE} \
    --build-arg NEXT_PUBLIC_APP_URL=${APP_URL} \
    -t \"${WEB_REMOTE}:${NEW_TAG}\" -f Dockerfile ."
run "docker build --platform ${PLATFORM} ${NO_CACHE} \
    -t \"${MIGRATE_REMOTE}:${NEW_TAG}\" -f Dockerfile.migrate ."
success "Images built."
echo ""

# ── 2. Push ──────────────────────────────────────────────────────────────────

info "Step 2/5 — Pushing images to ${REGISTRY}..."
run "docker push \"${WEB_REMOTE}:${NEW_TAG}\""
run "docker push \"${MIGRATE_REMOTE}:${NEW_TAG}\""
success "Images pushed."
echo ""

# ── 3. Update manifests ──────────────────────────────────────────────────────

info "Step 3/5 — Updating manifests to ${NEW_TAG}..."
if [[ "$DRY_RUN" == true ]]; then
    echo -e "${YELLOW}  [dry-run] image tags → ${NEW_TAG} in ${DEPLOY_FILE}, ${MIGRATE_FILE}${NC}"
else
    # Replace whatever tag each file carries, not just CURRENT_TAG, so a file
    # that fell behind on another branch is brought along (ACCESS 2026-10-27).
    sed -i '' -E "s|${WEB_REMOTE}:v[0-9]+\.[0-9]+\.[0-9]+|${WEB_REMOTE}:${NEW_TAG}|g" "$DEPLOY_FILE"
    sed -i '' -E "s|${MIGRATE_REMOTE}:v[0-9]+\.[0-9]+\.[0-9]+|${MIGRATE_REMOTE}:${NEW_TAG}|g" "$MIGRATE_FILE"
fi
success "Manifests updated."
echo ""

# ── 4. Migrations ────────────────────────────────────────────────────────────

if [[ "$SKIP_MIGRATE" == true ]]; then
    warn "Step 4/5 — Migrations skipped (--skip-migrate)."
else
    info "Step 4/5 — Running database migrations..."
    # A Job's pod template is immutable: delete the previous run first.
    run "${KUBECTL} -n ${NAMESPACE} delete job ${MIGRATE_JOB} --ignore-not-found"
    run "${KUBECTL} apply -f \"${MIGRATE_FILE}\""
    if ! run "${KUBECTL} -n ${NAMESPACE} wait --for=condition=complete job/${MIGRATE_JOB} --timeout=600s"; then
        run "${KUBECTL} -n ${NAMESPACE} logs job/${MIGRATE_JOB} --tail=50" || true
        die "Migrations failed — the running version was NOT changed. Logs above."
    fi
    run "${KUBECTL} -n ${NAMESPACE} logs job/${MIGRATE_JOB} --tail=15"
    success "Migrations complete."
fi
echo ""

# ── 5. Deploy ────────────────────────────────────────────────────────────────

info "Step 5/5 — Applying ${DEPLOY_FILE}..."
run "${KUBECTL} apply -f \"${DEPLOY_FILE}\""
run "${KUBECTL} -n ${NAMESPACE} rollout status deployment/${DEPLOY_NAME} --timeout=600s"
# Fork (CTA): the repository content worker ships in the same file and image.
run "${KUBECTL} -n ${NAMESPACE} rollout status deployment/${WORKER_NAME} --timeout=600s"
success "Deploy complete — AI Studio ${ENV_UPPER} is running ${NEW_TAG} at ${APP_URL}"
echo ""

if [[ "$DRY_RUN" == false ]]; then
    echo -e "  ${YELLOW}Next:${NC} commit the updated manifests and tag the release:"
    echo "    git add ${DEPLOY_FILE} ${MIGRATE_FILE}"
    echo "    git commit -m \"Deploy ${ENV} ${NEW_TAG}\""
    echo "    git tag aistudio-${ENV}-${NEW_TAG}"
    echo ""
fi
