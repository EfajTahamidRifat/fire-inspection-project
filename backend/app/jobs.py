"""Background jobs (RQ on Redis). AI and transcription never run inside a web request."""

from collections.abc import Callable
from functools import lru_cache

from redis import Redis
from rq import Queue, Retry

from app.config import get_settings


@lru_cache
def queue() -> Queue:
    return Queue("default", connection=Redis.from_url(get_settings().redis_url))


def enqueue(fn: Callable, *args, **kwargs) -> None:
    if get_settings().run_jobs_inline:
        fn(*args, **kwargs)
        return
    queue().enqueue(fn, *args, retry=Retry(max=2, interval=[30, 120]), job_timeout=900, **kwargs)
