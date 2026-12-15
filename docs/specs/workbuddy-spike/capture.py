#!/usr/bin/env python3
"""WorkBuddy Stage 1 spike capture harness (sanitize-at-capture).

Stdlib only. Credentials come from environment variables or from the
in-memory sign-in flow, never from CLI arguments, and are never written
to disk or logs: every request/response pair is redacted before it is
recorded, and each fixture is self-scanned for known secrets before it
is written. See README.md in this folder for the runbook.

Dry-run mode uses synthetic local responses (no network) to prove the
redaction. Dry-run output is harness evidence only, never upstream
evidence.
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_BASE_URL = "https://www.workbuddy.ai"
DEFAULT_MODEL = "deepseek-v4.1-flash"
DEFAULT_USER_AGENT = "seavxrouter-workbuddy-spike/1.0"

# Capture order is the planning order; do not reorder.
CAPTURE_ORDER = [
    "signin",
    "catalog",
    "chat-text",
    "chat-tool-call",
    "entitlement-error",
    "quota-auth-error",
    "strict-history",
    "api-key",
]

FIXTURE_FILES = {
    "signin": "01-signin.json",
    "catalog": "02-catalog.json",
    "chat-text": "03-chat-text.json",
    "chat-tool-call": "04-chat-tool-call.json",
    "entitlement-error": "05-entitlement-error.json",
    "quota-auth-error": "06-quota-auth-error.json",
    "strict-history-a": "07a-strict-history-text.json",
    "strict-history-b": "07b-strict-history-tool-round-trip.json",
    "strict-history-c": "07c-strict-history-reasoning-omitted.json",
    "strict-history-d-reasoning-content": "07d1-strict-history-reasoning-content.json",
    "strict-history-d-reasoning": "07d2-strict-history-reasoning.json",
    "strict-history-d-thinking": "07d3-strict-history-thinking.json",
    "strict-history-e": "07e-strict-history-non-stream.json",
    "api-key": "08-api-key-config.json",
}

# ---------------------------------------------------------------------------
# Redaction
# ---------------------------------------------------------------------------

PLACEHOLDERS = {
    "token": "<redacted-token>",
    "refresh-token": "<redacted-refresh-token>",
    "api-key": "<redacted-api-key>",
    "state": "<redacted-state>",
    "email": "<redacted-email>",
    "account-id": "<redacted-account-id>",
    "conversation-id": "<redacted-conversation-id>",
    "request-id": "<redacted-request-id>",
    "message-id": "<redacted-message-id>",
    "tool-call-id": "<redacted-tool-call-id>",
    "session-id": "<redacted-session-id>",
    "trace-id": "<redacted-trace-id>",
    "cookie": "<redacted-cookie>",
    "nonce": "<redacted-nonce>",
    "auth-code": "<redacted-auth-code>",
    "secret": "<redacted-secret>",
    "uuid": "<redacted-uuid>",
}

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_JWT_RE = re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}")
_BEARER_RE = re.compile(r"(?i)\bBearer\s+(?!<)[A-Za-z0-9._~+/=-]{8,}")
_ANON_RE = re.compile(r"\banonymous_[A-Za-z0-9]{4,}")
_API_KEY_RE = re.compile(r"\b(?:ck|pt)_[A-Za-z0-9_-]{8,}")
_CHAT_ID_RE = re.compile(r"\bchatcmpl-[A-Za-z0-9_-]{4,}")
_CALL_ID_RE = re.compile(r"\bcall_[A-Za-z0-9_-]{6,}")
_UUID_RE = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
_QUERY_SECRET_RE = re.compile(
    r"(?i)([?&](?:state|token|access_token|refresh_token|code|nonce|api_key|key)=)"
    r"[^&\s\"']+"
)

# Normalized key (lowercase, -/_ removed) -> placeholder category.
_KEY_CATEGORIES = {
    "authorization": "token",
    "xapikey": "api-key",
    "apikey": "api-key",
    "accesstoken": "token",
    "idtoken": "token",
    "token": "token",
    "jwt": "token",
    "refreshtoken": "refresh-token",
    "state": "state",
    "authstate": "state",
    "email": "email",
    "useremail": "email",
    "accountid": "account-id",
    "userid": "account-id",
    "xuserid": "account-id",
    "uid": "account-id",
    "sub": "account-id",
    "ownerid": "account-id",
    "enterpriseid": "account-id",
    "xenterpriseid": "account-id",
    "conversationid": "conversation-id",
    "xconversationid": "conversation-id",
    "requestid": "request-id",
    "xrequestid": "request-id",
    "conversationrequestid": "request-id",
    "xconversationrequestid": "request-id",
    "messageid": "message-id",
    "xmessageid": "message-id",
    "conversationmessageid": "message-id",
    "xconversationmessageid": "message-id",
    "toolcallid": "tool-call-id",
    "sessionid": "session-id",
    "traceid": "trace-id",
    "spanid": "trace-id",
    "xb3traceid": "trace-id",
    "xb3spanid": "trace-id",
    "cookie": "cookie",
    "setcookie": "cookie",
    "nonce": "nonce",
    "authcode": "auth-code",
    "codeverifier": "auth-code",
    "password": "secret",
    "secret": "secret",
    "clientsecret": "secret",
}


def _normalize_key(key: object) -> str:
    return re.sub(r"[-_\s]", "", str(key)).lower()


def placeholder_for_key(key: object) -> str | None:
    """Fixed placeholder for a sensitive field/header name, else None."""
    norm = _normalize_key(key)
    if norm.startswith("xno"):
        return None  # X-No-* are boolean flags, not identifiers
    category = _KEY_CATEGORIES.get(norm)
    if category is None:
        # Suffix rules catch vendor variants (e.g. pluginAccessToken).
        # "tokens" (usage counts) deliberately does not match "token".
        if norm.endswith("refreshtoken"):
            category = "refresh-token"
        elif norm.endswith("accesstoken") or norm.endswith("idtoken"):
            category = "token"
        elif norm.endswith("apikey"):
            category = "api-key"
        elif norm.endswith("email"):
            category = "email"
        elif norm.endswith("conversationid"):
            category = "conversation-id"
        elif norm.endswith("requestid"):
            category = "request-id"
        elif norm.endswith("messageid"):
            category = "message-id"
        elif norm.endswith("accountid") or norm.endswith("userid"):
            category = "account-id"
        elif norm.endswith("sessionid"):
            category = "session-id"
        elif norm.endswith("password") or norm.endswith("secret"):
            category = "secret"
    if category is None:
        return None
    if norm == "authorization":
        return "Bearer " + PLACEHOLDERS["token"]
    return PLACEHOLDERS[category]


class RedactionError(RuntimeError):
    """Raised when a fixture still contains a known/patterned secret."""


class Redactor:
    """Known-secret registry plus key- and pattern-based redaction."""

    def __init__(self) -> None:
        self._known: dict[str, str] = {}  # secret value -> placeholder

    def register(self, value: object, placeholder: str) -> None:
        # Only distinctive values enter the free-text registry; short or
        # common values ("true", "CLI") would mangle unrelated fields.
        # Key-based redaction still covers the field itself.
        if isinstance(value, str) and len(value) >= 8 \
                and value.lower() not in ("true", "false", "null", "anonymous"):
            # Longest/most specific registration wins on later replaces
            # because replacement runs longest-first.
            self._known.setdefault(value, placeholder)

    def register_category(self, value: object, category: str) -> None:
        self.register(value, PLACEHOLDERS[category])

    def harvest(self, obj: object) -> None:
        """Register secret-shaped values found in a raw payload.

        Runs on the raw request/response before redaction so that the
        same value is also scrubbed from free-text fields, URLs, and
        headers where no sensitive key name gives it away.
        """
        if isinstance(obj, dict):
            for key, value in obj.items():
                placeholder = placeholder_for_key(key)
                if placeholder is not None and isinstance(value, (str, int)):
                    raw = str(value)
                    if _normalize_key(key) == "authorization" and raw.lower().startswith("bearer "):
                        raw = raw[7:]
                    self.register(raw, placeholder)
                self.harvest(value)
        elif isinstance(obj, list):
            for item in obj:
                self.harvest(item)
        elif isinstance(obj, str):
            for match in _EMAIL_RE.findall(obj):
                self.register(match, PLACEHOLDERS["email"])
            for match in _JWT_RE.findall(obj):
                self.register(match, PLACEHOLDERS["token"])
            for match in _ANON_RE.findall(obj):
                self.register(match, "anonymous_<redacted-suffix>")
            for match in _API_KEY_RE.findall(obj):
                self.register(match, PLACEHOLDERS["api-key"])
            for match in _QUERY_SECRET_RE.finditer(obj):
                # group(0) is "?state=<value>"; register just the value.
                value = match.group(0).split("=", 1)[1]
                param = match.group(1).lower()
                category = "state" if "state" in param else "token"
                self.register(value, PLACEHOLDERS[category])

    def redact_text(self, text: str) -> str:
        out = text
        for secret in sorted(self._known, key=len, reverse=True):
            if secret in out:
                out = out.replace(secret, self._known[secret])
        def _query_placeholder(match: re.Match[str]) -> str:
            param = match.group(1).lower()
            if "nonce" in param:
                return match.group(1) + PLACEHOLDERS["nonce"]
            if "state" in param:
                return match.group(1) + PLACEHOLDERS["state"]
            if "code" in param:
                return match.group(1) + PLACEHOLDERS["auth-code"]
            return match.group(1) + PLACEHOLDERS["token"]

        out = _QUERY_SECRET_RE.sub(_query_placeholder, out)
        out = _BEARER_RE.sub("Bearer " + PLACEHOLDERS["token"], out)
        out = _JWT_RE.sub(PLACEHOLDERS["token"], out)
        out = _EMAIL_RE.sub(PLACEHOLDERS["email"], out)
        out = _ANON_RE.sub("anonymous_<redacted-suffix>", out)
        out = _API_KEY_RE.sub(PLACEHOLDERS["api-key"], out)
        out = _CHAT_ID_RE.sub("<redacted-chat-id>", out)
        out = _CALL_ID_RE.sub(PLACEHOLDERS["tool-call-id"], out)
        out = _UUID_RE.sub(PLACEHOLDERS["uuid"], out)
        return out

    def redact(self, obj: object) -> object:
        if isinstance(obj, dict):
            result: dict[str, object] = {}
            for key, value in obj.items():
                placeholder = placeholder_for_key(key)
                if (
                    placeholder is None
                    and _normalize_key(key) == "id"
                    and isinstance(value, str)
                    and (value.startswith("call_") or "function" in obj)
                ):
                    placeholder = PLACEHOLDERS["tool-call-id"]
                if isinstance(value, str) and value.startswith("anonymous_"):
                    # Keep the anonymous_ shape visible in fixtures.
                    result[str(key)] = "anonymous_<redacted-suffix>"
                elif placeholder is not None and isinstance(value, (str, int, float)):
                    result[str(key)] = placeholder
                else:
                    result[str(key)] = self.redact(value)
            return result
        if isinstance(obj, list):
            return [self.redact(item) for item in obj]
        if isinstance(obj, str):
            return self.redact_text(obj)
        return obj

    def assert_clean(self, serialized: str, where: str) -> None:
        """Last line of defense: refuse to write a leaking fixture."""
        for secret in self._known:
            if len(secret) >= 6 and secret in serialized:
                raise RedactionError(
                    f"known secret survived redaction in {where}; fixture not written"
                )
        checks = [
            ("email address", _EMAIL_RE),
            ("JWT", _JWT_RE),
            ("bearer token", _BEARER_RE),
            ("anonymous_ suffix", _ANON_RE),
            ("profile API key", _API_KEY_RE),
        ]
        for name, pattern in checks:
            if pattern.search(serialized):
                raise RedactionError(
                    f"{name} pattern survived redaction in {where}; fixture not written"
                )


# ---------------------------------------------------------------------------
# Transport (live urllib, or synthetic for --dry-run)
# ---------------------------------------------------------------------------


@dataclass
class RawResponse:
    status: int
    headers: dict[str, str]
    text: str
    elapsed_ms: int


def parse_body(text: str) -> dict[str, object]:
    """Parse a response body as JSON, SSE frames, or plain text."""
    stripped = text.strip()
    if stripped.startswith("data:") or "\ndata:" in text:
        frames: list[object] = []
        other_lines: list[str] = []
        done = False
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            if line.startswith("data:"):
                payload = line[len("data:"):].strip()
                if payload == "[DONE]":
                    done = True
                    continue
                try:
                    frames.append(json.loads(payload))
                except json.JSONDecodeError:
                    frames.append({"unparsed_frame": payload})
            else:
                other_lines.append(line)
        body: dict[str, object] = {"kind": "sse", "frames": frames, "done": done}
        if other_lines:
            body["other_lines"] = other_lines
        return body
    try:
        return {"kind": "json", "json": json.loads(text)}
    except (json.JSONDecodeError, ValueError):
        return {"kind": "text", "text": text}


def business_code(parsed: dict[str, object]) -> object:
    """Best-effort upstream business code from a parsed body."""
    candidates: list[object] = []
    if parsed.get("kind") == "json":
        candidates.append(parsed.get("json"))
    elif parsed.get("kind") == "sse":
        candidates.extend(parsed.get("frames") or [])
    for candidate in candidates:
        if isinstance(candidate, dict):
            for key in ("code", "error_code", "errCode"):
                if key in candidate:
                    return candidate[key]
            error = candidate.get("error")
            if isinstance(error, dict):
                for key in ("code", "type"):
                    if key in error:
                        return error[key]
    return None


def find_first(obj: object, key_names: set[str]) -> object:
    """Depth-first search for the first value under any of key_names."""
    if isinstance(obj, dict):
        for key, value in obj.items():
            if _normalize_key(key) in key_names and value not in (None, ""):
                return value
        for value in obj.values():
            found = find_first(value, key_names)
            if found is not None:
                return found
    elif isinstance(obj, list):
        for item in obj:
            found = find_first(item, key_names)
            if found is not None:
                return found
    return None


def jwt_claims(token: str) -> dict[str, object]:
    """Decode (not verify) JWT claims in memory; never recorded."""
    parts = token.split(".")
    if len(parts) != 3:
        return {}
    try:
        payload = parts[1] + "=" * (-len(parts[1]) % 4)
        decoded = base64.urlsafe_b64decode(payload.encode())
        claims = json.loads(decoded)
        return claims if isinstance(claims, dict) else {}
    except Exception:
        return {}


# Synthetic dry-run secrets. These exact values must never appear in
# dry-run output; the harness scans for them after writing fixtures.
SYNTHETIC_SECRETS = [
    "SYNTHETIC-SECRET-access-token-9f8e7d6c5b",
    "SYNTHETIC-SECRET-refresh-token-1a2b3c4d5e",
    "SYNTHETIC-SECRET-auth-state-77aa88bb99",
    "synthetic.user@example.invalid",
    "SYNTHETIC-SECRET-account-id-424242",
    "SYNTHETIC-SECRET-conversation-id-313131",
    "SYNTHETIC-SECRET-request-id-272727",
    "SYNTHETIC-SECRET-message-id-191919",
    "anonymous_SYNTHSEC",
    "ck_SYNTHETICSECRETapikeyvalue123456",
    "SYNTHETIC-SECRET-cookie-value-5555",
    "call_SYNTHETICSECRETtoolcall01",
    "chatcmpl-SYNTHETICSECRETchat01",
    "eyJsyntheticheader123.eyJsyntheticpayload456.synthetic-signature-789",
]
_S = {name: value for name, value in zip(
    ["access", "refresh", "state", "email", "account", "conversation",
     "request", "message", "anonymous", "api_key", "cookie", "tool_call",
     "chat_id", "jwt"],
    SYNTHETIC_SECRETS,
)}


def _sse(frames: list[dict[str, object]]) -> str:
    lines = ["data: " + json.dumps(frame) for frame in frames]
    lines.append("data: [DONE]")
    return "\n\n".join(lines) + "\n"


class SyntheticTransport:
    """Local fake upstream for --dry-run. No network, fabricated data."""

    def __init__(self) -> None:
        self._poll_count = 0

    def send(self, label: str, method: str, path: str,
             headers: dict[str, str], body: object) -> RawResponse:
        json_headers = {
            "Content-Type": "application/json",
            "X-Request-ID": _S["request"],
            "Set-Cookie": f"session={_S['cookie']}; HttpOnly",
        }
        sse_headers = {
            "Content-Type": "text/event-stream",
            "X-Conversation-ID": _S["conversation"],
            "X-Request-ID": _S["request"],
        }

        def reply(status: int, payload: object,
                  hdrs: dict[str, str] = json_headers) -> RawResponse:
            text = payload if isinstance(payload, str) else json.dumps(payload)
            return RawResponse(status, dict(hdrs), text, elapsed_ms=1)

        owner = {"email": _S["email"], "accountId": _S["account"],
                 "userId": _S["anonymous"]}
        if label == "signin-state":
            return reply(200, {"code": 0, "msg": "ok", "data": {
                "state": _S["state"],
                "authUrl": "https://www.workbuddy.ai/login?state="
                           + _S["state"] + "&platform=CLI",
                "owner": owner,
            }})
        if label == "signin-poll":
            self._poll_count += 1
            if self._poll_count == 1:
                return reply(200, {"code": 0, "msg": "pending", "data": {
                    "status": "pending", "owner": owner}})
            return reply(200, {"code": 0, "msg": "ok", "data": {
                "accessToken": _S["access"],
                "refreshToken": _S["refresh"],
                "expiresIn": 3600,
                "domain": "www.workbuddy.ai",
                "email": _S["email"],
                "accountId": _S["account"],
                "debugNote": f"Bearer {_S['access']} for {_S['email']} jwt={_S['jwt']}",
            }})
        if label in ("catalog", "api-key-config"):
            return reply(200, {"code": 0, "data": {
                "agents": [{"name": "cli", "models": [
                    "deepseek-v4.1-flash", "deepseek-v4.1-flash-sg",
                    "synthetic-paid-model"]}],
                "models": [
                    {"id": "deepseek-v4.1-flash", "name": "DeepSeek V4.1 Flash",
                     "disabled": False},
                    {"id": "synthetic-image-model", "name": "Synthetic Image",
                     "disabled": False, "capabilities": ["image"]},
                ],
                "owner": owner,
                "requestId": _S["request"],
            }})
        if label in ("models-v1-probe", "models-v2-probe"):
            return reply(404, {"code": 99904, "msg": "not found (synthetic)"})
        if label == "chat-text" or label == "chat-tool-result" or label in (
            "strict-history-a", "strict-history-d-reasoning-content",
        ):
            return reply(200, _sse([
                {"id": _S["chat_id"], "conversation_id": _S["conversation"],
                 "choices": [{"index": 0, "delta": {
                     "reasoning_content": "synthetic reasoning",
                     "content": "synthetic "}}]},
                {"id": _S["chat_id"], "choices": [{"index": 0, "delta": {
                    "content": "answer"}, "finish_reason": "stop"}],
                 "usage": {"prompt_tokens": 10, "completion_tokens": 5,
                           "prompt_tokens_details": {"cached_tokens": 2},
                           "completion_tokens_details": {"reasoning_tokens": 3}}},
            ]), sse_headers)
        if label == "chat-tool-call":
            return reply(200, _sse([
                {"id": _S["chat_id"], "conversation_id": _S["conversation"],
                 "choices": [{"index": 0, "delta": {"tool_calls": [{
                     "index": 0, "id": _S["tool_call"], "type": "function",
                     "function": {"name": "get_weather",
                                  "arguments": "{\"city\": \"Jakarta\"}"}}]}}]},
                {"id": _S["chat_id"], "choices": [{"index": 0, "delta": {},
                                                   "finish_reason": "tool_calls"}],
                 "usage": {"prompt_tokens": 12, "completion_tokens": 6}},
            ]), sse_headers)
        if label == "entitlement-error":
            return reply(403, {"code": 99905, "msg": "synthetic entitlement error",
                               "owner": owner})
        if label == "quota-auth-error":
            return reply(401, {"code": 99906, "msg": "synthetic auth error"})
        strict_codes = {
            "strict-history-b": 99948,
            "strict-history-c": 99955,
            "strict-history-d-reasoning": 99955,
            "strict-history-d-thinking": 99955,
            "strict-history-e": 99901,
        }
        if label in strict_codes:
            return reply(400, {"code": strict_codes[label],
                               "msg": "synthetic strict-history rejection",
                               "conversationId": _S["conversation"],
                               "messageId": _S["message"]})
        return reply(500, {"code": 99999, "msg": f"synthetic: unknown label {label}"})


class LiveTransport:
    def __init__(self, base_url: str, timeout: float) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def send(self, label: str, method: str, path: str,
             headers: dict[str, str], body: object) -> RawResponse:
        url = self.base_url + path
        data = None
        if body is not None:
            data = json.dumps(body).encode()
        request = urllib.request.Request(url, data=data, method=method)
        for name, value in headers.items():
            request.add_header(name, value)
        started = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                text = response.read().decode("utf-8", errors="replace")
                return RawResponse(response.status, dict(response.headers),
                                   text, int((time.monotonic() - started) * 1000))
        except urllib.error.HTTPError as error:
            text = error.read().decode("utf-8", errors="replace")
            return RawResponse(error.code, dict(error.headers or {}), text,
                               int((time.monotonic() - started) * 1000))


# ---------------------------------------------------------------------------
# Capture session
# ---------------------------------------------------------------------------


@dataclass
class Session:
    transport: object  # LiveTransport | SyntheticTransport
    redactor: Redactor
    dry_run: bool
    header_profile: str  # "full" | "minimal"
    base_url: str
    model: str
    entitlement_model: str | None
    user_agent: str
    ide_version: str
    poll_interval: float
    poll_timeout: float
    token: str | None = None
    api_key: str | None = None
    user_id: str | None = None
    summary: list[dict[str, object]] = field(default_factory=list)

    # -- header builders ----------------------------------------------------
    def _base_headers(self, accept: str) -> dict[str, str]:
        return {"Accept": accept, "User-Agent": self.user_agent}

    def signin_headers(self, poll: bool) -> dict[str, str]:
        headers = self._base_headers("application/json")
        if self.header_profile == "full":
            headers.update({
                "X-No-Authorization": "true",
                "X-No-User-Id": "true",
                "X-No-Enterprise-Id": "true",
                "X-No-Department-Info": "true",
                "X-Domain": "www.workbuddy.ai",
                "X-Product": "SaaS",
            })
            if poll:
                trace_id = uuid.uuid4().hex
                span_id = uuid.uuid4().hex[:16]
                self.redactor.register(trace_id, PLACEHOLDERS["trace-id"])
                self.redactor.register(span_id, PLACEHOLDERS["trace-id"])
                headers.update({"X-B3-TraceId": trace_id, "X-B3-SpanId": span_id})
        return headers

    def catalog_headers(self, credential: str, api_key_mode: bool = False,
                        include_user_id: bool = True) -> dict[str, str]:
        headers = self._base_headers("application/json")
        headers["Authorization"] = "Bearer " + credential
        if api_key_mode:
            headers["X-API-Key"] = credential
            headers["X-User-Id"] = "anonymous_" + credential[-8:]
        elif self.user_id and include_user_id:
            headers["X-User-Id"] = self.user_id
        if self.header_profile == "full":
            headers.update({"X-Domain": "www.workbuddy.ai", "X-Product": "SaaS"})
        return headers

    def chat_headers(self) -> dict[str, str]:
        headers = self._base_headers("text/event-stream")
        headers["Authorization"] = "Bearer " + (self.token or "")
        headers["Content-Type"] = "application/json"
        if self.header_profile == "full":
            conversation_id = str(uuid.uuid4())
            request_id = str(uuid.uuid4())
            message_id = str(uuid.uuid4())
            self.redactor.register(conversation_id, PLACEHOLDERS["conversation-id"])
            self.redactor.register(request_id, PLACEHOLDERS["request-id"])
            self.redactor.register(message_id, PLACEHOLDERS["message-id"])
            headers.update({
                "X-Conversation-ID": conversation_id,
                "X-Conversation-Request-ID": request_id,
                "X-Conversation-Message-ID": message_id,
                "X-Request-ID": request_id,
                "X-Agent-Intent": "craft",
                "X-IDE-Type": "CLI",
                "X-IDE-Name": "CLI",
                "X-IDE-Version": self.ide_version,
                "X-Domain": "www.workbuddy.ai",
                "X-Product": "SaaS",
            })
            if self.user_id:
                headers["X-User-Id"] = self.user_id
        return headers

    # -- recording ----------------------------------------------------------
    def send_recorded(self, records: list[dict[str, object]], label: str,
                      method: str, path: str, headers: dict[str, str],
                      body: object = None,
                      record: bool = True) -> tuple[RawResponse, dict[str, object]]:
        """Send one request; append its redacted pair to records."""
        response = self.transport.send(label, method, path, headers, body)
        parsed = parse_body(response.text)
        # Harvest first, then redact: values learned from either side
        # are scrubbed from both sides.
        self.redactor.harvest(headers)
        self.redactor.harvest(body)
        self.redactor.harvest(path)
        self.redactor.harvest(response.headers)
        self.redactor.harvest(parsed)
        if record:
            records.append({
                "label": label,
                "method": method,
                "path": self.redactor.redact_text(path),
                "request_headers": self.redactor.redact(headers),
                "request_body": self.redactor.redact(body),
                "response": {
                    "status": response.status,
                    "elapsed_ms": response.elapsed_ms,
                    "headers": self.redactor.redact(response.headers),
                    "body": self.redactor.redact(parsed),
                    "business_code": business_code(parsed),
                },
            })
        return response, parsed

    def adopt_token(self, token: str, source_payload: object = None) -> None:
        self.token = token
        self.redactor.register(token, PLACEHOLDERS["token"])
        claims = jwt_claims(token)
        for key, value in claims.items():
            placeholder = placeholder_for_key(key)
            if placeholder is not None and isinstance(value, (str, int)):
                self.redactor.register(str(value), placeholder)
        if not self.user_id:
            candidate = None
            for key in ("sub", "userid", "user_id", "uid", "id", "accountid"):
                if claims.get(key):
                    candidate = str(claims[key])
                    break
            if candidate is None and source_payload is not None:
                found = find_first(source_payload,
                                   {"accountid", "userid", "uid"})
                candidate = str(found) if found else None
            if candidate:
                self.user_id = candidate
                self.redactor.register(candidate, PLACEHOLDERS["account-id"])


# ---------------------------------------------------------------------------
# Individual captures. Each returns (fixture_key, records, notes, status).
# ---------------------------------------------------------------------------

SYSTEM_MESSAGE = {"role": "system", "content": "You are a helpful assistant."}


def chat_body(model: str, messages: list[dict[str, object]],
              stream: bool = True, tools: object = None) -> dict[str, object]:
    body: dict[str, object] = {
        "model": model,
        "messages": messages,
        "stream": stream,
        "temperature": 0,
        "max_tokens": 512,
    }
    if tools is not None:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    return body


def capture_signin(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    notes: list[str] = []
    nonce = str(uuid.uuid4())
    session.redactor.register(nonce, PLACEHOLDERS["nonce"])
    path = "/v2/plugin/auth/state?platform=CLI&nonce=" + nonce
    _, parsed = session.send_recorded(
        records, "signin-state", "POST", path, session.signin_headers(poll=False))
    payload = parsed.get("json")
    state = find_first(payload, {"state"})
    auth_url = find_first(payload, {"authurl", "auth_url", "url"})
    if not state or not auth_url:
        notes.append("state/authUrl not found in response; sign-in cannot proceed")
        return records, notes, "failed"
    session.redactor.register(str(state), PLACEHOLDERS["state"])
    if session.dry_run:
        notes.append("dry-run: auth URL not printed, sign-in simulated")
    else:
        # The one deliberate disclosure: Adrian opens this URL in his
        # own browser. It is single-use; never paste it into chat/logs.
        print("\nOpen this sign-in URL in your browser (Google/GitHub), "
              "then leave this terminal running while it polls:")
        print(str(auth_url))
        print("Do not paste that URL into chat or logs; it carries the "
              "single-use state.\n")
    poll_path = "/v2/plugin/auth/token?state=" + urllib.parse.quote(str(state))
    deadline = time.monotonic() + session.poll_timeout
    polls = 0
    recorded_pending = False
    while True:
        polls += 1
        # Record the first pending poll and the final poll only.
        poll_headers = session.signin_headers(poll=True)
        response = session.transport.send(
            "signin-poll", "GET", poll_path, poll_headers, None)
        parsed = parse_body(response.text)
        payload = parsed.get("json")
        access = find_first(payload, {"accesstoken", "access_token"})
        is_final = bool(access)
        if is_final or not recorded_pending:
            session.redactor.harvest(poll_headers)
            session.redactor.harvest(response.headers)
            session.redactor.harvest(parsed)
            session.redactor.harvest(poll_path)
            records.append({
                "label": "signin-poll-final" if is_final else "signin-poll-pending",
                "method": "GET",
                "path": session.redactor.redact_text(poll_path),
                "request_headers": session.redactor.redact(poll_headers),
                "request_body": None,
                "response": {
                    "status": response.status,
                    "elapsed_ms": response.elapsed_ms,
                    "headers": session.redactor.redact(response.headers),
                    "body": session.redactor.redact(parsed),
                    "business_code": business_code(parsed),
                },
            })
            if not is_final:
                recorded_pending = True
        if is_final:
            refresh = find_first(payload, {"refreshtoken", "refresh_token"})
            if refresh:
                session.redactor.register(str(refresh), PLACEHOLDERS["refresh-token"])
            session.adopt_token(str(access), payload)
            notes.append(f"token received after {polls} poll(s); "
                         "kept in memory only, never written to disk")
            return records, notes, "captured"
        if time.monotonic() >= deadline:
            notes.append(f"poll timed out after {polls} poll(s) with no token")
            return records, notes, "failed"
        time.sleep(session.poll_interval)


def capture_catalog(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    notes = ["models-endpoint probes run once here, per plan; never re-probe"]
    headers = session.catalog_headers(session.token or "")
    session.send_recorded(records, "catalog", "GET", "/v3/config", headers)
    session.send_recorded(records, "models-v1-probe", "GET", "/v1/models", headers)
    session.send_recorded(records, "models-v2-probe", "GET", "/v2/models", headers)
    return records, notes, "captured"


def capture_chat_text(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    body = chat_body(session.model, [
        SYSTEM_MESSAGE,
        {"role": "user", "content": "Reply with exactly: spike ok"},
    ])
    session.send_recorded(records, "chat-text", "POST", "/v2/chat/completions",
                          session.chat_headers(), body)
    return records, [], "captured"


WEATHER_TOOL = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "Get the current weather for a city",
        "parameters": {
            "type": "object",
            "properties": {"city": {"type": "string"}},
            "required": ["city"],
        },
    },
}]


def extract_tool_call(parsed: dict[str, object]) -> dict[str, object] | None:
    frames = parsed.get("frames") or []
    for frame in frames:
        found = find_first(frame, {"toolcalls", "tool_calls"})
        if isinstance(found, list) and found and isinstance(found[0], dict):
            return found[0]
    return None


def capture_chat_tool_call(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    notes: list[str] = []
    messages: list[dict[str, object]] = [
        SYSTEM_MESSAGE,
        {"role": "user",
         "content": "Use the get_weather tool for Jakarta, then tell me the result."},
    ]
    _, parsed = session.send_recorded(
        records, "chat-tool-call", "POST", "/v2/chat/completions",
        session.chat_headers(), chat_body(session.model, messages, tools=WEATHER_TOOL))
    tool_call = extract_tool_call(parsed)
    if not tool_call:
        notes.append("no tool call in response; tool-result turn not sent")
        return records, notes, "captured"
    call_id = str(tool_call.get("id") or "call_spike")
    session.redactor.register(call_id, PLACEHOLDERS["tool-call-id"])
    follow_up = messages + [
        {"role": "assistant", "content": "", "tool_calls": [tool_call]},
        {"role": "tool", "tool_call_id": call_id,
         "content": "{\"city\": \"Jakarta\", \"condition\": \"sunny\", \"temp_c\": 31}"},
    ]
    session.send_recorded(
        records, "chat-tool-result", "POST", "/v2/chat/completions",
        session.chat_headers(),
        chat_body(session.model, follow_up, tools=WEATHER_TOOL))
    notes.append("second request replays the tool round trip exactly as an "
                 "agent client would; overlaps strict-history (b)")
    return records, notes, "captured"


def capture_entitlement(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    if not session.entitlement_model and not session.dry_run \
            and sys.stdin.isatty():
        # One-login flow: choose from the catalog captured minutes ago.
        answer = input("Entitlement model from the catalog capture "
                       "(paid-plan model, blank to skip): ").strip()
        if answer:
            session.entitlement_model = answer
    if not session.entitlement_model:
        return records, ["skipped: no entitlement model chosen; pick a "
                         "paid-plan model from the catalog capture first "
                         "(--entitlement-model / WORKBUDDY_ENTITLEMENT_MODEL)"], "skipped"
    body = chat_body(session.entitlement_model, [
        SYSTEM_MESSAGE,
        {"role": "user", "content": "Reply with exactly: spike ok"},
    ])
    body["max_tokens"] = 16
    session.send_recorded(records, "entitlement-error", "POST",
                          "/v2/chat/completions", session.chat_headers(), body)
    return records, [f"model under test: {session.entitlement_model}"], "captured"


def capture_quota_auth(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    garbage = "spike-invalid-token-not-a-credential"
    session.redactor.register(garbage, PLACEHOLDERS["token"])
    headers = session.catalog_headers(garbage, include_user_id=False)
    session.send_recorded(records, "quota-auth-error", "GET", "/v3/config", headers)
    notes = ["invalid-credential shape only; real quota exhaustion is "
             "captured only if it happens naturally, never forced"]
    return records, notes, "captured"


def strict_history_variants(model: str) -> list[tuple[str, str, dict[str, object]]]:
    """(fixture key, label, body) for variants a-e, one variable each."""
    plain = [SYSTEM_MESSAGE,
             {"role": "user", "content": "My favorite color is teal. Remember it."},
             {"role": "assistant", "content": "Noted: teal."},
             {"role": "user", "content": "What is my favorite color?"}]
    tool_trip = [SYSTEM_MESSAGE,
                 {"role": "user", "content": "What is the weather in Jakarta?"},
                 {"role": "assistant", "content": "", "tool_calls": [{
                     "id": "call_spike_history", "type": "function",
                     "function": {"name": "get_weather",
                                  "arguments": "{\"city\": \"Jakarta\"}"}}]},
                 {"role": "tool", "tool_call_id": "call_spike_history",
                  "content": "{\"city\": \"Jakarta\", \"condition\": \"sunny\", \"temp_c\": 31}"},
                 {"role": "assistant", "content": "Jakarta is sunny, 31C."},
                 {"role": "user", "content": "Should I bring an umbrella there?"}]
    reasoning_base = [SYSTEM_MESSAGE,
                      {"role": "user", "content": "What is 17 + 25? Think step by step."},
                      {"role": "assistant", "content": "17 + 25 = 42."},
                      {"role": "user", "content": "Now add 8 to that result."}]
    variants: list[tuple[str, str, dict[str, object]]] = [
        ("strict-history-a", "strict-history-a", chat_body(model, plain)),
        ("strict-history-b", "strict-history-b",
         chat_body(model, tool_trip, tools=WEATHER_TOOL)),
        ("strict-history-c", "strict-history-c", chat_body(model, reasoning_base)),
    ]
    for fixture_key, label, field_name in [
        ("strict-history-d-reasoning-content", "strict-history-d-reasoning-content",
         "reasoning_content"),
        ("strict-history-d-reasoning", "strict-history-d-reasoning", "reasoning"),
        ("strict-history-d-thinking", "strict-history-d-thinking", "thinking"),
    ]:
        messages = [dict(message) for message in reasoning_base]
        messages[2] = {**messages[2],
                       field_name: "17 + 20 = 37, plus 5 more is 42."}
        variants.append((fixture_key, label, chat_body(model, messages)))
    variants.append((
        "strict-history-e", "strict-history-e",
        chat_body(model, [SYSTEM_MESSAGE,
                          {"role": "user", "content": "Reply with exactly: spike ok"}],
                  stream=False),
    ))
    return variants


def capture_strict_history(session: Session) -> list[tuple[str, list[dict[str, object]], list[str], str]]:
    results = []
    for fixture_key, label, body in strict_history_variants(session.model):
        records: list[dict[str, object]] = []
        session.send_recorded(records, label, "POST", "/v2/chat/completions",
                              session.chat_headers(), body)
        results.append((fixture_key, records,
                        ["one variable changed vs the other strict-history "
                         "variants; see README"], "captured"))
    return results


def capture_api_key(session: Session) -> tuple[list[dict[str, object]], list[str], str]:
    records: list[dict[str, object]] = []
    if not session.api_key and not session.dry_run and sys.stdin.isatty():
        answer = getpass.getpass(
            "Profile API key (hidden input, blank to skip): ").strip()
        if answer:
            session.api_key = answer
            session.redactor.register(answer, PLACEHOLDERS["api-key"])
    if not session.api_key:
        return records, ["skipped: no profile API key supplied "
                         "(WORKBUDDY_API_KEY); phase-2 light touch only, "
                         "Adrian decides whether to create one"], "skipped"
    prefix = session.api_key.split("_", 1)[0]
    prefix = prefix if prefix in ("ck", "pt") else "unknown"
    headers = session.catalog_headers(session.api_key, api_key_mode=True)
    session.send_recorded(records, "api-key-config", "GET", "/v3/config", headers)
    notes = [f"profile key prefix class: {prefix}_ (key itself redacted)",
             "light touch only: catalog read, nothing built on this"]
    return records, notes, "captured"


CAPTURE_FUNCS = {
    "signin": capture_signin,
    "catalog": capture_catalog,
    "chat-text": capture_chat_text,
    "chat-tool-call": capture_chat_tool_call,
    "entitlement-error": capture_entitlement,
    "quota-auth-error": capture_quota_auth,
    "api-key": capture_api_key,
}

NEEDS_TOKEN = {"catalog", "chat-text", "chat-tool-call",
               "entitlement-error", "strict-history"}


# ---------------------------------------------------------------------------
# Fixture writing
# ---------------------------------------------------------------------------


def write_fixture(session: Session, out_dir: Path, fixture_key: str,
                  records: list[dict[str, object]], notes: list[str],
                  status: str) -> dict[str, object]:
    fixture = {
        "fixture": fixture_key,
        "capture_mode": "dry-run-synthetic" if session.dry_run else "live",
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "base_url": session.base_url,
        "header_profile": session.header_profile,
        "model": session.model,
        "status": status,
        "notes": notes,
        "requests": records,
    }
    serialized = json.dumps(fixture, indent=2, ensure_ascii=False) + "\n"
    filename = FIXTURE_FILES[fixture_key]
    if session.header_profile == "minimal":
        filename = filename.replace(".json", "-minimal-headers.json")
    session.redactor.assert_clean(serialized, filename)
    path = out_dir / filename
    path.write_text(serialized, encoding="utf-8")
    os.chmod(path, 0o600)
    codes = [r["response"]["business_code"] for r in records]  # type: ignore[index]
    statuses = [r["response"]["status"] for r in records]  # type: ignore[index]
    return {"fixture": fixture_key, "file": filename, "status": status,
            "http_statuses": statuses, "business_codes": codes, "notes": notes}


def run(session: Session, selected: list[str], out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(out_dir, 0o700)
    failed = False
    for name in CAPTURE_ORDER:
        if name not in selected:
            continue
        if name in NEEDS_TOKEN and not session.token:
            entry = {"fixture": name, "file": None, "status": "skipped",
                     "http_statuses": [], "business_codes": [],
                     "notes": ["skipped: no token available; run signin in "
                               "the same invocation or set WORKBUDDY_TOKEN"]}
            session.summary.append(entry)
            print(f"{name}: skipped (no token)")
            continue
        try:
            if name == "strict-history":
                for fixture_key, records, notes, status in capture_strict_history(session):
                    entry = write_fixture(session, out_dir, fixture_key,
                                          records, notes, status)
                    session.summary.append(entry)
                    print(f"{fixture_key}: {status} http={entry['http_statuses']} "
                          f"code={entry['business_codes']} -> {entry['file']}")
                continue
            records, notes, status = CAPTURE_FUNCS[name](session)
        except RedactionError as error:
            print(f"{name}: FAILED redaction self-check: {error}", file=sys.stderr)
            session.summary.append({"fixture": name, "file": None,
                                    "status": "failed", "http_statuses": [],
                                    "business_codes": [], "notes": [str(error)]})
            failed = True
            continue
        except Exception as error:  # transport errors etc.; scrub message
            message = session.redactor.redact_text(f"{type(error).__name__}: {error}")
            print(f"{name}: FAILED {message}", file=sys.stderr)
            session.summary.append({"fixture": name, "file": None,
                                    "status": "failed", "http_statuses": [],
                                    "business_codes": [], "notes": [message]})
            failed = True
            continue
        entry = write_fixture(session, out_dir, name, records, notes, status)
        session.summary.append(entry)
        print(f"{name}: {status} http={entry['http_statuses']} "
              f"code={entry['business_codes']} -> {entry['file']}")
        if status == "failed":
            failed = True

    summary = {
        "capture_mode": "dry-run-synthetic" if session.dry_run else "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "base_url": session.base_url,
        "header_profile": session.header_profile,
        "model": session.model,
        "entitlement_model": session.entitlement_model,
        "captures": session.summary,
    }
    serialized = json.dumps(summary, indent=2, ensure_ascii=False) + "\n"
    session.redactor.assert_clean(serialized, "summary.json")
    summary_path = out_dir / "summary.json"
    summary_path.write_text(serialized, encoding="utf-8")
    os.chmod(summary_path, 0o600)
    print(f"summary -> {summary_path}")

    if session.dry_run:
        leaked = []
        for path in sorted(out_dir.glob("*.json")):
            content = path.read_text(encoding="utf-8")
            for secret in SYNTHETIC_SECRETS:
                if secret in content:
                    leaked.append((path.name, "synthetic secret value"))
            if "SYNTHETIC-SECRET" in content:
                leaked.append((path.name, "SYNTHETIC-SECRET marker"))
        if leaked:
            print(f"dry-run secret scan: FAIL {leaked}", file=sys.stderr)
            return 1
        print(f"dry-run secret scan: PASS (0 of {len(SYNTHETIC_SECRETS)} "
              "synthetic secret values found in output)")
    return 1 if failed else 0


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="WorkBuddy Stage 1 spike captures, redacted at capture time. "
                    "Credentials come from the environment only.")
    parser.add_argument("--capture", default="all",
                        help="comma-separated capture names, or 'all'. "
                             "Choices: " + ", ".join(CAPTURE_ORDER))
    parser.add_argument("--out", default=None,
                        help="output directory (default: fixtures/ next to "
                             "this script, fixtures-dry-run/ for --dry-run)")
    parser.add_argument("--dry-run", action="store_true",
                        help="synthetic local responses, no network; proves redaction")
    parser.add_argument("--header-profile", choices=["full", "minimal"],
                        default="full",
                        help="full mirrors the spec header set; minimal tests "
                             "which headers upstream actually requires")
    parser.add_argument("--model", default=None,
                        help="chat model (default: WORKBUDDY_MODEL or "
                             + DEFAULT_MODEL + ")")
    parser.add_argument("--entitlement-model", default=None,
                        help="paid-plan model for the entitlement-error capture "
                             "(or WORKBUDDY_ENTITLEMENT_MODEL); pick from catalog")
    parser.add_argument("--poll-interval", type=float, default=5.0)
    parser.add_argument("--poll-timeout", type=float, default=300.0)
    parser.add_argument("--timeout", type=float, default=30.0,
                        help="per-request timeout in seconds")
    parser.add_argument("--force", action="store_true",
                        help="overwrite existing fixture files")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    if args.capture == "all":
        selected = list(CAPTURE_ORDER)
    else:
        selected = [name.strip() for name in args.capture.split(",") if name.strip()]
        unknown = [name for name in selected if name not in CAPTURE_ORDER]
        if unknown:
            print(f"unknown capture(s): {', '.join(unknown)}", file=sys.stderr)
            return 2

    script_dir = Path(__file__).resolve().parent
    out_dir = Path(args.out) if args.out else script_dir / (
        "fixtures-dry-run" if args.dry_run else "fixtures")

    base_url = os.environ.get("WORKBUDDY_BASE_URL", DEFAULT_BASE_URL).rstrip("/")
    if not args.dry_run:
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme != "https":
            print("WORKBUDDY_BASE_URL must be https", file=sys.stderr)
            return 2
        if parsed.hostname != "www.workbuddy.ai" and \
                os.environ.get("WORKBUDDY_ALLOW_NONDEFAULT_BASE") != "1":
            print("refusing non-default base host (credentials would go "
                  "there); set WORKBUDDY_ALLOW_NONDEFAULT_BASE=1 only if "
                  "that is deliberate", file=sys.stderr)
            return 2

    redactor = Redactor()
    session = Session(
        transport=SyntheticTransport() if args.dry_run
        else LiveTransport(base_url, args.timeout),
        redactor=redactor,
        dry_run=args.dry_run,
        header_profile=args.header_profile,
        base_url=base_url,
        model=args.model or os.environ.get("WORKBUDDY_MODEL", DEFAULT_MODEL),
        entitlement_model=args.entitlement_model
        or os.environ.get("WORKBUDDY_ENTITLEMENT_MODEL"),
        user_agent=os.environ.get("WORKBUDDY_USER_AGENT", DEFAULT_USER_AGENT),
        ide_version=os.environ.get("WORKBUDDY_IDE_VERSION", "spike"),
        poll_interval=0.0 if args.dry_run else args.poll_interval,
        poll_timeout=args.poll_timeout,
    )

    if args.dry_run:
        # Synthetic credentials so request-side redaction is exercised too.
        session.adopt_token(_S["access"])
        session.api_key = _S["api_key"]
        redactor.register(session.api_key, PLACEHOLDERS["api-key"])
        session.user_id = _S["account"]
        redactor.register(session.user_id, PLACEHOLDERS["account-id"])
        if not session.entitlement_model:
            session.entitlement_model = "synthetic-paid-model"
    else:
        token = os.environ.get("WORKBUDDY_TOKEN")
        if token:
            session.adopt_token(token)
        api_key = os.environ.get("WORKBUDDY_API_KEY")
        if api_key:
            session.api_key = api_key
            redactor.register(api_key, PLACEHOLDERS["api-key"])
        user_id = os.environ.get("WORKBUDDY_USER_ID")
        if user_id:
            session.user_id = user_id
            redactor.register(user_id, PLACEHOLDERS["account-id"])

    # Refuse to clobber earlier captures (live evidence is precious).
    if out_dir.exists() and not args.force:
        existing = sorted(p.name for p in out_dir.glob("*.json"))
        if existing:
            print(f"output dir already contains fixtures: {', '.join(existing)}\n"
                  "use --out for a fresh directory or --force to overwrite",
                  file=sys.stderr)
            return 2

    return run(session, selected, out_dir)


if __name__ == "__main__":
    raise SystemExit(main())
