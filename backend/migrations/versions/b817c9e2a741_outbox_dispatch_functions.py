from alembic import op

revision = "b817c9e2a741"
down_revision = "1de62710d2db"
branch_labels = None
depends_on = None


def upgrade():
    # Claim pending events safely.
    # SKIP LOCKED allows multiple dispatchers without claiming
    # the same event simultaneously.
    op.execute("""
        CREATE OR REPLACE FUNCTION public.claim_outbox_events(
            p_limit INTEGER
        )
        RETURNS SETOF public.outbox_events
        LANGUAGE SQL
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            WITH selected AS (
                SELECT id
                FROM public.outbox_events
                WHERE
                    (
                        status = 'pending'
                        OR status = 'dispatching'
                    )
                    AND available_at <= NOW()
                    AND attempts < 10
                ORDER BY created_at
                LIMIT p_limit
                FOR UPDATE SKIP LOCKED
            )
            UPDATE public.outbox_events AS event
            SET
                status = 'dispatching',
                attempts = event.attempts + 1,
                available_at = NOW() + INTERVAL '120 seconds'
            FROM selected
            WHERE event.id = selected.id
            RETURNING event.*;
        $$;
    """)

    # Mark an event as successfully dispatched.
    op.execute("""
        CREATE OR REPLACE FUNCTION public.mark_outbox_dispatched(
            p_event_id UUID
        )
        RETURNS VOID
        LANGUAGE SQL
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            UPDATE public.outbox_events
            SET
                status = 'dispatched',
                dispatched_at = NOW(),
                last_error = NULL
            WHERE
                id = p_event_id
                AND status = 'dispatching';
        $$;
    """)

    # Release an event for retry or mark it dead after 10 attempts.
    op.execute("""
        CREATE OR REPLACE FUNCTION public.release_outbox_event(
            p_event_id UUID,
            p_error TEXT,
            p_retry_seconds INTEGER
        )
        RETURNS VOID
        LANGUAGE SQL
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            UPDATE public.outbox_events
            SET
                status = CASE
                    WHEN attempts >= 10 THEN 'dead'
                    ELSE 'pending'
                END,
                available_at = NOW()
                    + make_interval(
                        secs => GREATEST(p_retry_seconds, 1)
                    ),
                last_error = LEFT(p_error, 2000)
            WHERE
                id = p_event_id
                AND status = 'dispatching';
        $$;
    """)

    # Only the application database role can execute these functions.
    op.execute("""
        REVOKE ALL ON FUNCTION
            public.claim_outbox_events(INTEGER) FROM PUBLIC;
    """)

    op.execute("""
        REVOKE ALL ON FUNCTION
            public.mark_outbox_dispatched(UUID) FROM PUBLIC;
    """)

    op.execute("""
        REVOKE ALL ON FUNCTION
            public.release_outbox_event(UUID, TEXT, INTEGER) FROM PUBLIC;
    """)

    op.execute("""
        GRANT EXECUTE ON FUNCTION
            public.claim_outbox_events(INTEGER) TO app_user;
    """)

    op.execute("""
        GRANT EXECUTE ON FUNCTION
            public.mark_outbox_dispatched(UUID) TO app_user;
    """)

    op.execute("""
        GRANT EXECUTE ON FUNCTION
            public.release_outbox_event(UUID, TEXT, INTEGER) TO app_user;
    """)


def downgrade():
    op.execute("""
        DROP FUNCTION IF EXISTS
            public.release_outbox_event(UUID, TEXT, INTEGER);
    """)

    op.execute("""
        DROP FUNCTION IF EXISTS
            public.mark_outbox_dispatched(UUID);
    """)

    op.execute("""
        DROP FUNCTION IF EXISTS
            public.claim_outbox_events(INTEGER);
    """)