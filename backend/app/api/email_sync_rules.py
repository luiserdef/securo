import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_async_session
from app.core.workspace_context import WorkspaceContext, current_workspace, current_writable_workspace
from app.models.account import Account
from app.models.email_sync_rule import EmailSyncRule
from app.schemas.email_sync_rule import EmailSyncRuleCreate, EmailSyncRuleRead, EmailSyncRuleUpdate

router = APIRouter(prefix="/api/email-sync-rules", tags=["email-sync-rules"])


def _normalized(value: str) -> str:
    return value.strip()


async def _account_in_workspace(session: AsyncSession, account_id: uuid.UUID, workspace_id: uuid.UUID) -> None:
    account = await session.scalar(
        select(Account.id).where(Account.id == account_id, Account.workspace_id == workspace_id)
    )
    if account is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Account not found in workspace")


async def _duplicate_exists(
    session: AsyncSession,
    ctx: WorkspaceContext,
    *,
    account_id: uuid.UUID,
    sender: str,
    subject: str,
    exclude_id: uuid.UUID | None = None,
) -> bool:
    query = select(EmailSyncRule.id).where(
        EmailSyncRule.user_id == ctx.user_id,
        EmailSyncRule.workspace_id == ctx.workspace.id,
        EmailSyncRule.account_id == account_id,
        func.lower(EmailSyncRule.sender) == _normalized(sender).lower(),
        func.lower(EmailSyncRule.subject) == _normalized(subject).lower(),
    )
    if exclude_id is not None:
        query = query.where(EmailSyncRule.id != exclude_id)
    return (await session.scalar(query.limit(1))) is not None


def _duplicate_error() -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An identical email sync rule already exists")


@router.get("", response_model=list[EmailSyncRuleRead])
async def list_email_sync_rules(
    ctx: WorkspaceContext = Depends(current_workspace),
    session: AsyncSession = Depends(get_async_session),
):
    result = await session.execute(
        select(EmailSyncRule)
        .where(EmailSyncRule.user_id == ctx.user_id, EmailSyncRule.workspace_id == ctx.workspace.id)
        .order_by(EmailSyncRule.created_at.asc())
    )
    return result.scalars().all()


@router.post("", response_model=EmailSyncRuleRead, status_code=status.HTTP_201_CREATED)
async def create_email_sync_rule(
    data: EmailSyncRuleCreate,
    ctx: WorkspaceContext = Depends(current_writable_workspace),
    session: AsyncSession = Depends(get_async_session),
):
    await _account_in_workspace(session, data.account_id, ctx.workspace.id)
    if await _duplicate_exists(
        session,
        ctx,
        account_id=data.account_id,
        sender=data.sender,
        subject=data.subject,
    ):
        raise _duplicate_error()
    rule = EmailSyncRule(
        user_id=ctx.user_id,
        workspace_id=ctx.workspace.id,
        account_id=data.account_id,
        sender=_normalized(data.sender),
        subject=_normalized(data.subject),
    )
    session.add(rule)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise _duplicate_error() from exc
    await session.refresh(rule)
    return rule


@router.patch("/{rule_id}", response_model=EmailSyncRuleRead)
async def update_email_sync_rule(
    rule_id: uuid.UUID,
    data: EmailSyncRuleUpdate,
    ctx: WorkspaceContext = Depends(current_writable_workspace),
    session: AsyncSession = Depends(get_async_session),
):
    rule = await session.scalar(
        select(EmailSyncRule).where(
            EmailSyncRule.id == rule_id,
            EmailSyncRule.user_id == ctx.user_id,
            EmailSyncRule.workspace_id == ctx.workspace.id,
        )
    )
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Email sync rule not found")

    updates = data.model_dump(exclude_unset=True, exclude_none=True)
    if not updates:
        return rule

    account_id = updates.get("account_id", rule.account_id)
    sender = updates.get("sender", rule.sender)
    subject = updates.get("subject", rule.subject)

    if "account_id" in updates:
        await _account_in_workspace(session, account_id, ctx.workspace.id)
    if await _duplicate_exists(
        session,
        ctx,
        account_id=account_id,
        sender=sender,
        subject=subject,
        exclude_id=rule_id,
    ):
        raise _duplicate_error()

    rule.account_id = account_id
    rule.sender = _normalized(sender)
    rule.subject = _normalized(subject)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise _duplicate_error() from exc
    await session.refresh(rule)
    return rule


@router.delete("/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_email_sync_rule(
    rule_id: uuid.UUID,
    ctx: WorkspaceContext = Depends(current_writable_workspace),
    session: AsyncSession = Depends(get_async_session),
):
    rule = await session.scalar(
        select(EmailSyncRule).where(
            EmailSyncRule.id == rule_id,
            EmailSyncRule.user_id == ctx.user_id,
            EmailSyncRule.workspace_id == ctx.workspace.id,
        )
    )
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Email sync rule not found")
    await session.delete(rule)
    await session.commit()
