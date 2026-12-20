import type { EdgeInput, NodeInput } from "./types.js";

export class HttpError extends Error {
  statusCode: number;
  headers?: Record<string, string>;

  constructor(statusCode: number, message: string, headers?: Record<string, string>) {
    super(message);
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

export const ALLOWED_NODE_TYPES = new Set([
  "trigger",
  "condition",
  "webhook",
  "task",
]);

export const ALLOWED_CONDITION_OPERATORS = new Set([
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "starts_with",
  "is_empty",
]);

export const ALLOWED_BRANCHES: Record<string, Set<string>> = {
  trigger: new Set(["default"]),
  condition: new Set(["true", "false"]),
  webhook: new Set(["success", "failure"]),
  task: new Set(["completed", "rejected"]),
};

const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

function fail(message: string): never {
  throw new HttpError(400, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateConditionConfig(config: unknown): void {
  if (!isPlainObject(config)) {
    fail("Condition configuration must be an object");
  }

  const rawConditions = config.conditions !== undefined ? config.conditions : [config];
  if (!Array.isArray(rawConditions) || rawConditions.length === 0) {
    fail("Condition must contain at least one condition");
  }

  const logic = String(config.logic ?? config.logical_operator ?? "AND").toUpperCase();
  if (logic !== "AND" && logic !== "OR") {
    fail("Condition logic must be AND or OR");
  }

  for (const cond of rawConditions) {
    if (!isPlainObject(cond)) {
      fail("Each condition must be an object");
    }
    const field = cond.field;
    const operator = cond.operator;

    if (typeof field !== "string" || !field.trim()) {
      fail("Condition field is required");
    }
    if (typeof operator !== "string" || !ALLOWED_CONDITION_OPERATORS.has(operator)) {
      fail(`Unsupported condition operator: ${String(operator)}`);
    }
    if (operator !== "is_empty" && !Object.prototype.hasOwnProperty.call(cond, "value")) {
      fail(`Condition operator ${operator} requires a value`);
    }
  }
}

export function validateNodeConfig(node: NodeInput): void {
  const config = node.config ?? {};
  if (!isPlainObject(config)) {
    fail(`Configuration for ${node.node_type} must be an object`);
  }

  if (node.node_type === "condition") {
    validateConditionConfig(config);
  } else if (node.node_type === "webhook") {
    const method = String(config.method ?? "POST").toUpperCase();
    if (!ALLOWED_HTTP_METHODS.has(method)) {
      fail("Unsupported outbound webhook HTTP method");
    }
    const url = config.url;
    if (typeof url !== "string" || !url.trim()) {
      fail("Webhook node requires a URL");
    }
    const timeout = config.timeout_seconds ?? config.timeout ?? 15;
    if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0 || timeout > 60) {
      fail("Webhook timeout must be between 0 and 60 seconds");
    }
  } else if (node.node_type === "task") {
    const taskType = config.task_type;
    if (taskType !== undefined && taskType !== null) {
      if (typeof taskType !== "string" || !taskType.trim()) {
        fail("Task type must be a non-empty string");
      }
    }
  }
}

export function validateWorkflowGraph(nodes: NodeInput[], edges: EdgeInput[]): boolean {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    fail("Workflow must contain at least one node");
  }

  const nodeKeys = nodes.map((n) => n.node_key);
  if (nodeKeys.some((k) => typeof k !== "string" || !k.trim())) {
    fail("Every node must have a valid node key");
  }
  if (new Set(nodeKeys).size !== nodeKeys.length) {
    fail("Node keys must be unique");
  }

  const nodeMap = new Map<string, NodeInput>();
  for (const node of nodes) {
    if (!ALLOWED_NODE_TYPES.has(node.node_type)) {
      fail(`Unsupported node type: ${node.node_type}`);
    }
    validateNodeConfig(node);
    nodeMap.set(node.node_key, node);
  }

  const triggers = nodes.filter((n) => n.node_type === "trigger");
  if (triggers.length !== 1) {
    fail("Workflow must contain exactly one trigger");
  }
  const triggerKey = triggers[0].node_key;

  const adjacency = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  const outgoingBranches = new Map<string, Set<string>>();

  for (const key of nodeKeys) {
    adjacency.set(key, []);
    incoming.set(key, 0);
    outgoingBranches.set(key, new Set());
  }

  for (const edge of edges ?? []) {
    const source = edge.source_node_key;
    const target = edge.target_node_key;
    const branch = edge.branch_key ?? "default";

    const sourceNode = nodeMap.get(source);
    if (!sourceNode) {
      fail("Edge references an unknown source node");
    }
    if (!nodeMap.has(target)) {
      fail("Edge references an unknown target node");
    }
    if (source === target) {
      fail("A node cannot connect to itself");
    }

    const allowedForSource = ALLOWED_BRANCHES[sourceNode.node_type];
    if (!allowedForSource || !allowedForSource.has(branch)) {
      fail(`Invalid branch '${branch}' for node type '${sourceNode.node_type}'`);
    }

    const seenBranches = outgoingBranches.get(source)!;
    if (seenBranches.has(branch)) {
      fail(`Duplicate '${branch}' branch from node '${source}'`);
    }
    seenBranches.add(branch);

    adjacency.get(source)!.push(target);
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
  }

  if ((incoming.get(triggerKey) ?? 0) !== 0) {
    fail("Trigger node cannot have incoming edges");
  }

  for (const node of nodes) {
    const branches = outgoingBranches.get(node.node_key)!;
    if (node.node_type === "condition" && branches.size > 0) {
      if (!branches.has("true") || !branches.has("false") || branches.size !== 2) {
        fail(`Condition node '${node.node_key}' must define both true and false branches`);
      }
    }
    if (node.node_type === "webhook" && branches.size > 0) {
      for (const b of branches) {
        if (b !== "success" && b !== "failure") {
          fail(`Invalid webhook branches on node '${node.node_key}'`);
        }
      }
    }
    if (node.node_type === "task" && branches.size > 0) {
      for (const b of branches) {
        if (b !== "completed" && b !== "rejected") {
          fail(`Invalid task branches on node '${node.node_key}'`);
        }
      }
    }
  }

  // Kahn's topological sort for cycle detection.
  const indegree = new Map<string, number>(incoming);
  const queue: string[] = [];
  for (const key of nodeKeys) {
    if ((indegree.get(key) ?? 0) === 0) {
      queue.push(key);
    }
  }

  let visitedCount = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visitedCount += 1;
    for (const target of adjacency.get(current) ?? []) {
      const nextDeg = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, nextDeg);
      if (nextDeg === 0) {
        queue.push(target);
      }
    }
  }

  if (visitedCount !== nodeKeys.length) {
    fail("Workflow graph cannot contain cycles");
  }

  // Reachability BFS from trigger.
  const reachable = new Set<string>();
  const reachQueue: string[] = [triggerKey];
  while (reachQueue.length > 0) {
    const current = reachQueue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const target of adjacency.get(current) ?? []) {
      reachQueue.push(target);
    }
  }

  const unreachable = nodeKeys.filter((k) => !reachable.has(k)).sort();
  if (unreachable.length > 0) {
    fail(`Unreachable nodes detected: ${unreachable.join(", ")}`);
  }

  return true;
}
