import uuid
from datetime import datetime

from pydantic import BaseModel, Field, ConfigDict


class TaskResponse(BaseModel):
    id: uuid.UUID
    execution_id: uuid.UUID
    assigned_to: uuid.UUID | None
    title: str
    description: str | None
    task_type: str
    form_data: dict
    status: str
    response_data: dict
    created_at: datetime
    completed_at: datetime | None

    model_config = ConfigDict(from_attributes=True)


class TaskDecision(BaseModel):
    response_data: dict = Field(default_factory=dict)


class TaskReassignment(BaseModel):
    assigned_to: uuid.UUID