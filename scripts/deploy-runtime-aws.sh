#!/usr/bin/env bash
set -euo pipefail

CHANNEL="${CHANNEL:-staging}"
PROMOTE_ONLY="${PROMOTE_ONLY:-false}"
MODE="publish"
[[ "$PROMOTE_ONLY" == "true" ]] && MODE="promote-only"
PUBLIC_BASE_URL="${FEETBAG_RUNTIME_BASE_URL:-}"
PRESIGN_RUNTIME_URL="${PRESIGN_RUNTIME_URL:-false}"
PRESIGN_EXPIRES_IN="${PRESIGN_EXPIRES_IN:-43200}"
PROMOTED=false
PREVIOUS_VERSION=""
CHANNEL_AT_RISK=false
RUNTIME_SHA256=""

TEMP_DIR="$(mktemp -d)"
output() {
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "$1=$2" >> "$GITHUB_OUTPUT"; fi
}
# Outputs drive the workflow's smoke test and its rollback, so write them on every
# exit. Rolling back to the same version would be meaningless, so it is omitted.
finish() {
  output promoted "$PROMOTED"
  output previous_version "$([[ "$PREVIOUS_VERSION" == "${VERSION:-}" ]] || echo "$PREVIOUS_VERSION")"
  rm -rf "$TEMP_DIR"
}
trap finish EXIT

# A cancelled run restores the channel if it was left on an unverified release.
interrupted() {
  trap - INT TERM
  if [[ "$CHANNEL_AT_RISK" == "true" ]]; then
    recover "interrupted by $1" "$2"
  elif [[ "$PROMOTED" == "true" ]]; then
    echo "Interrupted by $1 after the channel was promoted and verified." >&2
  else
    echo "Interrupted by $1 before the channel manifest was written. Channel unchanged." >&2
  fi
  exit "$2"
}
trap 'interrupted SIGINT 130' INT
trap 'interrupted SIGTERM 143' TERM

if [[ ! "$CHANNEL" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  echo "CHANNEL must match ^[a-z0-9][a-z0-9-]*\$." >&2
  exit 1
fi
if [[ "$PROMOTE_ONLY" == "true" && ! "${VERSION:-}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "PROMOTE_ONLY requires VERSION set to the full git SHA of a published release." >&2
  exit 1
fi
VERSION="${VERSION:-$(git rev-parse HEAD)}"

summary() {
  local report
  report="### Feetbag runtime: ${CHANNEL}

| Channel | Version | Runtime SHA-256 | Mode | Verification |
| --- | --- | --- | --- | --- |
| \`${CHANNEL}\` | \`${VERSION}\` | \`${RUNTIME_SHA256:-n/a}\` | ${MODE} | $1 |"
  echo "$report"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo "$report" >> "$GITHUB_STEP_SUMMARY"; fi
}

fail() {
  echo "$1" >&2
  summary "FAILED: $2"
  exit 1
}

if [[ "$PRESIGN_RUNTIME_URL" != "true" && "$PUBLIC_BASE_URL" != https://* ]]; then
  fail "Set FEETBAG_RUNTIME_BASE_URL to the HTTPS CloudFront origin, or enable PRESIGN_RUNTIME_URL." "no HTTPS base URL; channel unchanged"
fi

AWS_REGION="${AWS_REGION:-eu-central-1}"
AWS_PROFILE_ARG=(--region "$AWS_REGION")
if [[ -n "${AWS_PROFILE:-}" ]]; then
  AWS_PROFILE_ARG+=(--profile "$AWS_PROFILE")
fi

ACCOUNT_ID="$(aws "${AWS_PROFILE_ARG[@]}" sts get-caller-identity --query Account --output text)"
BUCKET="${FEETBAG_RUNTIME_BUCKET:-applauselab-feetbag-runtime-${ACCOUNT_ID}-${AWS_REGION}}"
RUNTIME_KEY="releases/${VERSION}/index.js"
MANIFEST_KEY="channels/${CHANNEL}.json"

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

if [[ "$PROMOTE_ONLY" == "true" ]]; then
  # Promotion and rollback reuse the published bytes, so recovery never depends
  # on reproducing a historical build.
  RUNTIME_FILE="$TEMP_DIR/release.js"
  if ! aws "${AWS_PROFILE_ARG[@]}" s3api get-object --bucket "$BUCKET" --key "$RUNTIME_KEY" "$RUNTIME_FILE" >/dev/null || [[ ! -s "$RUNTIME_FILE" ]]; then
    fail "Cannot promote: published release s3://${BUCKET}/${RUNTIME_KEY} is missing or unreadable. Channel unchanged." "release missing or unreadable; channel unchanged"
  fi
else
  if [[ "$VERSION" != "$(git rev-parse HEAD)" ]]; then
    fail "VERSION must match the checked-out source commit." "VERSION is not the checked-out commit; channel unchanged"
  fi
  if [[ -z "${RUNTIME_FILE:-}" ]]; then
    git diff --quiet HEAD -- src package.json bun.lock scripts LICENSE THIRD_PARTY_NOTICES.md || fail "Commit runtime changes before publication." "uncommitted runtime changes; channel unchanged"
    bun run build
  fi
  RUNTIME_FILE="${RUNTIME_FILE:-dist/runtime/index.js}"
  test -s "$RUNTIME_FILE" || fail "Runtime file is missing or empty: $RUNTIME_FILE" "runtime file missing; channel unchanged"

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
      RUNTIME_SHA256="$(sha256 "$RUNTIME_FILE")"
      fail "Immutable release already exists with different bytes: $RUNTIME_KEY" "release exists with different bytes; channel unchanged"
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
if aws "${AWS_PROFILE_ARG[@]}" s3api get-object --bucket "$BUCKET" --key "$MANIFEST_KEY" "$PREVIOUS_MANIFEST" >/dev/null 2>"$TEMP_DIR/previous.err"; then
  PREVIOUS_VERSION="$(node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version; if (typeof v === "string") process.stdout.write(v); } catch {}' "$PREVIOUS_MANIFEST")"
elif grep -q NoSuchKey "$TEMP_DIR/previous.err"; then
  rm -f "$PREVIOUS_MANIFEST"
else
  cat "$TEMP_DIR/previous.err" >&2
  fail "Cannot read current s3://${BUCKET}/${MANIFEST_KEY} as a restore point. Channel unchanged." "current manifest unreadable; channel unchanged"
fi

verify() {
  local verifier
  if [[ -n "${RUNTIME_VERIFIER:-}" ]]; then
    read -r -a verifier <<< "$RUNTIME_VERIFIER"
  else
    verifier=(python3 "$(dirname "$0")/verify-runtime-host.py")
  fi
  "${verifier[@]}" "$PUBLIC_BASE_URL" "$VERSION" "$@" --expected-sha256 "$RUNTIME_SHA256" --retries 5 --retry-delay 6
}

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  echo "Delivery verification skipped: presigned manifests have no public base URL."
  VERIFICATION="skipped (presigned URL)"
elif [[ "${SKIP_DELIVERY_VERIFICATION:-false}" == "true" ]]; then
  echo "Delivery verification skipped: SKIP_DELIVERY_VERIFICATION=true."
  VERIFICATION="skipped (SKIP_DELIVERY_VERIFICATION)"
else
  VERIFICATION="passed (release and channel)"
  # Prove the public origin serves exactly these bytes before any app is pointed at them.
  if ! verify --release-only; then
    fail "Release verification FAILED for ${RUNTIME_KEY} before promotion. Channel unchanged." "release check before promotion; channel unchanged"
  fi
fi

# Returns 1 when the manifest write failed (it may or may not have landed) and
# 2 when the manifest was written but the CloudFront invalidation failed.
write_manifest() {
  aws "${AWS_PROFILE_ARG[@]}" s3 cp "$1" "s3://${BUCKET}/${MANIFEST_KEY}" \
    --content-type "application/json; charset=utf-8" \
    --cache-control "no-store" || return 1
  if [[ -n "${CLOUDFRONT_DISTRIBUTION_ID:-}" ]]; then
    aws "${AWS_PROFILE_ARG[@]}" cloudfront create-invalidation \
      --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
      --paths "/${MANIFEST_KEY}" || return 2
  fi
}

recover() {
  local reason="$1" code="$2" status=0 unverified
  unverified="s3://${BUCKET}/${MANIFEST_KEY} may still point at unverified release ${VERSION}"
  # Finish restoring even if the run is cancelled again meanwhile.
  trap '' INT TERM
  CHANNEL_AT_RISK=false
  if [[ ! -f "$PREVIOUS_MANIFEST" ]]; then
    echo "PROMOTION FAILED (${reason}). There was no previous manifest to restore: ${unverified}." >&2
    summary "FAILED (${reason}); no previous manifest, channel may be on this unverified release"
  elif [[ "$PREVIOUS_VERSION" == "$VERSION" ]]; then
    echo "PROMOTION FAILED (${reason}). The previous manifest already pointed at ${VERSION}, so there is nothing to restore: ${unverified}. Promote a known-good SHA." >&2
    summary "FAILED (${reason}); previous manifest was this same version, channel remains on this unverified release"
  else
    write_manifest "$PREVIOUS_MANIFEST" || status=$?
    case "$status" in
      0)
        echo "PROMOTION FAILED (${reason}). Restored the previous manifest (${PREVIOUS_VERSION}) at s3://${BUCKET}/${MANIFEST_KEY}." >&2
        summary "FAILED (${reason}); restored previous manifest \`${PREVIOUS_VERSION}\`" ;;
      2)
        echo "PROMOTION FAILED (${reason}). Restored the previous manifest (${PREVIOUS_VERSION}), but its CloudFront invalidation FAILED; cached copies of the manifest may still serve ${VERSION}." >&2
        summary "FAILED (${reason}); restored previous manifest \`${PREVIOUS_VERSION}\`, invalidation failed" ;;
      *)
        echo "PROMOTION FAILED (${reason}), and restoring the previous manifest (${PREVIOUS_VERSION}) also FAILED: ${unverified}." >&2
        summary "FAILED (${reason}); restoring previous manifest FAILED, channel may be on this unverified release" ;;
    esac
  fi
  exit "$code"
}

CHANNEL_AT_RISK=true
STATUS=0
write_manifest "$MANIFEST_FILE" || STATUS=$?
if [[ "$STATUS" == 1 ]]; then
  recover "manifest write failed" 1
elif [[ "$STATUS" == 2 ]]; then
  recover "manifest written but CloudFront invalidation failed" 1
fi
if [[ "$VERIFICATION" == passed* ]] && ! verify "$CHANNEL"; then
  recover "channel verification failed" 1
fi
CHANNEL_AT_RISK=false
PROMOTED=true

cat <<EOF
Deployed Feetbag runtime
Bucket: s3://${BUCKET}
Channel: ${CHANNEL}
Version: ${VERSION}
Previous version: ${PREVIOUS_VERSION:-none}
Manifest: s3://${BUCKET}/${MANIFEST_KEY}
Runtime: s3://${BUCKET}/${RUNTIME_KEY}
Runtime URL in manifest: ${RUNTIME_URL}
EOF

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  echo "Signed manifest URL: $(aws "${AWS_PROFILE_ARG[@]}" s3 presign "s3://${BUCKET}/${MANIFEST_KEY}" --expires-in "$PRESIGN_EXPIRES_IN")"
fi
summary "$VERIFICATION"
