from alembic import op

revision = "c92e6f31a842"
down_revision = "b817c9e2a741"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE OR REPLACE FUNCTION public.claim_outbox_events(
            p_limit INTEGER
        )
        RETURNS SETOF public.outbox_events
        LANGUAGE SQL
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            WITH exhausted AS (
                UPDATE public.outbox_events
                SET
                    status = 'dead',
                    last_error = COALESCE(
                        last_error,
                        'Maximum dispatch attempts exceeded after lease expiry.'
                    )
                WHERE
                    status = 'dispatching'
                    AND available_at <= NOW()
                    AND attempts >= 10
                RETURNING id
            ),
            selected AS (
                SELECT id
                FROM public.outbox_events
                WHERE
                    (
                        status = 'pending'
                        OR status = 'dispatching'
                    )
                    AND available_at <= NOW()
                    AND attempts < 10
                ORDER BY created_at, id
                LIMIT GREATEST(p_limit, 0)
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


def downgrade():
    # Restore the original claim behavior.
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