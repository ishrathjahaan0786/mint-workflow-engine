import os

from celery import Celery
from dotenv import load_dotenv

load_dotenv()

REDIS_URL = os.getenv(
    "REDIS_URL",
    "redis://localhost:6379/0",
)

RESULT_BACKEND = os.getenv(
    "CELERY_RESULT_BACKEND",
    "redis://localhost:6379/1",
)

celery_app = Celery(
    "mint_workflow_engine",
    broker=REDIS_URL,
    backend=RESULT_BACKEND,
    include=[
        "app.tasks.workflow_tasks",
        "app.tasks.outbox_tasks",
    ],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",

    timezone="UTC",
    enable_utc=True,

    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,

    broker_connection_retry_on_startup=True,
    task_track_started=True,
    result_expires=3600,

    beat_schedule={
        "dispatch-outbox-every-five-seconds": {
            "task": "app.tasks.outbox_tasks.dispatch_outbox_events",
            "schedule": 5.0,
        },
    },
)