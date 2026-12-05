"""S3-compatible file storage (RustFS on the VPS; any S3 server works). Files are private; access is only via
short-lived signed URLs."""

import time
from functools import lru_cache

import boto3
from botocore.client import Config

from app.config import get_settings


@lru_cache
def _client(public: bool = False):
    s = get_settings()
    endpoint = (s.s3_public_endpoint_url or s.s3_endpoint_url) if public else s.s3_endpoint_url
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=s.s3_access_key,
        aws_secret_access_key=s.s3_secret_key,
        region_name=s.s3_region,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def ensure_bucket(attempts: int = 30, delay: float = 2.0) -> None:
    """Create the bucket if needed. Waits for the storage server, which may still be starting."""
    s = get_settings()
    c = _client()
    for i in range(attempts):
        try:
            existing = {b["Name"] for b in c.list_buckets().get("Buckets", [])}
            break
        except Exception:
            if i == attempts - 1:
                raise
            time.sleep(delay)
    if s.s3_bucket not in existing:
        c.create_bucket(Bucket=s.s3_bucket)


def presign_put(key: str, content_type: str, expires: int | None = None) -> str:
    s = get_settings()
    return _client(public=True).generate_presigned_url(
        "put_object",
        Params={"Bucket": s.s3_bucket, "Key": key, "ContentType": content_type},
        ExpiresIn=expires or s.signed_url_seconds,
    )


def presign_get(key: str, expires: int | None = None) -> str:
    s = get_settings()
    return _client(public=True).generate_presigned_url(
        "get_object", Params={"Bucket": s.s3_bucket, "Key": key}, ExpiresIn=expires or s.signed_url_seconds
    )


def head(key: str) -> dict | None:
    s = get_settings()
    try:
        return _client().head_object(Bucket=s.s3_bucket, Key=key)
    except Exception:
        return None


def get_bytes(key: str) -> bytes:
    s = get_settings()
    return _client().get_object(Bucket=s.s3_bucket, Key=key)["Body"].read()


def put_bytes(key: str, data: bytes, content_type: str | None = None) -> None:
    s = get_settings()
    _client().put_object(Bucket=s.s3_bucket, Key=key, Body=data, ContentType=content_type or "application/octet-stream")


def list_objects(prefix: str) -> list[tuple[str, object]]:
    """(key, last_modified) for every object under prefix, oldest first."""
    s = get_settings()
    c = _client()
    out, token = [], None
    while True:
        kw = {"Bucket": s.s3_bucket, "Prefix": prefix, **({"ContinuationToken": token} if token else {})}
        r = c.list_objects_v2(**kw)
        out += [(o["Key"], o["LastModified"]) for o in r.get("Contents", [])]
        if not r.get("IsTruncated"):
            break
        token = r["NextContinuationToken"]
    return sorted(out, key=lambda x: x[1])
