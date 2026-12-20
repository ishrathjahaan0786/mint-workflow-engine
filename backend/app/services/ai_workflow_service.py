import json
import os
import uuid

from dotenv import load_dotenv
from fastapi import HTTPException
from google import genai
from google.genai import types
from sqlalchemy import select, distinct
from sqlalchemy.orm import Session

from app.models.user import User
from app.models.task import Task
from app.models.workflow import Workflow
from app.models.workflow_version import WorkflowVersion
from app.models.workflow_node import WorkflowNode

from app.schemas.workflow_graph import NodeCreate, EdgeCreate

from app.services.graph_validator import validate_workflow_graph
from app.services.graph_service import save_workflow_graph


load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

GEMINI_MODEL = os.getenv(
    "GEMINI_MODEL",
    "gemini-2.5-flash",
)


def get_gemini_client():
    if not GEMINI_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI workflow generation is not configured. GEMINI_API_KEY is missing.",
        )

    return genai.Client(api_key=GEMINI_API_KEY)


def get_tenant_context(db: Session, tenant_id: uuid.UUID):
    """
    Retrieve only active users and existing task types
    belonging to the current tenant.
    """

    users = db.scalars(
        select(User).where(
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
        )
    ).all()

    existing_task_types = db.scalars(
        select(distinct(Task.task_type)).where(
            Task.tenant_id == tenant_id,
        )
    ).all()

    configured_task_configs = db.scalars(
        select(WorkflowNode.config)
        .join(
            WorkflowVersion,
            WorkflowNode.workflow_version_id == WorkflowVersion.id,
        )
        .join(
            Workflow,
            WorkflowVersion.workflow_id == Workflow.id,
        )
        .where(
            Workflow.tenant_id == tenant_id,
            WorkflowNode.node_type == "task",
        )
    ).all()

    task_types_set: set[str] = {
        value.strip()
        for value in existing_task_types
        if isinstance(value, str) and value.strip()
    }

    for config in configured_task_configs:
        if isinstance(config, dict):
            raw_type = config.get("task_type")
            if isinstance(raw_type, str) and raw_type.strip():
                task_types_set.add(raw_type.strip())

    return users, sorted(task_types_set)


def build_ai_prompt(
    description: str,
    users: list[User],
    task_types: list[str],
):
    user_context = [
        {
            "id": str(user.id),
            "name": user.name,
            "role": user.role,
        }
        for user in users
    ]

    system_instructions = """
You are an expert workflow automation architect.

Your task is to convert a user's natural-language description
into a structured workflow graph.

SUPPORTED NODE TYPES:

1. trigger
2. condition
3. webhook
4. task

GRAPH RULES:

- Every graph must contain exactly one trigger node.
- Every node must have a unique node_key.
- All nodes must be reachable from the trigger.
- Cycles are forbidden.
- Every edge must reference existing node keys.

TRIGGER CONFIGURATION:

{
    "event": "api"
}

CONDITION CONFIGURATION:

{
    "conditions": [
        {
            "field": "amount",
            "operator": ">",
            "value": 1000
        }
    ],
    "logic": "AND"
}

Supported operators:

==, !=, >, >=, <, <=, contains, starts_with, is_empty

Supported logical operators:

AND, OR

A condition must have true and false outgoing branches.

WEBHOOK CONFIGURATION:

{
    "method": "POST",
    "url": "https://example.com/webhook",
    "headers": {},
    "body": {},
    "timeout": 15,
    "retries": 2
}

Use only HTTPS webhook URLs.

TASK CONFIGURATION:

{
    "task_type": "approval",
    "title": "Review request",
    "description": "Review and approve the request",
    "assigned_to": "USER_UUID",
    "form_data": {}
}

Task types must come exclusively from the supplied tenant task types.

Task assignments must use only supplied active tenant user IDs.

Do not invent user IDs or task types.

If no task type is available, do not invent one.
If the requested workflow requires a task type that is unavailable,
ask the user for clarification.

EDGE BRANCHES:

- trigger: default
- condition: true, false
- webhook: success, failure
- task: completed, rejected

IMPORTANT:

1. Never invent missing business requirements.
2. If the user's request is ambiguous, ask a clarification question.
3. Do not create unsupported node types.
4. Do not add credentials, API keys, or passwords.
5. Return JSON only.
6. The generated graph will be reviewed by a human before publishing.

EXPECTED JSON FORMAT:

{
    "clarification_needed": false,
    "clarification_question": null,
    "nodes": [
        {
            "node_key": "trigger_1",
            "node_type": "trigger",
            "name": "API Trigger",
            "config": {
                "event": "api"
            },
            "position_x": 0,
            "position_y": 0
        }
    ],
    "edges": [
        {
            "source_node_key": "trigger_1",
            "target_node_key": "next_node",
            "branch_key": "default"
        }
    ]
}

If clarification is required, return:

{
    "clarification_needed": true,
    "clarification_question": "Your clarification question",
    "nodes": [],
    "edges": []
}
"""

    return f"""
{system_instructions}

AVAILABLE ACTIVE TENANT USERS:

{json.dumps(user_context, indent=2)}

AVAILABLE TENANT TASK TYPES:

{json.dumps(task_types, indent=2)}

USER WORKFLOW DESCRIPTION:

{description}
"""


def parse_ai_response(response_text: str) -> dict:
    if not response_text:
        raise HTTPException(
            status_code=502,
            detail="AI returned an empty response",
        )

    cleaned = response_text.strip()

    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1]

        if cleaned.endswith("```"):
            cleaned = cleaned[:-3]

        cleaned = cleaned.strip()

    try:
        result = json.loads(cleaned)
    except json.JSONDecodeError:
        raise HTTPException(
            status_code=502,
            detail="AI returned invalid JSON",
        )

    if not isinstance(result, dict):
        raise HTTPException(
            status_code=502,
            detail="AI response must be a JSON object",
        )

    return result


def validate_tenant_task_references(
    nodes: list[NodeCreate],
    users: list[User],
    task_types: list[str],
):
    """
    Prevent AI-generated task nodes from referencing
    users or task types outside the current tenant.
    """

    active_user_ids = {
        str(user.id)
        for user in users
    }

    allowed_task_types = set(task_types)

    for node in nodes:

        if node.node_type != "task":
            continue

        task_type = node.config.get("task_type")

        if not task_type:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Task node '{node.node_key}' "
                    "must specify a task_type"
                ),
            )

        if task_type not in allowed_task_types:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Task type '{task_type}' is not available "
                    "for this tenant"
                ),
            )

        assigned_to = node.config.get("assigned_to")

        if assigned_to is not None:

            if not isinstance(assigned_to, str):
                raise HTTPException(
                    status_code=400,
                    detail="Task assigned_to must be a UUID string",
                )

            try:
                assigned_to = str(uuid.UUID(assigned_to))
            except ValueError:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid task assignee UUID",
                )

            if assigned_to not in active_user_ids:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "AI generated a task assignment "
                        "outside the active tenant users"
                    ),
                )

            node.config["assigned_to"] = assigned_to


def generate_workflow_graph(
    db: Session,
    workflow: Workflow,
    description: str,
):
    """
    Generate, validate and save an AI-assisted workflow graph.

    The workflow is saved as a draft.
    It is never published automatically.
    """

    users, task_types = get_tenant_context(
        db,
        workflow.tenant_id,
    )

    prompt = build_ai_prompt(
        description=description,
        users=users,
        task_types=task_types,
    )

    client = get_gemini_client()

    try:
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )

    except Exception:
        raise HTTPException(
            status_code=502,
            detail="AI workflow generation failed",
        )

    result = parse_ai_response(response.text)

    clarification_needed = result.get(
        "clarification_needed",
        False,
    )

    if not isinstance(clarification_needed, bool):
        raise HTTPException(
            status_code=502,
            detail="Invalid clarification_needed value from AI",
        )

    if clarification_needed:

        question = result.get("clarification_question")

        if not isinstance(question, str) or not question.strip():
            raise HTTPException(
                status_code=502,
                detail="AI did not provide a clarification question",
            )

        return {
            "success": False,
            "clarification_needed": True,
            "clarification_question": question,
            "message": "More information is required before generating the workflow.",
            "version_id": None,
            "version_number": None,
            "graph": None,
        }

    raw_nodes = result.get("nodes")
    raw_edges = result.get("edges")

    if not isinstance(raw_nodes, list) or not isinstance(raw_edges, list):
        raise HTTPException(
            status_code=502,
            detail="AI generated an invalid graph structure",
        )

    if not raw_nodes:
        raise HTTPException(
            status_code=400,
            detail="AI generated an empty workflow",
        )

    try:
        nodes = [
            NodeCreate.model_validate(node)
            for node in raw_nodes
        ]

        edges = [
            EdgeCreate.model_validate(edge)
            for edge in raw_edges
        ]

    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Generated graph has invalid fields: {str(exc)}",
        )

    # Tenant-level task authorization.
    validate_tenant_task_references(
        nodes=nodes,
        users=users,
        task_types=task_types,
    )

    # Reuse exactly the same graph validator used
    # by manually created workflow graphs.
    validate_workflow_graph(
        nodes=nodes,
        edges=edges,
    )

    # Save into an existing editable draft version.
    version = save_workflow_graph(
        db=db,
        workflow=workflow,
        nodes=nodes,
        edges=edges,
    )

    return {
        "success": True,
        "clarification_needed": False,
        "clarification_question": None,
        "message": "AI-generated workflow saved as a draft. Review it before publishing.",
        "version_id": str(version.id),
        "version_number": version.version_number,
        "graph": version.graph,
    }