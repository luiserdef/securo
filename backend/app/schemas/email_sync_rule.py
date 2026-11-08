import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


class EmailSyncRuleWrite(BaseModel):
    account_id: uuid.UUID
    sender: str = Field(min_length=1, max_length=255)
    subject: str = Field(min_length=1, max_length=500)

    @field_validator("sender", "subject")
    @classmethod
    def _strip_non_empty(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class EmailSyncRuleCreate(EmailSyncRuleWrite):
    pass


class EmailSyncRuleUpdate(BaseModel):
    """Partial update: only the fields present in the request are changed."""

    account_id: uuid.UUID | None = None
    sender: str | None = Field(default=None, max_length=255)
    subject: str | None = Field(default=None, max_length=500)

    @field_validator("sender", "subject")
    @classmethod
    def _strip_non_empty(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value


class EmailSyncRuleRead(EmailSyncRuleWrite):
    id: uuid.UUID
    user_id: uuid.UUID
    workspace_id: uuid.UUID
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
