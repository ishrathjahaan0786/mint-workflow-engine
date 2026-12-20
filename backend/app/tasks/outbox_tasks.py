import logging
import uuid

from celery import shared_task

from sqlalchemy import text

from app.core.celery_app import celery_app
from app.db.database import SessionLocal

logger = logging.getLogger(__name__)


@shared_task(
    name="app.tasks.outbox_tasks.dispatch_outbox_events",
)
def dispatch_outbox_events(batch_size: int = 20):
    """
    Dispatch pending outbox events to Celery.

    PostgreSQL functions handle:
    - Claiming events safely using SKIP LOCKED.
    - Marking successfully dispatched events.
    - Releasing failed events with retry delays.
    - Moving repeatedly failing events to dead status.
    """

    dispatched_count = 0

    try:
        # Claim events in a short database transaction.
        with SessionLocal.begin() as db:
            result = db.execute(
                text(
                    """
                    SELECT *
                    FROM public.claim_outbox_events(:batch_size)
                    """
                ),
                {"batch_size": batch_size},
            )

            events = [dict(row) for row in result.mappings().all()]

        for event in events:
            event_id = str(event["id"])
            tenant_id = str(event["tenant_id"])
            execution_id = str(event["execution_id"])

            try:
                # Publish the workflow execution task.
                # Using the outbox event ID as task_id helps identify
                # duplicate dispatches during troubleshooting.
                celery_app.send_task(
                    "app.tasks.workflow_tasks.execute_workflow_task",
                    args=[tenant_id, execution_id],
                    task_id=event_id,
                )

                # Mark the event dispatched only after publishing succeeds.
                with SessionLocal.begin() as db:
                    db.execute(
                        text(
                            """
                            SELECT public.mark_outbox_dispatched(
                                CAST(:event_id AS uuid)
                            )
                            """
                        ),
                        {"event_id": event_id},
                    )

                dispatched_count += 1

                logger.info(
                    "Dispatched outbox event %s for execution %s",
                    event_id,
                    execution_id,
                )

            except Exception as exc:
                logger.exception(
                    "Failed to dispatch outbox event %s",
                    event_id,
                )

                # Exponential retry delay, capped at 15 minutes.
                attempts = int(event.get("attempts") or 1)
                retry_seconds = min(5 * (2 ** max(attempts - 1, 0)), 900)

                try:
                    with SessionLocal.begin() as db:
                        db.execute(
                            text(
                                """
                                SELECT public.release_outbox_event(
                                    CAST(:event_id AS uuid),
                                    :error,
                                    :retry_seconds
                                )
                                """
                            ),
                            {
                                "event_id": event_id,
                                "error": str(exc)[:2000],
                                "retry_seconds": retry_seconds,
                            },
                        )

                except Exception:
                    logger.exception(
                        "Could not release outbox event %s",
                        event_id,
                    )

        return {
            "dispatched": dispatched_count,
            "claimed": len(events),
        }

    except Exception:
        logger.exception("Outbox dispatcher encountered an error")
        raise