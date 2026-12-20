import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  Play,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { StatusText } from "../components/StatusText";
import { loadCachedGraph, saveCachedGraph } from "../utils/graphCache";
import { WorkflowNodeCard } from "../features/builder/WorkflowNodeCard";
import { NodePalette } from "../features/builder/NodePalette";
import { NodeInspector } from "../features/builder/NodeInspector";
import {
  buildStarterGraph,
  createDefaultConfig,
  createDefaultLabel,
  flowToGraph,
  graphToFlow,
  type MintFlowNode,
} from "../features/builder/graphTransform";
import type { ExecutionSummary, NodeType } from "../types/api";

const nodeTypes = { mintNode: WorkflowNodeCard };

function BuilderCanvas() {
  const { workflowId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<MintFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [missingCachedGraph, setMissingCachedGraph] = useState(false);
  const [graphSource, setGraphSource] = useState<"server" | "local-cache" | "empty">("empty");
  const [hydratedKey, setHydratedKey] = useState<string>("");

  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runPayload, setRunPayload] = useState('{\n  "amount": 500\n}');
  const [runIdempotencyKey, setRunIdempotencyKey] = useState("");
  const [runError, setRunError] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<ExecutionSummary | null>(null);

  const workflowQuery = useQuery({
    queryKey: ["workflows", workflowId],
    queryFn: () => api.workflows.get(workflowId),
    enabled: Boolean(workflowId),
  });

  const versionsQuery = useQuery({
    queryKey: ["workflows", workflowId, "versions"],
    queryFn: () => api.workflows.listVersions(workflowId),
    enabled: Boolean(workflowId),
  });

  const workflow = workflowQuery.data;
  const versions = versionsQuery.data ?? [];
  const latestVersion = versions[0];
  const editableDraft = versions.find((v) => v.status === "draft") ?? null;
  const isReadOnly = !workflow || workflow.status === "archived" || !editableDraft;

  const versionGraphQuery = useQuery({
    queryKey: ["workflows", workflowId, "versions", latestVersion?.id, "graph"],
    queryFn: () => api.workflows.getVersionGraph(workflowId, latestVersion!.id),
    enabled: Boolean(workflowId && latestVersion?.id),
    retry: false,
  });

  // Hydrate React Flow canvas from authoritative backend graph; fall back to cache only if unreachable.
  useEffect(() => {
    if (!user || !workflowId || !latestVersion) return;
    if (versionGraphQuery.isLoading) return;
    const key = `${user.tenant_id}:${workflowId}:${latestVersion.id}`;
    if (hydratedKey === key) return;

    if (versionGraphQuery.data) {
      const serverGraph = versionGraphQuery.data.graph;
      if (serverGraph.nodes.length > 0) {
        const flow = graphToFlow(serverGraph);
        setNodes(flow.nodes);
        setEdges(flow.edges);
        saveCachedGraph(user.tenant_id, workflowId, latestVersion.id, serverGraph);
        setGraphSource("server");
        setMissingCachedGraph(false);
        setDirty(false);
        window.setTimeout(() => fitView({ padding: 0.2 }), 60);
      } else {
        setNodes([]);
        setEdges([]);
        setGraphSource("server");
        setMissingCachedGraph(true);
        setDirty(false);
      }
      setHydratedKey(key);
      return;
    }

    if (versionGraphQuery.isError) {
      const cached = loadCachedGraph(user.tenant_id, workflowId, latestVersion.id);
      if (cached && cached.nodes.length > 0) {
        const flow = graphToFlow(cached);
        setNodes(flow.nodes);
        setEdges(flow.edges);
        setGraphSource("local-cache");
        setMissingCachedGraph(false);
        setDirty(false);
        window.setTimeout(() => fitView({ padding: 0.2 }), 60);
      } else {
        setNodes([]);
        setEdges([]);
        setGraphSource("empty");
        setMissingCachedGraph(true);
        setDirty(false);
      }
      setHydratedKey(key);
    }
  }, [
    user,
    workflowId,
    latestVersion,
    versionGraphQuery.isLoading,
    versionGraphQuery.data,
    versionGraphQuery.isError,
    hydratedKey,
    setNodes,
    setEdges,
    fitView,
  ]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  const addNode = useCallback(
    (type: NodeType, position?: { x: number; y: number }) => {
      if (isReadOnly) return;
      const existingOfType = nodes.filter((n) => n.data.node_type === type).length;
      if (type === "trigger" && existingOfType >= 1) {
        pushToast("info", "Trigger already present", "Each workflow must have exactly one trigger node.");
        return;
      }
      const key = `${type}_${Date.now().toString(36).slice(-4)}`;
      const newNode: MintFlowNode = {
        id: key,
        type: "mintNode",
        position: position ?? { x: 160 + nodes.length * 40, y: 140 + (nodes.length % 4) * 50 },
        data: {
          node_key: key,
          node_type: type,
          name: createDefaultLabel(type),
          config: createDefaultConfig(type),
        },
      };
      setNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(key);
      setDirty(true);
      setMissingCachedGraph(false);
      setValidationError(null);
    },
    [isReadOnly, nodes, pushToast, setNodes]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (isReadOnly) return;
      const type = e.dataTransfer.getData("application/mint-node-type") as NodeType;
      if (!type) return;
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addNode(type, pos);
    },
    [isReadOnly, screenToFlowPosition, addNode]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (isReadOnly || !connection.source || !connection.target) return;
      const branch = connection.sourceHandle ?? "default";
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            id: `${connection.source}__${branch}__${connection.target}__${Date.now()}`,
            sourceHandle: branch,
            label: branch === "default" ? undefined : branch,
            type: "smoothstep",
            animated: branch === "true" || branch === "success",
            style: {
              stroke:
                branch === "false" || branch === "failure" || branch === "rejected"
                  ? "#B42318"
                  : "#153D32",
              strokeWidth: 1.75,
            },
            labelStyle: { fill: "#15241F", fontWeight: 500, fontSize: 11 },
            labelBgStyle: { fill: "#FFFFFF", fillOpacity: 0.94 },
            labelBgPadding: [6, 3],
            labelBgBorderRadius: 4,
            data: { branch_key: branch },
          },
          eds.filter(
            (existing) =>
              !(
                existing.source === connection.source &&
                String(
                  (existing.data as { branch_key?: string } | undefined)?.branch_key ??
                    existing.sourceHandle ??
                    "default"
                ) === branch
              )
          )
        )
      );
      setDirty(true);
      setValidationError(null);
    },
    [isReadOnly, setEdges]
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const graph = flowToGraph(nodes, edges);
      return api.workflows.saveGraph(workflowId, graph);
    },
    onSuccess: (resp) => {
      if (user) {
        saveCachedGraph(user.tenant_id, workflowId, resp.version_id, resp.graph);
      }
      setDirty(false);
      setGraphSource("server");
      setValidationError(null);
      setMissingCachedGraph(false);
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId] });
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId, "versions"] });
      pushToast("success", "Draft saved", `Version v${resp.version_number} validated and stored.`);
    },
    onError: (err) => {
      const message = err instanceof ApiError ? err.detail : "Unable to save draft.";
      setValidationError(message);
      pushToast("error", "Validation failed", message);
    },
  });

  const createDraftMutation = useMutation({
    mutationFn: () => api.workflows.createDraft(workflowId),
    onSuccess: (resp) => {
      if (user && nodes.length > 0) {
        saveCachedGraph(
          user.tenant_id,
          workflowId,
          resp.version_id,
          flowToGraph(nodes, edges)
        );
      }
      setHydratedKey("");
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId, "versions"] });
      pushToast("success", "Draft created", `Now editing v${resp.version_number}.`);
    },
    onError: (err) => {
      pushToast(
        "error",
        "Could not create draft",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      if (!editableDraft) throw new ApiError(400, "No draft version available");
      if (dirty) {
        const saved = await api.workflows.saveGraph(
          workflowId,
          flowToGraph(nodes, edges)
        );
        if (user) {
          saveCachedGraph(user.tenant_id, workflowId, saved.version_id, saved.graph);
        }
      }
      return api.workflows.publishVersion(workflowId, editableDraft.id);
    },
    onSuccess: (resp) => {
      setDirty(false);
      setValidationError(null);
      queryClient.invalidateQueries({ queryKey: ["workflows"] });
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId] });
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId, "versions"] });
      pushToast("success", "Workflow published", `Version v${resp.version_number} is now live.`);
    },
    onError: (err) => {
      const message = err instanceof ApiError ? err.detail : "Publish failed.";
      setValidationError(message);
      pushToast("error", "Could not publish", message);
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: (versionId: string) =>
      api.workflows.rollbackVersion(workflowId, versionId),
    onSuccess: (resp) => {
      setHydratedKey("");
      queryClient.invalidateQueries({ queryKey: ["workflows", workflowId, "versions"] });
      pushToast("success", "Rollback draft created", `Created draft v${resp.version_number}.`);
    },
    onError: (err) => {
      pushToast(
        "error",
        "Rollback failed",
        err instanceof ApiError ? err.detail : "Unexpected error"
      );
    },
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(runPayload);
      } catch {
        throw new ApiError(400, "Trigger payload must be valid JSON syntax.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new ApiError(400, "Trigger payload must be a JSON object.");
      }
      return api.workflows.execute(
        workflowId,
        parsed as Record<string, unknown>,
        runIdempotencyKey.trim() || undefined
      );
    },
    onSuccess: (exec) => {
      setRunError(null);
      setRunResult(exec);
      queryClient.invalidateQueries({ queryKey: ["executions"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      pushToast("success", "Execution started", `Status: ${exec.status}`);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.detail : "Unable to start execution.";
      setRunError(msg);
      pushToast("error", "Execution failed", msg);
    },
  });

  const handleLoadStarter = () => {
    const starter = buildStarterGraph();
    const flow = graphToFlow(starter);
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setMissingCachedGraph(false);
    setDirty(!isReadOnly);
    setValidationError(null);
    window.setTimeout(() => fitView({ padding: 0.2 }), 60);
  };

  if (workflowQuery.isLoading || versionsQuery.isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F7F8F4]">
        <p className="text-sm text-[#5F6D67]">Loading workflow builder...</p>
      </div>
    );
  }

  if (!workflow) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#F7F8F4] p-8 text-center">
        <p className="text-base font-semibold text-[#15241F]">Workflow not found</p>
        <Link
          to="/workflows"
          className="mt-4 px-4 py-2 text-sm font-medium text-white bg-[#153D32] rounded-lg"
        >
          Back to Workflows
        </Link>
      </div>
    );
  }

  const publishedToRollback = versions.find(
    (v) => v.status === "published" || v.status === "superseded"
  );

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F7F8F4]">
      {/* Top toolbar */}
      <header className="h-14 shrink-0 bg-white border-b border-[#E2E6E1] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/workflows"
            aria-label="Back to workflows"
            className="p-1.5 rounded-lg text-[#5F6D67] hover:text-[#15241F] hover:bg-[#F7F8F4] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <h1 className="text-sm font-semibold text-[#15241F] truncate">
                {workflow.name}
              </h1>
              <span className="font-mono text-xs text-[#5F6D67] shrink-0 tabular-nums">
                v{latestVersion?.version_number ?? 1}
              </span>
              <span className="text-[#CBD3CC]" aria-hidden="true">
                ·
              </span>
              <StatusText status={editableDraft ? "draft" : workflow.status} compact />
            </div>
            <p className="text-[11px] text-[#5F6D67] truncate">
              {validationError ? (
                <span className="text-[#B42318]">Validation error</span>
              ) : dirty ? (
                "Unsaved changes"
              ) : graphSource === "local-cache" ? (
                "Locally cached preview (server graph unavailable)"
              ) : isReadOnly ? (
                "Read-only version · server-persisted"
              ) : (
                "All changes synced"
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate(`/ai-studio?workflow=${workflow.id}`)}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#153D32] bg-white border border-[#E2E6E1] hover:border-[#153D32] rounded-lg transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Studio</span>
          </button>

          {!editableDraft && workflow.status !== "archived" && (
            <>
              {publishedToRollback && (
                <button
                  type="button"
                  onClick={() => rollbackMutation.mutate(publishedToRollback.id)}
                  disabled={rollbackMutation.isPending}
                  className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#15241F] bg-white border border-[#E2E6E1] hover:bg-[#F7F8F4] rounded-lg whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore v{publishedToRollback.version_number}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => createDraftMutation.mutate()}
                disabled={createDraftMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg whitespace-nowrap"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>{createDraftMutation.isPending ? "Creating..." : "New draft"}</span>
              </button>
            </>
          )}

          {editableDraft && (
            <>
              <button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || nodes.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#15241F] bg-white border border-[#CBD3CC] hover:border-[#153D32] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saveMutation.isPending ? "Saving..." : "Save draft"}</span>
              </button>
              <button
                type="button"
                onClick={() => publishMutation.mutate()}
                disabled={publishMutation.isPending || nodes.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{publishMutation.isPending ? "Publishing..." : "Publish"}</span>
              </button>
            </>
          )}

          {workflow.status === "published" && (
            <button
              type="button"
              onClick={() => {
                setRunError(null);
                setRunResult(null);
                setRunModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#146C43] bg-[#E8F7F0] hover:bg-[#D4F0E3] rounded-lg whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>
          )}
        </div>
      </header>

      {/* Validation error strip */}
      {validationError && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-[#FEE4E2] border-b border-[#FECDCA] text-xs text-[#B42318] flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{validationError}</span>
          </span>
          <button
            type="button"
            onClick={() => setValidationError(null)}
            className="text-xs underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 3-panel builder */}
      <div className="flex-1 flex min-h-0">
        <NodePalette readOnly={isReadOnly} onAddNode={(t) => addNode(t)} />

        <div
          ref={wrapperRef}
          className="flex-1 relative bg-[#F4F6F2]"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={onDrop}
        >
          {missingCachedGraph && nodes.length === 0 && (
            <div className="absolute inset-0 z-10 flex items-center justify-center p-6 pointer-events-none">
              <div className="pointer-events-auto max-w-md bg-white border border-[#E2E6E1] rounded-xl p-6 shadow-sm text-center">
                <CheckCircle2 className="w-6 h-6 text-[#153D32] mx-auto mb-3" />
                <h2 className="text-base font-semibold text-[#15241F]">
                  No graph loaded on canvas
                </h2>
                <p className="text-xs text-[#5F6D67] mt-2 leading-relaxed">
                  {versionGraphQuery.isError
                    ? "Could not retrieve the stored graph from the server. Avoid overwriting the server version with an incomplete canvas."
                    : "This version currently has no nodes. Load the starter 4-node flow, drag nodes from the palette, or map a workflow in AI Studio."}
                </p>
                <div className="flex items-center justify-center gap-2.5 mt-5">
                  <button
                    type="button"
                    onClick={handleLoadStarter}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg"
                  >
                    Load starter flow
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/ai-studio?workflow=${workflow.id}`)}
                    className="px-3.5 py-2 text-xs font-medium text-[#153D32] bg-white border border-[#CBD3CC] rounded-lg hover:border-[#153D32]"
                  >
                    Open AI Studio
                  </button>
                </div>
              </div>
            </div>
          )}

          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={() => {
              if (!isReadOnly) setDirty(true);
            }}
            onNodesDelete={() => {
              if (!isReadOnly) setDirty(true);
            }}
            onEdgesDelete={() => {
              if (!isReadOnly) setDirty(true);
            }}
            onConnect={onConnect}
            onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            nodesDraggable={!isReadOnly}
            nodesConnectable={!isReadOnly}
            elementsSelectable
            deleteKeyCode={isReadOnly ? null : ["Backspace", "Delete"]}
            fitView
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.2}
              color="#CBD3CC"
            />
            <Controls showInteractive={false} />
            <MiniMap
              nodeColor={(n) =>
                (n.data as { node_type?: string } | undefined)?.node_type === "trigger"
                  ? "#153D32"
                  : "#70DDB0"
              }
              maskColor="rgba(247, 248, 244, 0.72)"
              className="!border !border-[#E2E6E1] !rounded-lg !shadow-sm"
            />
          </ReactFlow>
        </div>

        {selectedNode && user && (
          <NodeInspector
            node={selectedNode}
            tenantId={user.tenant_id}
            workflowId={workflow.id}
            readOnly={isReadOnly}
            onClose={() => setSelectedNodeId(null)}
            onChange={(patch) => {
              setNodes((prev) =>
                prev.map((item) =>
                  item.id === selectedNode.id
                    ? { ...item, data: { ...item.data, ...patch } }
                    : item
                )
              );
              setDirty(true);
              setValidationError(null);
            }}
            onDelete={() => {
              setNodes((prev) => prev.filter((item) => item.id !== selectedNode.id));
              setEdges((prev) =>
                prev.filter(
                  (edge) =>
                    edge.source !== selectedNode.id &&
                    edge.target !== selectedNode.id
                )
              );
              setSelectedNodeId(null);
              setDirty(true);
            }}
          />
        )}
      </div>

      {/* Inline Run Execution Modal */}
      {runModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102B25]/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="builder-run-title"
        >
          <div className="bg-white border border-[#E2E6E1] rounded-xl w-full max-w-lg p-6 shadow-xl mint-enter space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="builder-run-title"
                  className="text-base font-semibold text-[#15241F]"
                >
                  Run workflow
                </h2>
                <p className="text-xs text-[#5F6D67] mt-0.5">{workflow.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                aria-label="Close run dialog"
                className="p-1 text-[#5F6D67] hover:text-[#15241F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {runResult ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[#E8F7F0] border border-[#BEE5D3] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#153D32] inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Execution created</span>
                    </span>
                    <StatusText status={runResult.status} compact />
                  </div>
                  <p className="text-xs text-[#15241F]">
                    Execution ID:{" "}
                    <span className="font-mono break-all">{runResult.id}</span>
                  </p>
                </div>
                <div className="flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRunResult(null);
                      setRunError(null);
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-[#15241F] bg-white border border-[#E2E6E1] rounded-lg hover:bg-[#F7F8F4]"
                  >
                    Run again
                  </button>
                  <Link
                    to={`/executions/${runResult.workflow_id}/${runResult.id}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg"
                  >
                    <span>View execution detail</span>
                  </Link>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setRunError(null);
                  runMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <label
                    htmlFor="builder-run-payload"
                    className="block text-xs font-medium text-[#15241F] mb-1"
                  >
                    Trigger payload (JSON)
                  </label>
                  <textarea
                    id="builder-run-payload"
                    rows={6}
                    value={runPayload}
                    onChange={(e) => {
                      setRunPayload(e.target.value);
                      if (runError) setRunError(null);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] font-mono text-xs focus:border-[#153D32] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="builder-run-idempotency"
                    className="block text-xs font-medium text-[#15241F] mb-1"
                  >
                    Idempotency-Key (optional)
                  </label>
                  <input
                    id="builder-run-idempotency"
                    type="text"
                    maxLength={255}
                    value={runIdempotencyKey}
                    onChange={(e) => setRunIdempotencyKey(e.target.value)}
                    placeholder="req-2026-001"
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD3CC] font-mono text-xs focus:border-[#153D32] focus:outline-none"
                  />
                </div>
                {runError && (
                  <p className="text-xs text-[#B42318] bg-[#FEE4E2] border border-[#FECDCA] rounded-lg px-3 py-2">
                    {runError}
                  </p>
                )}
                <div className="flex justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setRunModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium text-[#15241F] bg-white border border-[#E2E6E1] rounded-lg hover:bg-[#F7F8F4]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={runMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{runMutation.isPending ? "Starting..." : "Start execution"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkflowBuilderPage() {
  return (
    <ReactFlowProvider>
      <BuilderCanvas />
    </ReactFlowProvider>
  );
}
