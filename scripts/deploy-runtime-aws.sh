#!/usr/bin/env bash
set -euo pipefail

CHANNEL="${CHANNEL:-staging}"
VERSION="${VERSION:-$(git rev-parse HEAD)}"
AWS_REGION="${AWS_REGION:-eu-central-1}"
AWS_PROFILE_ARG=()
if [[ -n "${AWS_PROFILE:-}" ]]; then
  AWS_PROFILE_ARG=(--profile "$AWS_PROFILE")
fi

ACCOUNT_ID="$(aws "${AWS_PROFILE_ARG[@]}" sts get-caller-identity --query Account --output text)"
BUCKET="${FEETBAG_RUNTIME_BUCKET:-applauselab-feetbag-runtime-${ACCOUNT_ID}-${AWS_REGION}}"
RUNTIME_KEY="releases/${VERSION}/index.js"
MANIFEST_KEY="channels/${CHANNEL}.json"
PUBLIC_BASE_URL="${FEETBAG_RUNTIME_BASE_URL:-s3://${BUCKET}}"
PRESIGN_RUNTIME_URL="${PRESIGN_RUNTIME_URL:-false}"
PRESIGN_EXPIRES_IN="${PRESIGN_EXPIRES_IN:-43200}"

bun run build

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

aws "${AWS_PROFILE_ARG[@]}" s3 cp dist/runtime/index.js "s3://${BUCKET}/${RUNTIME_KEY}" \
  --content-type "text/javascript; charset=utf-8" \
  --cache-control "public, max-age=31536000, immutable"

if [[ "$PRESIGN_RUNTIME_URL" == "true" ]]; then
  RUNTIME_URL="$(aws "${AWS_PROFILE_ARG[@]}" s3 presign "s3://${BUCKET}/${RUNTIME_KEY}" --expires-in "$PRESIGN_EXPIRES_IN")"
else
  RUNTIME_URL="${PUBLIC_BASE_URL%/}/${RUNTIME_KEY}"
fi
MANIFEST_FILE="$(mktemp)"
MANIFEST_FILE="$MANIFEST_FILE" node -e 'const fs = require("fs"); const [channel, version, runtimeUrl] = process.argv.slice(1); fs.writeFileSync(process.env.MANIFEST_FILE, JSON.stringify({ channel, version, runtimeUrl }, null, 2) + "\n");' "$CHANNEL" "$VERSION" "$RUNTIME_URL"

aws "${AWS_PROFILE_ARG[@]}" s3 cp "$MANIFEST_FILE" "s3://${BUCKET}/${MANIFEST_KEY}" \
  --content-type "application/json; charset=utf-8" \
  --cache-control "no-store"

rm -f "$MANIFEST_FILE"

if [[ -n "${CLOUDFRONT_DISTRIBUTION_ID:-}" ]]; then
  aws "${AWS_PROFILE_ARG[@]}" cloudfront create-invalidation \
    --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
    --paths "/${MANIFEST_KEY}"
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
