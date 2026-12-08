import base64
import json
import os

import boto3

s3 = boto3.client("s3")

BUCKET = os.environ["FEETBAG_RUNTIME_BUCKET"]
ACCESS_TOKEN = os.environ.get("FEETBAG_ACCESS_TOKEN", "")


def handler(event, _context):
    if ACCESS_TOKEN and not authorized(event):
        return response(401, "Unauthorized", "text/plain; charset=utf-8")

    key = object_key(event)
    if not allowed_key(key):
        return response(404, "Not found", "text/plain; charset=utf-8")

    try:
        obj = s3.get_object(Bucket=BUCKET, Key=key)
    except s3.exceptions.NoSuchKey:
        return response(404, "Not found", "text/plain; charset=utf-8")

    body = obj["Body"].read()
    content_type = obj.get("ContentType") or content_type_for(key)
    is_text = content_type.startswith("application/json") or content_type.startswith("text/")
    return response(200, body.decode("utf-8") if is_text else base64.b64encode(body).decode("ascii"), content_type, not is_text)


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


def response(status, body, content_type, is_base64=False):
    headers = {
        "content-type": content_type,
        "cache-control": "public, max-age=31536000, immutable" if status == 200 and content_type.startswith("text/javascript") else "no-store",
    }
    return {
        "statusCode": status,
        "headers": headers,
        "body": body,
        "isBase64Encoded": is_base64,
    }
