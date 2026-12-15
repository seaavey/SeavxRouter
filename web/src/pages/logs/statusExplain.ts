import { fmtBytes } from "@/components/ui/format";
import type { LogEntry } from "@/lib/apiTypes";

/**
 * Plain-language reading of one request's HTTP status for the log detail
 * page: the canonical reason phrase, what the status means, likely causes,
 * short facts read from the fields this entry actually recorded, and what to
 * do next. Only entries that actually failed get an explanation.
 */
export interface StatusExplanation {
  reason: string;
  /** Client errors blame the request; server errors blame us or upstream. */
  klass: "client" | "server";
  summary: string;
  causes: string[];
  hints: string[];
  advice: string;
}

const REASONS: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  499: "Client Closed Request",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

const SUMMARIES: Record<number, string> = {
  400: "The request was rejected because its contents are invalid.",
  401: "The request carried no valid credentials.",
  403: "The credentials were recognized, but the action is not allowed.",
  404: "What was requested does not exist on this server.",
  408: "The request did not finish: it timed out or the connection was cancelled.",
  409: "The action conflicts with the current server state.",
  410: "This resource is no longer available.",
  413: "The request body is too large.",
  422: "The request was readable, but cannot be processed as-is.",
  429: "Too many requests, or the quota is exhausted.",
  500: "The server failed while processing the request.",
  501: "The server does not implement this feature yet.",
  502: "The upstream provider returned a failed response.",
  503: "The service temporarily cannot handle requests.",
  504: "The upstream took too long to respond.",
};

const CAUSES: Record<number, string[]> = {
  400: [
    "Invalid request body: malformed JSON or a required field is missing",
    "The provider does not recognize the model or a parameter",
    "The model does not support the requested feature (tools, multimodal)",
  ],
  401: ["No API key was sent, or it is no longer valid"],
  403: [
    "The key is valid but has no access to this endpoint (e.g. admin actions)",
    "The provider or model is disabled",
  ],
  404: [
    "Model not found: a typo, not registered, or hidden",
    "The log ID or route does not exist on the server",
  ],
  408: [
    "The client disconnected or timed out before the response finished",
    "The upstream provider did not answer within the time limit",
    "The stream stopped midway",
  ],
  409: [
    "The change conflicts with the current server state (e.g. locked settings)",
  ],
  410: ["The log body is outside the retention window of the latest 1000 requests"],
  413: ["The request body exceeds the server size limit"],
  422: [
    "The context exceeds the model limit (context_length_exceeded)",
    "The parameters are valid JSON but cannot be processed",
  ],
  429: [
    "Every provider account for this model is rate-limited or out of quota",
    "The combo has no available members left",
  ],
  500: [
    "Internal gateway error",
    "The provider returned an unclassified error",
  ],
  501: ["The feature is not implemented by the server yet"],
  502: [
    "The upstream provider failed or returned an invalid response",
    "The provider credentials were rejected or have no access",
  ],
  503: [
    "No provider is available for this model or combo",
    "The service is temporarily unavailable",
  ],
  504: ["The upstream did not answer in time"],
};

const CLIENT_FALLBACK_CAUSES = [
  "The request was rejected before the provider processed it",
  "Check the request parameters, model, and credentials",
];

const SERVER_FALLBACK_CAUSES = [
  "An error in the gateway or the upstream provider",
  "Usually temporary: retry the request once",
];

export function statusReason(status: number): string {
  return REASONS[status] ?? (status >= 500 ? "Server Error" : "Client Error");
}

/** Returns null for successful (or unrecorded) requests. */
export function explainStatus(e: LogEntry): StatusExplanation | null {
  const status = e.status;
  if (!status || status < 400) return null;
  const klass: StatusExplanation["klass"] =
    status >= 500 ? "server" : "client";
  return {
    reason: statusReason(status),
    klass,
    summary:
      SUMMARIES[status] ??
      (klass === "server"
        ? "The server failed to handle this request."
        : "The server rejected the request."),
    causes:
      CAUSES[status] ??
      (klass === "server" ? SERVER_FALLBACK_CAUSES : CLIENT_FALLBACK_CAUSES),
    hints: hintsFor(e),
    advice: adviceFor(status, klass),
  };
}

/** Facts read straight from the recorded fields, never guesses. */
function hintsFor(e: LogEntry): string[] {
  const hints: string[] = [];
  const noTokens =
    e.usage.completion_tokens === 0 &&
    e.usage.prompt_tokens === 0 &&
    !e.ttft_ms;
  if (noTokens) {
    hints.push(
      "No tokens were sent: the request failed before the response started.",
    );
  }
  const requestBytes = e.request_bytes ?? 0;
  if (requestBytes >= 100_000 && (e.response_bytes ?? 0) === 0) {
    hints.push(
      `The server received a ${fmtBytes(requestBytes)} request body, but the response that came back was empty.`,
    );
  }
  if (e.status === 408 && e.stream) {
    hints.push(
      "This request was streaming: a client disconnect or an SDK timeout is also recorded as 408.",
    );
  }
  return hints;
}

function adviceFor(status: number, klass: "client" | "server"): string {
  if (status === 408) {
    return "If the client waited too long, raise the client-side timeout; if the upstream is slow, retry the request.";
  }
  if (status === 429) {
    return "Wait for the limit window to reset, or switch to another provider or model.";
  }
  if (klass === "server") {
    return "Retry once; if the status is the same, check the provider on the Providers page.";
  }
  return "Fix the request first: resending the same body will be rejected again.";
}
