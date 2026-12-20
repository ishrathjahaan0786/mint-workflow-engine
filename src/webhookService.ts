import dns from "node:dns/promises";
import net from "node:net";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIP(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return isPrivateOrReservedIPv4(ip);
  }
  const normalized = ip.toLowerCase();
  if (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:")
  ) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    return isPrivateOrReservedIPv4(normalized.slice(7));
  }
  return false;
}

export async function validateWebhookUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid webhook URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URLs must use HTTPS");
  }
  if (!parsed.hostname) {
    throw new Error("Invalid webhook URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in webhook URLs are not allowed");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("Only HTTPS port 443 is permitted");
  }

  if (net.isIP(parsed.hostname)) {
    if (isPrivateOrReservedIP(parsed.hostname)) {
      throw new Error("Webhook URL resolves to a non-public address");
    }
    return parsed;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(parsed.hostname, { all: true });
  } catch {
    throw new Error("Unable to resolve webhook hostname");
  }

  if (records.length === 0) {
    throw new Error("Hostname did not resolve");
  }

  for (const record of records) {
    if (isPrivateOrReservedIP(record.address)) {
      throw new Error("Webhook URL resolves to a non-public address");
    }
  }

  return parsed;
}

export function renderTemplate(value: unknown, context: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    let out = value;
    for (const [key, replacement] of Object.entries(context)) {
      out = out.replaceAll(`{{${key}}}`, String(replacement));
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderTemplate(item, context));
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = renderTemplate(v, context);
    }
    return result;
  }
  return value;
}

export async function executeWebhook(
  config: Record<string, unknown>,
  context: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const method = String(config.method ?? "POST").toUpperCase();
  const rawRetries = Number(config.retries ?? 2);
  const retries = Math.min(Math.max(Number.isFinite(rawRetries) ? Math.floor(rawRetries) : 2, 0), 3);
  let attempts = 0;

  try {
    if (!ALLOWED_METHODS.has(method)) {
      throw new Error("Unsupported HTTP method");
    }

    const urlStr = String(renderTemplate(config.url ?? "", context));
    const parsedUrl = await validateWebhookUrl(urlStr);

    const headers = renderTemplate(config.headers ?? {}, context);
    if (typeof headers !== "object" || headers === null || Array.isArray(headers)) {
      throw new Error("Webhook headers must be an object");
    }

    const body = renderTemplate(config.body ?? {}, context);
    const rawTimeout = Number(config.timeout_seconds ?? config.timeout ?? 10);
    const timeoutMs = Math.min(Math.max(Number.isFinite(rawTimeout) ? rawTimeout : 10, 1), 30) * 1000;

    let lastError: string | null = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      attempts += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const target = new URL(parsedUrl.toString());
        const reqHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
          reqHeaders[k] = String(v);
        }

        let fetchBody: string | undefined;
        if (method === "GET" && body && typeof body === "object" && !Array.isArray(body)) {
          for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
            target.searchParams.set(k, String(v));
          }
        } else if (method !== "GET") {
          if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-type")) {
            reqHeaders["Content-Type"] = "application/json";
          }
          fetchBody = JSON.stringify(body);
        }

        const response = await fetch(target, {
          method,
          headers: reqHeaders,
          body: fetchBody,
          redirect: "manual",
          signal: controller.signal,
        });

        const text = await response.text();
        let responseData: unknown;
        try {
          responseData = text ? JSON.parse(text) : {};
        } catch {
          responseData = { text: text.slice(0, 5000) };
        }

        if (response.ok) {
          return {
            success: true,
            status_code: response.status,
            response: responseData,
            attempts,
          };
        }

        lastError = `HTTP ${response.status}: ${JSON.stringify(responseData).slice(0, 1000)}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timer);
      }

      if (attempt < retries) {
        const delayMs = Math.min(2 ** attempt, 4) * 1000;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    return {
      success: false,
      status_code: null,
      response: {},
      error: lastError ?? "Webhook request failed",
      attempts,
    };
  } catch (err) {
    return {
      success: false,
      status_code: null,
      response: {},
      error: (err instanceof Error ? err.message : String(err)).slice(0, 2000),
      attempts,
    };
  }
}
