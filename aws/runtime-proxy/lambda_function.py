import base64
import json
import os

import boto3

s3 = boto3.client("s3")

BUCKET = os.environ["FEETBAG_RUNTIME_BUCKET"]
ACCESS_TOKEN = os.environ.get("FEETBAG_ACCESS_TOKEN", "")
ALLOWED_ORIGINS = [item.strip() for item in os.environ.get("FEETBAG_ALLOWED_ORIGINS", "*").split(",") if item.strip()]


def handler(event, _context):
    origin = (event.get("headers") or {}).get("origin", "")
    if ACCESS_TOKEN and not authorized(event):
        return response(401, "Unauthorized", "text/plain; charset=utf-8", origin)

    key = object_key(event)
    if not allowed_key(key):
        return response(404, "Not found", "text/plain; charset=utf-8", origin)

    try:
        obj = s3.get_object(Bucket=BUCKET, Key=key)
    except s3.exceptions.NoSuchKey:
        return response(404, "Not found", "text/plain; charset=utf-8", origin)

    body = obj["Body"].read()
    content_type = obj.get("ContentType") or content_type_for(key)
    is_text = content_type.startswith("application/json") or content_type.startswith("text/")
    return response(200, body.decode("utf-8") if is_text else base64.b64encode(body).decode("ascii"), content_type, origin, not is_text)


def authorized(event):
    headers = event.get("headers") or {}
    query = event.get("queryStringParameters") or {}
    auth = headers.get("authorization", "")
    token = headers.get("x-feetbag-token") or query.get("token")
    return token == ACCESS_TOKEN or auth == f"Bearer {ACCESS_TOKEN}"


def object_key(event):
    path = event.get("rawPath") or event.get("path") or "/"
    return path.lstrip("/")


def allowed_key(key):
    return (key.startswith("channels/") and key.endswith(".json")) or (key.startswith("releases/") and key.endswith("/index.js"))


def content_type_for(key):
    if key.endswith(".json"):
        return "application/json; charset=utf-8"
    if key.endswith(".js"):
        return "text/javascript; charset=utf-8"
    return "application/octet-stream"


def response(status, body, content_type, origin, is_base64=False):
    headers = {
        "content-type": content_type,
        "cache-control": "no-store" if content_type.startswith("application/json") else "public, max-age=31536000, immutable",
        "access-control-allow-methods": "GET,HEAD,OPTIONS",
        "access-control-allow-headers": "authorization,content-type,x-feetbag-token",
    }
    headers["access-control-allow-origin"] = cors_origin(origin)
    return {
        "statusCode": status,
        "headers": headers,
        "body": body,
        "isBase64Encoded": is_base64,
    }


def cors_origin(origin):
    if "*" in ALLOWED_ORIGINS:
        return "*"
    if origin in ALLOWED_ORIGINS:
        return origin
    return ALLOWED_ORIGINS[0] if ALLOWED_ORIGINS else "*"
