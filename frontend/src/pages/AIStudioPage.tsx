import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { saveCachedGraph } from "../utils/graphCache";
import { WorkflowNodeCard } from "../features/builder/WorkflowNodeCard";
import { graphToFlow } from "../features/builder/graphTransform";
import type { WorkflowGraph } from "../types/api";

const nodeTypes = { mintNode: WorkflowNodeCard };

type AIStudioState =
  | "idle"
  | "submitting"
  | "understanding"
  | "clarification"
  | "validating"
  | "draft_saved"
  | "unavailable"
  | "error"
  | "discarded";

const PHASE_LABELS: Record<AIStudioState, string | null> = {
  idle: null,
  submitting: "Submitting request",
  understanding: "Understanding the request",
  clarification: "Clarification required",
  validating: "Validating generated graph",
  draft_saved: "Draft ready for review",
  unavailable: "AI service unavailable",
  error: "Generation failed",
  discarded: "Preview discarded",
};

interface ConversationMessage {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  kind?: "clarification" | "generated" | "error" | "unavailable";
}

function AIStudioInner() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { pushToast } = useToast();

  const workflowsQuery = useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.workflows.list(),
  });

  const editableWorkflows = useMemo(
    () => (workflowsQuery.data ?? []).filter((w) => w.status !== "archived"),
    [workflowsQuery.data]
  );

  const initialWf = searchParams.get("workflow") ?? "";
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(initialWf);
  const [promptInput, setPromptInput] = useState("");
  const [lastSubmittedPrompt, setLastSubmittedPrompt] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [generatedGraph, setGeneratedGraph] = useState<WorkflowGraph | null>(null);
  const [generatedVersion, setGeneratedVersion] = useState<{
    id: string;
    number: number;
  } | null>(null);
  const [studioState, setStudioState] = useState<AIStudioState>("idle");
  const phaseLabel = PHASE_LABELS[studioState];

  const activeWorkflowId =
    selectedWorkflowId || editableWorkflows[0]?.id || "";

  const previewFlow = useMemo(() => {
    if (!generatedGraph) return { nodes: [], edges: [] };
    return graphToFlow(generatedGraph);
  }, [generatedGraph]);

  const generateMutation = useMutation({
    mutationFn: async (description: string) => {
      if (!activeWorkflowId) {
        throw new ApiError(400, "Select or create a non-archived workflow first.");
      }
      setStudioState("understanding");
      const resp = await api.workflows.aiGenerate(activeWorkflowId, description);
      setStudioState("validating");
      return { resp, description };
    },
    onSuccess: ({ resp }) => {
      if (resp.clarification_needed && resp.clarification_question) {
        setStudioState("clarification");
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-clarify`,
            role: "assistant",
            kind: "clarification",
            content: resp.clarification_question!,
          },
        ]);
        return;
      }

      if (resp.success && resp.graph) {
        setStudioState("draft_saved");
        setGeneratedGraph(resp.graph);
        if (resp.version_id && resp.version_number !== null) {
          setGeneratedVersion({
            id: resp.version_id,
            number: resp.version_number,
          });
          if (user) {
            saveCachedGraph(
              user.tenant_id,
              activeWorkflowId,
              resp.version_id,
              resp.graph
            );
          }
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-done`,
            role: "assistant",
            kind: "generated",
            content: resp.message,
          },
        ]);
        queryClient.invalidateQueries({ queryKey: ["workflows"] });
        queryClient.invalidateQueries({
          queryKey: ["workflows", activeWorkflowId, "versions"],
        });
        pushToast("success", "Draft workflow generated", "Review before publishing.");
      }
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 503) {
        setStudioState("unavailable");
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-unavailable`,
            role: "error",
            kind: "unavailable",
            content:
              "AI generation is temporarily unavailable.\nThe MINT AI service is not configured or is currently unavailable. Please try again later.",
          },
        ]);
        pushToast(
          "error",
          "AI generation is temporarily unavailable.",
          "The MINT AI service is not configured or is currently unavailable."
        );
        return;
      }
      setStudioState("error");
      const detail =
        err instanceof ApiError ? err.detail : "AI workflow generation request failed.";
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-err`,
          role: "error",
          kind: "error",
          content: detail,
        },
      ]);
      pushToast("error", "AI generation failed", detail);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (trimmed.length < 20) {
      pushToast(
        "info",
        "Add a bit more detail",
        "The backend requires at least 20 characters describing your workflow."
      );
      return;
    }

    // Include prior clarification context so the AI receives the full picture.
    const priorContext = messages
      .filter((m) => m.role !== "error")
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
      .join("\n\n");

    const combined = priorContext
      ? `${priorContext}\n\nUser clarification: ${trimmed}`
      : trimmed;

    const finalPrompt = combined.slice(0, 10000);
    setLastSubmittedPrompt(finalPrompt);
    setStudioState("submitting");
    setMessages((prev) => [
      ...prev,
      { id: `${Date.now()}-user`, role: "user", content: trimmed },
    ]);
    setPromptInput("");
    generateMutation.mutate(finalPrompt);
  };

  return (
    <div className="space-y-6 mint-enter">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#153D32] mb-1">AI Studio</p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#15241F]">
            Describe the work. MINT maps the workflow.
          </h1>
          <p className="text-sm text-[#5F6D67] mt-1.5 max-w-2xl">
            Drafts generated by AI are validated by the backend and remain
            unpublished until you review and publish them manually.
          </p>
        </div>

        <div className="w-full md:w-72 shrink-0">
          <label
            htmlFor="ai-workflow-target"
            className="block text-xs font-medium text-[#5F6D67] mb-1"
          >
            Target workflow
          </label>
          <select
            id="ai-workflow-target"
            value={activeWorkflowId}
            onChange={(e) => {
              setSelectedWorkflowId(e.target.value);
              setGeneratedGraph(null);
              setGeneratedVersion(null);
              setMessages([]);
              setStudioState("idle");
            }}
            className="w-full h-9 px-3 rounded-lg bg-white border border-[#CBD3CC] text-sm text-[#15241F] focus:border-[#153D32] focus:outline-none"
          >
            {editableWorkflows.length === 0 ? (
              <option value="">No editable workflows</option>
            ) : (
              editableWorkflows.map((wf) => (
                <option key={wf.id} value={wf.id}>
                  {wf.name} ({wf.status})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[560px]">
        {/* Left: Conversation */}
        <section className="lg:col-span-5 bg-white border border-[#E2E6E1] rounded-xl flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E6E1] flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#15241F]">
              Workflow prompt
            </h2>
            {phaseLabel && (
              <span className="text-xs font-medium text-[#153D32] inline-flex items-center gap-1.5">
                {generateMutation.isPending && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{phaseLabel}</span>
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-4 py-4">
                <div className="w-10 h-10 rounded-xl bg-[#E8F7F0] text-[#153D32] flex items-center justify-center">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#15241F]">
                    Start with a plain-English process
                  </p>
                  <p className="text-xs text-[#5F6D67] mt-1 leading-relaxed">
                    Include trigger conditions, webhook destinations (HTTPS),
                    and whether a human needs to approve or reject requests.
                  </p>
                </div>
                <div className="space-y-2 pt-2">
                  {[
                    "When an API event arrives with amount greater than 5000, send an HTTPS POST webhook to https://example.com/finance-alert; otherwise stop.",
                    "On incoming API request, evaluate if priority equals high. For high priority send a webhook to https://example.com/escalate, otherwise notify https://example.com/standard.",
                  ].map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setPromptInput(example)}
                      className="w-full text-left p-3 rounded-lg bg-[#F7F8F4] border border-[#E2E6E1] hover:border-[#153D32] text-xs text-[#15241F] leading-relaxed transition-colors"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-[#153D32] text-white ml-6"
                      : msg.role === "error"
                      ? "bg-[#FEE4E2] border border-[#FECDCA] text-[#B42318]"
                      : msg.kind === "clarification"
                      ? "bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] mr-4"
                      : "bg-[#E8F7F0] border border-[#BEE5D3] text-[#153D32] mr-4"
                  }`}
                >
                  {msg.kind === "clarification" && (
                    <p className="text-[11px] font-semibold inline-flex items-center gap-1 mb-1">
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Clarification required</span>
                    </p>
                  )}
                  {(msg.kind === "error" || msg.kind === "unavailable") && (
                    <p className="text-[11px] font-semibold inline-flex items-center gap-1 mb-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>
                        {msg.kind === "unavailable"
                          ? "Service unavailable"
                          : "Generation error"}
                      </span>
                    </p>
                  )}
                  {msg.kind === "generated" && (
                    <p className="text-[11px] font-semibold inline-flex items-center gap-1 mb-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Draft saved</span>
                    </p>
                  )}
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                  {msg.kind === "unavailable" && lastSubmittedPrompt && (
                    <button
                      type="button"
                      disabled={generateMutation.isPending}
                      onClick={() => generateMutation.mutate(lastSubmittedPrompt)}
                      className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B42318] bg-white border border-[#FECDCA] hover:bg-[#FFF5F4] rounded-lg disabled:opacity-60"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-[#E2E6E1] space-y-2.5"
          >
            <textarea
              rows={3}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Describe the trigger, conditions, webhook calls, or reply to a clarification question..."
              className="w-full px-3 py-2 rounded-lg border border-[#CBD3CC] text-sm focus:border-[#153D32] focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#5F6D67] tabular-nums">
                {promptInput.trim().length} / 20 min chars
              </span>
              <button
                type="submit"
                disabled={generateMutation.isPending || !activeWorkflowId}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg disabled:opacity-60 transition-colors"
              >
                {generateMutation.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Mapping...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Generate draft</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Right: Graph Preview */}
        <section className="lg:col-span-7 bg-white border border-[#E2E6E1] rounded-xl flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E6E1] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#15241F]">
                Workflow preview
              </h2>
              <p className="text-[11px] text-[#5F6D67]">
                {generatedGraph
                  ? `${generatedGraph.nodes.length} nodes · ${generatedGraph.edges.length} edges${
                      generatedVersion ? ` · Draft v${generatedVersion.number}` : ""
                    }`
                  : "Generated graph will render here for review"}
              </p>
            </div>

            {generatedGraph && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setGeneratedGraph(null);
                    setGeneratedVersion(null);
                    setStudioState("discarded");
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#5F6D67] hover:text-[#15241F] border border-[#E2E6E1] rounded-lg"
                >
                  Discard preview
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/workflows/${activeWorkflowId}/builder`)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg whitespace-nowrap"
                >
                  <span>Open in builder</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-[420px] relative bg-[#F4F6F2]">
            {!generatedGraph ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
                <div className="w-12 h-12 rounded-xl bg-white border border-[#E2E6E1] flex items-center justify-center text-[#5F6D67] mb-3">
                  <Sparkles className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-[#15241F]">
                  No generated workflow yet
                </p>
                <p className="text-xs text-[#5F6D67] mt-1 max-w-sm leading-relaxed">
                  Submit a description on the left. Once the backend validates
                  the graph, it will appear here ready to open in the builder.
                </p>
              </div>
            ) : (
              <ReactFlow
                nodes={previewFlow.nodes}
                edges={previewFlow.edges}
                nodeTypes={nodeTypes}
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable={false}
                fitView
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={20}
                  size={1.2}
                  color="#CBD3CC"
                />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export function AIStudioPage() {
  return (
    <ReactFlowProvider>
      <AIStudioInner />
    </ReactFlowProvider>
  );
}
