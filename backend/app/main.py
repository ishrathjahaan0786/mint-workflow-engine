
from fastapi import FastAPI
from app.api.v1.public_webhooks import router as public_webhook_router
from app.api.v1.workflow_graph import router as graph_router
from app.api.v1.auth import router as auth_router
from app.api.v1.workflows import router as workflow_router
from app.api.v1.workflow_versions import router as version_router
from app.api.v1.executions import (
    router as execution_router,
    executions_root_router,
)
from app.api.v1.tasks import router as task_router
from app.api.v1.tenant_settings import (
    router as tenant_settings_router,
    tenant_info_router,
)
from app.api.v1.ai_workflows import router as ai_workflow_router
from app.api.v1.users import router as users_router
from app.api.v1.audit_logs import router as audit_logs_router

app = FastAPI(
    title="MINT Workflow Engine API",
    description="Multi-tenant AI-assisted workflow automation platform",
    version="1.0.0",
)


app.include_router(auth_router, prefix="/api/v1")
app.include_router(users_router, prefix="/api/v1")
app.include_router(workflow_router, prefix="/api/v1")
app.include_router(graph_router, prefix="/api/v1")
app.include_router(version_router, prefix="/api/v1")
app.include_router(execution_router, prefix="/api/v1")
app.include_router(executions_root_router, prefix="/api/v1")
app.include_router(task_router, prefix="/api/v1")
app.include_router(tenant_info_router, prefix="/api/v1")
app.include_router(tenant_settings_router, prefix="/api/v1")
app.include_router(audit_logs_router, prefix="/api/v1")
app.include_router(public_webhook_router, prefix="/api/v1")
app.include_router(ai_workflow_router, prefix="/api/v1")
@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "workflow-engine-api",
    }