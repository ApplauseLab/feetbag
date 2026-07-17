#!/usr/bin/env bash
set -euo pipefail

AWS_REGION="${AWS_REGION:-eu-central-1}"
AWS_PROFILE_ARG=()
if [[ -n "${AWS_PROFILE:-}" ]]; then
  AWS_PROFILE_ARG=(--profile "$AWS_PROFILE")
fi

ACCOUNT_ID="$(aws "${AWS_PROFILE_ARG[@]}" sts get-caller-identity --query Account --output text)"
BUCKET="${FEETBAG_RUNTIME_BUCKET:-applauselab-feetbag-runtime-${ACCOUNT_ID}-${AWS_REGION}}"
FUNCTION_NAME="${FEETBAG_RUNTIME_PROXY_FUNCTION:-feetbag-runtime-proxy}"
ROLE_NAME="${FEETBAG_RUNTIME_PROXY_ROLE:-FeetbagRuntimeProxyLambda}"
ZIP_FILE="$(mktemp -t feetbag-runtime-proxy.XXXXXX.zip)"
rm -f "$ZIP_FILE"

if ! aws "${AWS_PROFILE_ARG[@]}" iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws "${AWS_PROFILE_ARG[@]}" iam create-role \
    --role-name "$ROLE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
    --description "Feetbag runtime S3 proxy Lambda role" >/dev/null
fi

aws "${AWS_PROFILE_ARG[@]}" iam put-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-name FeetbagRuntimeProxyPolicy \
  --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"logs:CreateLogGroup\",\"logs:CreateLogStream\",\"logs:PutLogEvents\"],\"Resource\":\"arn:aws:logs:${AWS_REGION}:${ACCOUNT_ID}:*\"},{\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::${BUCKET}/channels/*\"},{\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::${BUCKET}/releases/*\"}]}"

ROLE_ARN="$(aws "${AWS_PROFILE_ARG[@]}" iam get-role --role-name "$ROLE_NAME" --query Role.Arn --output text)"
sleep 10

(cd aws/runtime-proxy && zip -q "$ZIP_FILE" lambda_function.py)

ENV_VARS="FEETBAG_RUNTIME_BUCKET=${BUCKET}"
if [[ -n "${FEETBAG_ACCESS_TOKEN:-}" ]]; then
  ENV_VARS="${ENV_VARS},FEETBAG_ACCESS_TOKEN=${FEETBAG_ACCESS_TOKEN}"
fi

CORS_CONFIG="$(node -e 'const origins = process.argv[1].split(",").map((value) => value.trim()).filter(Boolean); process.stdout.write(JSON.stringify({AllowOrigins: origins, AllowMethods: ["GET", "HEAD"], AllowHeaders: ["authorization", "content-type", "x-feetbag-token"], MaxAge: 300}));' "${FEETBAG_ALLOWED_ORIGINS:-*}")"

if aws "${AWS_PROFILE_ARG[@]}" lambda get-function --function-name "$FUNCTION_NAME" >/dev/null 2>&1; then
  aws "${AWS_PROFILE_ARG[@]}" lambda update-function-code \
    --function-name "$FUNCTION_NAME" \
    --zip-file "fileb://${ZIP_FILE}" >/dev/null
  aws "${AWS_PROFILE_ARG[@]}" lambda wait function-updated --function-name "$FUNCTION_NAME"
  aws "${AWS_PROFILE_ARG[@]}" lambda update-function-configuration \
    --function-name "$FUNCTION_NAME" \
    --runtime python3.12 \
    --handler lambda_function.handler \
    --timeout 10 \
    --environment "Variables={${ENV_VARS}}" >/dev/null
else
  aws "${AWS_PROFILE_ARG[@]}" lambda create-function \
    --function-name "$FUNCTION_NAME" \
    --runtime python3.12 \
    --handler lambda_function.handler \
    --role "$ROLE_ARN" \
    --timeout 10 \
    --zip-file "fileb://${ZIP_FILE}" \
    --environment "Variables={${ENV_VARS}}" >/dev/null
fi

aws "${AWS_PROFILE_ARG[@]}" lambda wait function-active --function-name "$FUNCTION_NAME"

if ! aws "${AWS_PROFILE_ARG[@]}" lambda get-function-url-config --function-name "$FUNCTION_NAME" >/dev/null 2>&1; then
  aws "${AWS_PROFILE_ARG[@]}" lambda create-function-url-config \
    --function-name "$FUNCTION_NAME" \
    --auth-type NONE \
    --cors "$CORS_CONFIG" >/dev/null
else
  aws "${AWS_PROFILE_ARG[@]}" lambda update-function-url-config \
    --function-name "$FUNCTION_NAME" \
    --cors "$CORS_CONFIG" >/dev/null
fi

aws "${AWS_PROFILE_ARG[@]}" lambda add-permission \
  --function-name "$FUNCTION_NAME" \
  --statement-id FeetbagRuntimeProxyFunctionUrlPublicInvoke \
  --action lambda:InvokeFunctionUrl \
  --principal "*" \
  --function-url-auth-type NONE >/dev/null 2>&1 || true

aws "${AWS_PROFILE_ARG[@]}" lambda add-permission \
  --function-name "$FUNCTION_NAME" \
  --statement-id FeetbagRuntimeProxyPublicInvokeFunction \
  --action lambda:InvokeFunction \
  --principal "*" >/dev/null 2>&1 || true

FUNCTION_URL="$(aws "${AWS_PROFILE_ARG[@]}" lambda get-function-url-config --function-name "$FUNCTION_NAME" --query FunctionUrl --output text)"
rm -f "$ZIP_FILE"

cat <<EOF
Deployed Feetbag runtime proxy
Function: ${FUNCTION_NAME}
Bucket: s3://${BUCKET}
URL: ${FUNCTION_URL}
Manifest URL: ${FUNCTION_URL}channels/staging.json
EOF
