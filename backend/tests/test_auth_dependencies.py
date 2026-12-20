import uuid

from unittest.mock import MagicMock, patch

from app.core.dependencies import get_current_user
from app.models.user import User


def test_get_current_user():
    user_id = uuid.uuid4()
    tenant_id = uuid.uuid4()

    token = "test-token"

    mock_user = MagicMock(spec=User)
    mock_user.id = user_id
    mock_user.tenant_id = tenant_id
    mock_user.is_active = True

    mock_db = MagicMock()

    mock_db.execute.return_value.scalar_one_or_none.return_value = mock_user

    with patch(
        "app.core.dependencies.decode_access_token",
        return_value={
            "sub": str(user_id),
            "tenant_id": str(tenant_id),
        },
    ), patch(
        "app.core.dependencies.set_tenant_context"
    ) as mock_set_context:

        result = get_current_user(
            token=token,
            db=mock_db,
        )

        assert result == mock_user

        mock_set_context.assert_called_once_with(
            mock_db,
            tenant_id,
        )