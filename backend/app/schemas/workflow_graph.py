import uuid
from pydantic import BaseModel, Field, ConfigDict


class NodeCreate(BaseModel):
    node_key: str = Field(min_length=1, max_length=100)
    node_type: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=1, max_length=150)
    config: dict = Field(default_factory=dict)
    position_x: int = 0
    position_y: int = 0


class EdgeCreate(BaseModel):
    source_node_key: str
    target_node_key: str
    branch_key: str = "default"


class WorkflowGraphCreate(BaseModel):
    nodes: list[NodeCreate]
    edges: list[EdgeCreate]


class WorkflowGraphResponse(BaseModel):
    version_id: uuid.UUID
    version_number: int
    status: str
    graph: dict

    model_config = ConfigDict(from_attributes=True)