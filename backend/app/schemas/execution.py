import uuid
from datetime import datetime

from pydantic import BaseModel, Field, ConfigDict


class ExecutionCreate(BaseModel):
    payload: dict = Field(default_factory=dict)


class ExecutionResponse(BaseModel):
    id: uuid.UUID
    workflow_id: uuid.UUID
    status: str
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None

    model_config = ConfigDict(from_attributes=True)


class NodeExecutionResponse(BaseModel):
    id: uuid.UUID
    execution_id: uuid.UUID
    node_id: uuid.UUID
    node_name: str | None = None
    node_type: str | None = None
    status: str
    input_data: dict
    output_data: dict
    error_message: str | None
    attempt_number: int
    started_at: datetime | None
    completed_at: datetime | None

    model_config = ConfigDict(from_attributes=True)


class ExecutionDetailResponse(ExecutionResponse):
    trigger_payload: dict
    execution_context: dict
    node_executions: list[NodeExecutionResponse] = Field(
        default_factory=list
    )