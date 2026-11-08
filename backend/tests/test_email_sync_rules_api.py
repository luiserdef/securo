import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account
from app.models.email_sync_rule import EmailSyncRule
from app.models.user import User
from app.models.workspace import Workspace

pytestmark = pytest.mark.asyncio

SENDER = "alerts@bank.com"
SUBJECT = "Transaction notification"


def _payload(account_id, **overrides) -> dict:
    data = {
        "account_id": str(account_id),
        "sender": SENDER,
        "subject": SUBJECT,
    }
    data.update(overrides)
    return data


async def _create_rule(client: AsyncClient, headers: dict, account_id, **overrides) -> dict:
    response = await client.post(
        "/api/email-sync-rules",
        json=_payload(account_id, **overrides),
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _other_workspace_account(
    session: AsyncSession,
    user: User,
) -> tuple[Workspace, Account]:
    """Create a second workspace and an account in it for the same user."""
    workspace = Workspace(
        id=uuid.uuid4(),
        name="Other workspace",
        kind="personal",
        created_by_user_id=user.id,
        default_currency="USD",
        locale="en",
    )
    session.add(workspace)
    await session.flush()
    account = Account(
        id=uuid.uuid4(),
        user_id=user.id,
        workspace_id=workspace.id,
        name="Other checking",
        type="checking",
        balance=Decimal("0.00"),
        currency="USD",
    )
    session.add(account)
    await session.commit()
    await session.refresh(account)
    return workspace, account


async def test_list_rules_empty(client: AsyncClient, auth_headers):
    response = await client.get("/api/email-sync-rules", headers=auth_headers)

    assert response.status_code == 200
    assert response.json() == []


async def test_create_rule_returns_it_in_the_list(
    client: AsyncClient, auth_headers, test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    assert created["account_id"] == str(test_account.id)
    assert created["sender"] == SENDER
    assert created["subject"] == SUBJECT
    assert created["id"]

    response = await client.get("/api/email-sync-rules", headers=auth_headers)
    assert response.status_code == 200
    assert [rule["id"] for rule in response.json()] == [created["id"]]


async def test_create_rule_trims_sender_and_subject(
    client: AsyncClient, auth_headers, test_account,
):
    created = await _create_rule(
        client,
        auth_headers,
        test_account.id,
        sender="  alerts@bank.com  ",
        subject="  Transaction notification  ",
    )

    assert created["sender"] == SENDER
    assert created["subject"] == SUBJECT


@pytest.mark.parametrize("field", ["sender", "subject"])
async def test_create_rule_rejects_blank_fields_after_trimming(
    client: AsyncClient, auth_headers, test_account, field,
):
    response = await client.post(
        "/api/email-sync-rules",
        json=_payload(test_account.id, **{field: "   "}),
        headers=auth_headers,
    )

    assert response.status_code == 422


async def test_create_rule_rejects_unknown_account(
    client: AsyncClient, auth_headers,
):
    response = await client.post(
        "/api/email-sync-rules",
        json=_payload(uuid.uuid4()),
        headers=auth_headers,
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "Account not found in workspace"


async def test_create_rule_rejects_account_from_another_workspace(
    client: AsyncClient,
    auth_headers,
    session: AsyncSession,
    test_user: User,
):
    _, other_account = await _other_workspace_account(session, test_user)

    response = await client.post(
        "/api/email-sync-rules",
        json=_payload(other_account.id),
        headers=auth_headers,
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "Account not found in workspace"


async def test_create_rule_rejects_case_insensitive_duplicate(
    client: AsyncClient, auth_headers, test_account,
):
    await _create_rule(client, auth_headers, test_account.id)

    response = await client.post(
        "/api/email-sync-rules",
        json=_payload(
            test_account.id,
            sender="  ALERTS@BANK.COM ",
            subject=" transaction NOTIFICATION ",
        ),
        headers=auth_headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "An identical email sync rule already exists"


async def test_patch_updates_only_the_supplied_fields(
    client: AsyncClient, auth_headers, test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={"subject": "  Updated subject  "},
        headers=auth_headers,
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["subject"] == "Updated subject"
    assert body["sender"] == SENDER
    assert body["account_id"] == str(test_account.id)


async def test_patch_can_update_the_account(
    client: AsyncClient,
    auth_headers,
    session: AsyncSession,
    test_user: User,
    test_workspace,
    test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)
    other_account = Account(
        id=uuid.uuid4(),
        user_id=test_user.id,
        workspace_id=test_workspace.id,
        name="Second checking",
        type="checking",
        balance=Decimal("0.00"),
        currency="USD",
    )
    session.add(other_account)
    await session.commit()

    response = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={"account_id": str(other_account.id)},
        headers=auth_headers,
    )

    assert response.status_code == 200, response.text
    assert response.json()["account_id"] == str(other_account.id)
    assert response.json()["sender"] == SENDER
    assert response.json()["subject"] == SUBJECT


async def test_patch_with_empty_body_keeps_the_rule_unchanged(
    client: AsyncClient, auth_headers, test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={},
        headers=auth_headers,
    )

    assert response.status_code == 200, response.text
    assert response.json()["sender"] == created["sender"]
    assert response.json()["subject"] == created["subject"]
    assert response.json()["account_id"] == created["account_id"]


@pytest.mark.parametrize("field", ["sender", "subject"])
async def test_patch_rejects_blank_fields_after_trimming(
    client: AsyncClient, auth_headers, test_account, field,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={field: "   "},
        headers=auth_headers,
    )

    assert response.status_code == 422


async def test_patch_rejects_unknown_account(
    client: AsyncClient, auth_headers, test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={"account_id": str(uuid.uuid4())},
        headers=auth_headers,
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "Account not found in workspace"


async def test_patch_rejects_duplicate_of_another_rule(
    client: AsyncClient, auth_headers, test_account,
):
    first = await _create_rule(client, auth_headers, test_account.id)
    second = await _create_rule(
        client,
        auth_headers,
        test_account.id,
        sender="other@bank.com",
    )

    response = await client.patch(
        f"/api/email-sync-rules/{second['id']}",
        json={"sender": first["sender"]},
        headers=auth_headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "An identical email sync rule already exists"


async def test_patch_rule_not_found(client: AsyncClient, auth_headers):
    response = await client.patch(
        f"/api/email-sync-rules/{uuid.uuid4()}",
        json={"subject": "Updated"},
        headers=auth_headers,
    )

    assert response.status_code == 404


async def test_put_is_not_supported(client: AsyncClient, auth_headers, test_account):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.put(
        f"/api/email-sync-rules/{created['id']}",
        json=_payload(test_account.id),
        headers=auth_headers,
    )

    assert response.status_code == 405


async def test_delete_rule(client: AsyncClient, auth_headers, test_account):
    created = await _create_rule(client, auth_headers, test_account.id)

    response = await client.delete(
        f"/api/email-sync-rules/{created['id']}",
        headers=auth_headers,
    )

    assert response.status_code == 204
    listing = await client.get("/api/email-sync-rules", headers=auth_headers)
    assert listing.json() == []


async def test_delete_rule_not_found(client: AsyncClient, auth_headers):
    response = await client.delete(
        f"/api/email-sync-rules/{uuid.uuid4()}",
        headers=auth_headers,
    )

    assert response.status_code == 404


async def test_rules_require_authentication(client: AsyncClient):
    listing = await client.get("/api/email-sync-rules")
    creating = await client.post("/api/email-sync-rules", json=_payload(uuid.uuid4()))

    assert listing.status_code == 401
    assert creating.status_code == 401


async def test_viewer_can_read_but_not_write(
    client: AsyncClient,
    viewer_auth_headers: dict,
    test_account,
    auth_headers: dict,
):
    created = await _create_rule(client, auth_headers, test_account.id)

    listing = await client.get("/api/email-sync-rules", headers=viewer_auth_headers)
    creating = await client.post(
        "/api/email-sync-rules",
        json=_payload(test_account.id, subject="Another subject"),
        headers=viewer_auth_headers,
    )
    updating = await client.patch(
        f"/api/email-sync-rules/{created['id']}",
        json={"subject": "Changed by viewer"},
        headers=viewer_auth_headers,
    )
    deleting = await client.delete(
        f"/api/email-sync-rules/{created['id']}",
        headers=viewer_auth_headers,
    )

    assert listing.status_code == 200
    assert creating.status_code == 403
    assert updating.status_code == 403
    assert deleting.status_code == 403


async def test_list_is_scoped_to_the_current_workspace_and_user(
    client: AsyncClient,
    auth_headers,
    session: AsyncSession,
    test_user: User,
    test_account,
):
    created = await _create_rule(client, auth_headers, test_account.id)
    other_workspace, other_account = await _other_workspace_account(session, test_user)
    session.add(
        EmailSyncRule(
            user_id=test_user.id,
            workspace_id=other_workspace.id,
            account_id=other_account.id,
            sender="elsewhere@bank.com",
            subject="Elsewhere",
        )
    )
    await session.commit()

    response = await client.get("/api/email-sync-rules", headers=auth_headers)

    assert response.status_code == 200
    assert [rule["id"] for rule in response.json()] == [created["id"]]
