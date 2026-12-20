from pydantic import BaseModel, Field


class AIWorkflowGenerateRequest(BaseModel):
    description: str = Field(
        min_length=20,
        max_length=10000,
        description="Natural-language description of the desired workflow",
    )


class AIWorkflowGenerateResponse(BaseModel):
    success: bool
    clarification_needed: bool = False
    clarification_question: str | None = None
    message: str
    version_id: str | None = None
    version_number: int | None = None
    graph: dict | None = None