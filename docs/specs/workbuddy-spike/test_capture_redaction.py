#!/usr/bin/env python3
"""Redaction tests for capture.py (stdlib unittest, no network).

Run: python3 -m unittest test_capture_redaction -v
All secret values here are synthetic.
"""

import json
import unittest

import capture
from capture import RedactionError, Redactor, parse_body, placeholder_for_key

ACCESS = "SYNTHETIC-SECRET-access-token-9f8e7d6c5b"
REFRESH = "SYNTHETIC-SECRET-refresh-token-1a2b3c4d5e"
STATE = "SYNTHETIC-SECRET-auth-state-77aa88bb99"
EMAIL = "synthetic.user@example.invalid"
ACCOUNT = "SYNTHETIC-SECRET-account-id-424242"
CONVERSATION = "SYNTHETIC-SECRET-conversation-id-313131"
REQUEST = "SYNTHETIC-SECRET-request-id-272727"
API_KEY = "ck_SYNTHETICSECRETapikeyvalue123456"
JWT = "eyJsyntheticheader123.eyJsyntheticpayload456.synthetic-signature-789"


class RedactionTest(unittest.TestCase):
    def setUp(self):
        self.redactor = Redactor()
        self.redactor.register(ACCESS, "<redacted-token>")
        self.redactor.register(API_KEY, "<redacted-api-key>")

    def test_nested_body_and_headers(self):
        payload = {
            "code": 0,
            "data": {
                "accessToken": ACCESS,
                "refreshToken": REFRESH,
                "state": STATE,
                "authUrl": f"https://www.workbuddy.ai/login?state={STATE}&platform=CLI",
                "owner": {"email": EMAIL, "accountId": ACCOUNT,
                          "userId": "anonymous_SYNTHSEC"},
                "history": [
                    {"role": "assistant", "tool_calls": [{
                        "id": "call_SYNTHETICSECRETtoolcall01",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": "{}"},
                    }]},
                    {"role": "tool",
                     "tool_call_id": "call_SYNTHETICSECRETtoolcall01",
                     "content": f"note for {EMAIL}: Bearer {ACCESS} jwt={JWT}"},
                ],
                "conversationId": CONVERSATION,
                "requestId": REQUEST,
                "usage": {"prompt_tokens": 10, "completion_tokens": 5},
                "model": "deepseek-v4.1-flash",
                "expiresIn": 3600,
            },
        }
        headers = {
            "Authorization": f"Bearer {ACCESS}",
            "X-API-Key": API_KEY,
            "X-User-Id": "anonymous_SYNTHSEC",
            "X-Conversation-ID": CONVERSATION,
            "Set-Cookie": "session=SYNTHETIC-SECRET-cookie-value-5555; HttpOnly",
        }
        self.redactor.harvest(payload)
        self.redactor.harvest(headers)
        redacted = self.redactor.redact({"body": payload, "headers": headers})
        serialized = json.dumps(redacted)
        for secret in (ACCESS, REFRESH, STATE, EMAIL, ACCOUNT, CONVERSATION,
                       REQUEST, API_KEY, JWT, "anonymous_SYNTHSEC",
                       "call_SYNTHETICSECRETtoolcall01",
                       "SYNTHETIC-SECRET-cookie-value-5555"):
            self.assertNotIn(secret, serialized)
        self.assertNotIn("SYNTHETIC-SECRET", serialized)
        # Fixed placeholders, shape preserved.
        for placeholder in ("<redacted-token>", "<redacted-refresh-token>",
                            "<redacted-state>", "<redacted-email>",
                            "<redacted-account-id>", "<redacted-conversation-id>",
                            "<redacted-request-id>", "<redacted-api-key>",
                            "anonymous_<redacted-suffix>",
                            "Bearer <redacted-token>"):
            self.assertIn(placeholder, serialized)
        # Non-secret data survives untouched.
        data = redacted["body"]["data"]
        self.assertEqual(data["model"], "deepseek-v4.1-flash")
        self.assertEqual(data["expiresIn"], 3600)
        self.assertEqual(data["usage"]["prompt_tokens"], 10)
        self.assertIn("platform=CLI", data["authUrl"])
        self.redactor.assert_clean(serialized, "test")

    def test_sse_frames_redacted(self):
        text = (
            'data: {"id": "chatcmpl-SYNTHETICSECRETchat01", '
            f'"conversation_id": "{CONVERSATION}", '
            '"choices": [{"delta": {"content": "hi"}}]}\n\n'
            "data: [DONE]\n"
        )
        parsed = parse_body(text)
        self.assertEqual(parsed["kind"], "sse")
        self.assertTrue(parsed["done"])
        self.redactor.harvest(parsed)
        serialized = json.dumps(self.redactor.redact(parsed))
        self.assertNotIn(CONVERSATION, serialized)
        self.assertNotIn("chatcmpl-SYNTHETICSECRETchat01", serialized)
        self.assertIn("<redacted-conversation-id>", serialized)
        self.assertIn("hi", serialized)

    def test_usage_token_counts_not_redacted(self):
        self.assertIsNone(placeholder_for_key("prompt_tokens"))
        self.assertIsNone(placeholder_for_key("max_tokens"))
        self.assertIsNone(placeholder_for_key("reasoning_tokens"))
        self.assertEqual(placeholder_for_key("access_token"), "<redacted-token>")
        self.assertEqual(placeholder_for_key("Authorization"),
                         "Bearer <redacted-token>")
        self.assertEqual(placeholder_for_key("X-API-Key"), "<redacted-api-key>")

    def test_assert_clean_rejects_leaks(self):
        with self.assertRaises(RedactionError):
            self.redactor.assert_clean(json.dumps({"x": ACCESS}), "test")
        with self.assertRaises(RedactionError):
            self.redactor.assert_clean(json.dumps({"x": EMAIL}), "test")
        with self.assertRaises(RedactionError):
            self.redactor.assert_clean(
                json.dumps({"x": "anonymous_SYNTHSEC"}), "test")
        # Placeholders themselves are clean.
        self.redactor.assert_clean(
            json.dumps({"x": "Bearer <redacted-token>",
                        "y": "anonymous_<redacted-suffix>"}), "test")

    def test_known_secret_scrubbed_from_free_text(self):
        # A registered secret appearing in an innocuous field is removed
        # even though no key name or pattern gives it away.
        redacted = self.redactor.redact(
            {"msg": f"upstream echoed {ACCESS} back"})
        self.assertEqual(redacted["msg"],
                         "upstream echoed <redacted-token> back")


if __name__ == "__main__":
    unittest.main()
