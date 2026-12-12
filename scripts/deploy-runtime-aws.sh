#!/usr/bin/env bash
set -euo pipefail

CHANNEL="${CHANNEL:-staging}"
PROMOTE_ONLY="${PROMOTE_ONLY:-false}"
if [[ "$PROMOTE_ONLY" == "true" && ! "${VERSION:-}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "PROMOTE_ONLY requires VERSION set to the full git SHA of a published release." >&2
  exit 1
fi
VERSION="${VERSION:-$(git rev-parse HEAD)}"
AWS_REGION="${AWS_REGION:-eu-central-1}"
AWS_PROFILE_ARG=(--region "$AWS_REGION")
if [[ -n "${AWS_PROFILE:-}" ]]; then
  AWS_PROFILE_ARG+=(--profile "$AWS_PROFILE")
fi

ACCOUNT_ID="$(aws "${AWS_PROFILE_ARG[@]}" sts get-caller-identity --query Account --output text)"
BUCKET="${FEETBAG_RUNTIME_BUCKET:-applauselab-feetbag-runtime-${ACCOUNT_ID}-${AWS_REGION}}"
RUNTIME_KEY="releases/${VERSION}/index.js"
MANIFEST_KEY="channels/${CHANNEL}.json"
PUBLIC_BASE_URL="${FEETBAG_RUNTIME_BASE_URL:-}"
PRESIGN_RUNTIME_URL="${PRESIGN_RUNTIME_URL:-false}"
PRESIGN_EXPIRES_IN="${PRESIGN_EXPIRES_IN:-43200}"
MODE="publish"
[[ "$PROMOTE_ONLY" == "true" ]] && MODE="promote-only"

if [[ "$PRESIGN_RUNTIME_URL" != "true" && "$PUBLIC_BASE_URL" != https://* ]]; then
  echo "Set FEETBAG_RUNTIME_BASE_URL to the HTTPS CloudFront origin, or enable PRESIGN_RUNTIME_URL." >&2
  exit 1
fi

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

summary() {
  local report
  report="### Feetbag runtime: ${CHANNEL}

| Channel | Version | Runtime SHA-256 | Mode | Verification |
| --- | --- | --- | --- | --- |
| \`${CHANNEL}\` | \`${VERSION}\` | \`${RUNTIME_SHA256}\` | ${MODE} | $1 |"
  echo "$report"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo "$report" >> "$GITHUB_STEP_SUMMARY"; fi
}

if [[ "$PROMOTE_ONLY" == "true" ]]; then
  # Promotion and rollback reuse the published bytes, so recovery never depends
  # on reproducing a historical build.
  RUNTIME_FILE="$TEMP_DIR/release.js"
  if ! aws "${AWS_PROFILE_ARG[@]}" s3api get-object --bucket "$BUCKET" --key "$RUNTIME_KEY" "$RUNTIME_FILE" >/dev/null || [[ ! -s "$RUNTIME_FILE" ]]; then
    echo "Cannot promote: published release s3://${BUCKET}/${RUNTIME_KEY} is missing or unreadable. Channel unchanged." >&2
    exit 1
  fi
else
  if [[ "$VERSION" != "$(git rev-parse HEAD)" ]]; then
    echo "VERSION must match the checked-out source commit." >&2
    exit 1
  fi
  if [[ -z "${RUNTIME_FILE:-}" ]]; then
    git diff --quiet HEAD -- src package.json bun.lock scripts LICENSE THIRD_PARTY_NOTICES.md || { echo "Commit runtime changes before publication." >&2; exit 1; }
    bun run build
  fi
  RUNTIME_FILE="${RUNTIME_FILE:-dist/runtime/index.js}"
  test -s "$RUNTIME_FILE"

  if ! aws "${AWS_PROFILE_ARG[@]}" s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
    if [[ "$AWS_REGION" == "us-east-1" ]]; then
      aws "${AWS_PROFILE_ARG[@]}" s3api create-bucket --bucket "$BUCKET" --region "$AWS_REGION"
    else
      aws "${AWS_PROFILE_ARG[@]}" s3api create-bucket --bucket "$BUCKET" --region "$AWS_REGION" --create-bucket-configuration LocationConstraint="$AWS_REGION"
    fi
  fi

  aws "${AWS_PROFILE_ARG[@]}" s3api put-public-access-block \
    --bucket "$BUCKET" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

  aws "${AWS_PROFILE_ARG[@]}" s3api put-bucket-cors \
    --bucket "$BUCKET" \
    --cors-configuration '{"CORSRules":[{"AllowedHeaders":["*"],"AllowedMethods":["GET","HEAD"],"AllowedOrigins":["*"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":3000}]}'

  # Conditional creation is atomic: rerunning a release may reuse identical bytes,
  # but can never replace an existing release, even if another publisher races us.
  if ! aws "${AWS_PROFILE_ARG[@]}" s3api put-object --bucket "$BUCKET" --key "$RUNTIME_KEY" \
    --body "$RUNTIME_FILE" --if-none-match '*' \
    --content-type "text/javascript; charset=utf-8" \
    --cache-control "public, max-age=31536000, immutable"; then
    aws "${AWS_PROFILE_ARG[@]}" s3api get-object --bucket "$BUCKET" --key "$RUNTIME_KEY" "$TEMP_DIR/existing.js" >/dev/null
    if ! cmp -s "$RUNTIME_FILE" "$TEMP_DIR/existing.js"; then
      echo "Immutable release already exists with different bytes: $RUNTIME_KEY" >&2
      exit 1
    fi
  fi
fi
RUNTIME_SHA256="$(sha256 "$RUNTIME_FILE")"

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  RUNTIME_URL="$(aws "${AWS_PROFILE_ARG[@]}" s3 presign "s3://${BUCKET}/${RUNTIME_KEY}" --expires-in "$PRESIGN_EXPIRES_IN")"
else
  RUNTIME_URL="${PUBLIC_BASE_URL%/}/${RUNTIME_KEY}"
fi
MANIFEST_FILE="$TEMP_DIR/manifest.json"
MANIFEST_FILE="$MANIFEST_FILE" node -e 'const fs = require("fs"); const [channel, version, runtimeUrl] = process.argv.slice(1); fs.writeFileSync(process.env.MANIFEST_FILE, JSON.stringify({ channel, version, runtimeUrl }, null, 2) + "\n");' "$CHANNEL" "$VERSION" "$RUNTIME_URL"

# Automatic deployments share a channel mutex in Actions. Check freshness inside
# that mutex immediately before promotion, so a queued old run cannot roll back.
if [[ "$PROMOTE_ONLY" != "true" && "${REQUIRE_MAIN_HEAD:-false}" == "true" ]]; then
  MAIN_SHA="$(git ls-remote --exit-code origin refs/heads/main | cut -f1)"
  if [[ "$VERSION" != "$MAIN_SHA" ]]; then
    echo "Skipping stale channel promotion: $VERSION (main is $MAIN_SHA)"
    summary "skipped: stale, main is \`$MAIN_SHA\`; channel unchanged"
    exit 0
  fi
fi

# Keep the current manifest as the restore point. Only a confirmed missing key
# may proceed without one; an unreadable manifest must not be overwritten blindly.
PREVIOUS_MANIFEST="$TEMP_DIR/previous.json"
if ! aws "${AWS_PROFILE_ARG[@]}" s3api get-object --bucket "$BUCKET" --key "$MANIFEST_KEY" "$PREVIOUS_MANIFEST" >/dev/null 2>"$TEMP_DIR/previous.err"; then
  if ! grep -q NoSuchKey "$TEMP_DIR/previous.err"; then
    cat "$TEMP_DIR/previous.err" >&2
    echo "Cannot read current s3://${BUCKET}/${MANIFEST_KEY} as a restore point. Channel unchanged." >&2
    exit 1
  fi
  rm -f "$PREVIOUS_MANIFEST"
fi

write_manifest() {
  aws "${AWS_PROFILE_ARG[@]}" s3 cp "$1" "s3://${BUCKET}/${MANIFEST_KEY}" \
    --content-type "application/json; charset=utf-8" \
    --cache-control "no-store" || return
  if [[ -n "${CLOUDFRONT_DISTRIBUTION_ID:-}" ]]; then
    aws "${AWS_PROFILE_ARG[@]}" cloudfront create-invalidation \
      --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
      --paths "/${MANIFEST_KEY}"
  fi
}

write_manifest "$MANIFEST_FILE"

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  echo "Delivery verification skipped: presigned manifests have no public base URL."
  VERIFICATION="skipped (presigned URL)"
elif [[ "${SKIP_DELIVERY_VERIFICATION:-false}" == "true" ]]; then
  echo "Delivery verification skipped: SKIP_DELIVERY_VERIFICATION=true."
  VERIFICATION="skipped (SKIP_DELIVERY_VERIFICATION)"
else
  if [[ -n "${RUNTIME_VERIFIER:-}" ]]; then
    read -r -a VERIFIER <<< "$RUNTIME_VERIFIER"
  else
    VERIFIER=(python3 "$(dirname "$0")/verify-runtime-host.py")
  fi
  if "${VERIFIER[@]}" "$PUBLIC_BASE_URL" "$VERSION" "$CHANNEL" --expected-sha256 "$RUNTIME_SHA256" --retries 5 --retry-delay 6; then
    VERIFICATION="passed"
  elif [[ ! -f "$PREVIOUS_MANIFEST" ]]; then
    echo "Delivery verification FAILED for ${CHANNEL} -> ${VERSION}. There was no previous manifest, so s3://${BUCKET}/${MANIFEST_KEY} still points at this unverified release." >&2
    summary "FAILED; no previous manifest, channel left on this release"
    exit 1
  elif write_manifest "$PREVIOUS_MANIFEST"; then
    echo "Delivery verification FAILED for ${CHANNEL} -> ${VERSION}. Restored the previous manifest at s3://${BUCKET}/${MANIFEST_KEY}." >&2
    summary "FAILED; restored previous manifest"
    exit 1
  else
    echo "Delivery verification FAILED for ${CHANNEL} -> ${VERSION}, and restoring the previous manifest also FAILED. s3://${BUCKET}/${MANIFEST_KEY} points at this unverified release." >&2
    summary "FAILED; restoring previous manifest FAILED"
    exit 1
  fi
fi

cat <<EOF
Deployed Feetbag runtime
Bucket: s3://${BUCKET}
Channel: ${CHANNEL}
Version: ${VERSION}
Manifest: s3://${BUCKET}/${MANIFEST_KEY}
Runtime: s3://${BUCKET}/${RUNTIME_KEY}
Runtime URL in manifest: ${RUNTIME_URL}
EOF

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  echo "Signed manifest URL: $(aws "${AWS_PROFILE_ARG[@]}" s3 presign "s3://${BUCKET}/${MANIFEST_KEY}" --expires-in "$PRESIGN_EXPIRES_IN")"
fi
summary "$VERIFICATION"
