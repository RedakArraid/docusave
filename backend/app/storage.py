from __future__ import annotations

import asyncio
import logging
from functools import lru_cache
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.config import get_settings

logger = logging.getLogger("secupapper.storage")


@lru_cache(maxsize=1)
def _client():
    s = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=s.s3_endpoint_url or None,
        aws_access_key_id=s.s3_access_key or None,
        aws_secret_access_key=s.s3_secret_key or None,
        region_name=s.s3_region,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=5,
            read_timeout=30,
            retries={"max_attempts": 3},
        ),
    )


def _ensure_buckets_sync() -> None:
    s = get_settings()
    c = _client()
    for bucket in (s.s3_bucket_quarantine, s.s3_bucket_vault, s.s3_bucket_archive):
        try:
            c.head_bucket(Bucket=bucket)
        except ClientError:
            try:
                c.create_bucket(Bucket=bucket)
                logger.info("Created S3 bucket %s", bucket)
            except ClientError:
                pass


def _put_sync(bucket: str, key: str, data: bytes, content_type: str = "application/octet-stream") -> str | None:
    res = _client().put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
    return res.get("VersionId")


def _get_sync(bucket: str, key: str, version_id: str | None = None) -> bytes:
    args: dict[str, Any] = {"Bucket": bucket, "Key": key}
    if version_id:
        args["VersionId"] = version_id
    return _client().get_object(**args)["Body"].read()


def _delete_sync(bucket: str, key: str, version_id: str | None = None) -> None:
    args: dict[str, Any] = {"Bucket": bucket, "Key": key}
    if version_id:
        args["VersionId"] = version_id
    _client().delete_object(**args)


def _list_keys_sync(bucket: str, prefix: str) -> list[str]:
    res = _client().list_objects_v2(Bucket=bucket, Prefix=prefix)
    return sorted(obj["Key"] for obj in res.get("Contents", []))


def _check_sync() -> bool:
    s = get_settings()
    _client().head_bucket(Bucket=s.s3_bucket_vault)
    return True


async def ensure_buckets() -> None:
    await asyncio.to_thread(_ensure_buckets_sync)


async def put_bytes(bucket: str, key: str, data: bytes, content_type: str = "application/octet-stream") -> str | None:
    return await asyncio.to_thread(_put_sync, bucket, key, data, content_type)


async def get_bytes(bucket: str, key: str, version_id: str | None = None) -> bytes:
    return await asyncio.to_thread(_get_sync, bucket, key, version_id)


async def delete_object(bucket: str, key: str, version_id: str | None = None) -> None:
    await asyncio.to_thread(_delete_sync, bucket, key, version_id)


async def list_keys(bucket: str, prefix: str) -> list[str]:
    return await asyncio.to_thread(_list_keys_sync, bucket, prefix)


async def check_storage() -> bool:
    return await asyncio.to_thread(_check_sync)
