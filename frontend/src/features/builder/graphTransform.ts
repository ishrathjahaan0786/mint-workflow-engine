import type { Edge, Node } from "@xyflow/react";
import type { NodeType, WorkflowGraph, WorkflowNodePayload } from "../../types/api";

export interface MintNodeData extends Record<string, unknown> {
  node_key: string;
  node_type: NodeType;
  name: string;
  config: Record<string, unknown>;
}

export type MintFlowNode = Node<MintNodeData, "mintNode">;

export function createDefaultConfig(nodeType: NodeType): Record<string, unknown> {
  switch (nodeType) {
    case "trigger":
      return { event: "api" };
    case "condition":
      return {
        conditions: [{ field: "amount", operator: ">", value: 1000 }],
        logic: "AND",
      };
    case "webhook":
      return {
        method: "POST",
        url: "https://example.com/webhook",
        headers: { "Content-Type": "application/json" },
        body: { event: "workflow_triggered", amount: "{{amount}}" },
        timeout_seconds: 15,
        retries: 2,
      };
    case "task":
      return {
        task_type: "approval",
        title: "Review workflow request",
        description: "Review and approve or reject the incoming request.",
        form_data: {
          fields: [
            {
              name: "decision",
              type: "select",
              required: true,
              options: ["approve", "reject"],
            },
          ],
        },
      };
  }
}

export function createDefaultLabel(nodeType: NodeType): string {
  switch (nodeType) {
    case "trigger":
      return "API Trigger";
    case "condition":
      return "Evaluate Condition";
    case "webhook":
      return "Outbound Webhook";
    case "task":
      return "Human Approval";
  }
}

export function graphToFlow(graph: WorkflowGraph): {
  nodes: MintFlowNode[];
  edges: Edge[];
} {
  const nodes: MintFlowNode[] = graph.nodes.map((n, index) => ({
    id: n.node_key,
    type: "mintNode",
    position: {
      x: Number.isFinite(n.position_x) ? n.position_x : 120 + index * 260,
      y: Number.isFinite(n.position_y) ? n.position_y : 180,
    },
    data: {
      node_key: n.node_key,
      node_type: n.node_type,
      name: n.name,
      config: structuredClone(n.config ?? {}),
    },
  }));

  const edges: Edge[] = graph.edges.map((e, index) => {
    const branch = e.branch_key || "default";
    return {
      id: `${e.source_node_key}__${branch}__${e.target_node_key}__${index}`,
      source: e.source_node_key,
      target: e.target_node_key,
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
      labelStyle: {
        fill: "#15241F",
        fontWeight: 500,
        fontSize: 11,
      },
      labelBgStyle: {
        fill: "#FFFFFF",
        fillOpacity: 0.94,
      },
      labelBgPadding: [6, 3],
      labelBgBorderRadius: 4,
      data: { branch_key: branch },
    };
  });

  return { nodes, edges };
}

export function flowToGraph(nodes: MintFlowNode[], edges: Edge[]): WorkflowGraph {
  const payloadNodes: WorkflowNodePayload[] = nodes.map((node) => ({
    node_key: node.data.node_key,
    node_type: node.data.node_type,
    name: node.data.name,
    config: structuredClone(node.data.config ?? {}),
    position_x: Math.round(node.position.x),
    position_y: Math.round(node.position.y),
  }));

  const payloadEdges = edges.map((edge) => ({
    source_node_key: edge.source,
    target_node_key: edge.target,
    branch_key: String(
      (edge.data as { branch_key?: string } | undefined)?.branch_key ??
        edge.sourceHandle ??
        "default"
    ),
  }));

  return { nodes: payloadNodes, edges: payloadEdges };
}

export function buildStarterGraph(): WorkflowGraph {
  return {
    nodes: [
      {
        node_key: "trigger_1",
        node_type: "trigger",
        name: "API Trigger",
        config: { event: "api" },
        position_x: 60,
        position_y: 190,
      },
      {
        node_key: "condition_1",
        node_type: "condition",
        name: "Check Request Amount",
        config: {
          conditions: [{ field: "amount", operator: ">", value: 1000 }],
          logic: "AND",
        },
        position_x: 340,
        position_y: 170,
      },
      {
        node_key: "webhook_1",
        node_type: "webhook",
        name: "Notify External System",
        config: {
          method: "POST",
          url: "https://example.com/webhook",
          headers: { "Content-Type": "application/json" },
          body: { event: "request_approved", amount: "{{amount}}" },
          timeout_seconds: 15,
          retries: 2,
        },
        position_x: 670,
        position_y: 60,
      },
      {
        node_key: "task_1",
        node_type: "task",
        name: "Human Approval",
        config: {
          task_type: "approval",
          title: "Review workflow request",
          description: "Review the incoming request.",
          form_data: {
            fields: [
              {
                name: "decision",
                type: "select",
                required: true,
                options: ["approve", "reject"],
              },
            ],
          },
        },
        position_x: 670,
        position_y: 300,
      },
    ],
    edges: [
      {
        source_node_key: "trigger_1",
        target_node_key: "condition_1",
        branch_key: "default",
      },
      {
        source_node_key: "condition_1",
        target_node_key: "webhook_1",
        branch_key: "true",
      },
      {
        source_node_key: "condition_1",
        target_node_key: "task_1",
        branch_key: "false",
      },
      {
        source_node_key: "webhook_1",
        target_node_key: "task_1",
        branch_key: "success",
      },
    ],
  };
}
