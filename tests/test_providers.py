"""The Gemini client: which model is asked, and what happens at a limit. No network is used."""

import json
import unittest
from typing import Any

try:
    import httpx

    from careergraph import providers
    from careergraph.providers import Gemini, ProviderError
except ImportError as error:
    raise unittest.SkipTest(f"the api extra is not installed: {error.name}") from None

GOOD = {"candidates": [{"content": {"parts": [{"text": '{"a": 1}'}]}}]}


def limit(seconds: str) -> httpx.Response:
    return httpx.Response(429, json={"error": {"details": [{"retryDelay": seconds}]}})


class GeminiTests(unittest.TestCase):
    def setUp(self) -> None:
        providers._resting.clear()
        self.addCleanup(providers._resting.clear)

    def client(self, replies: dict[str, Any], *models: str) -> tuple[Gemini, list[tuple[str, dict[str, Any]]]]:
        asked: list[tuple[str, dict[str, Any]]] = []

        def answer(request: httpx.Request) -> httpx.Response:
            name = request.url.path.split("/")[-1].split(":")[0]
            asked.append((name, json.loads(request.content)))
            reply = replies[name]
            return reply.pop(0) if isinstance(reply, list) else reply

        gemini = Gemini("key", models)
        gemini._http.close()
        gemini._http = httpx.Client(transport=httpx.MockTransport(answer), base_url="https://example.com/v1beta")
        self.addCleanup(gemini._http.close)
        return gemini, asked

    def test_a_model_over_its_daily_limit_is_not_asked_again(self) -> None:
        gemini, asked = self.client({"one": limit("42054s"), "two": httpx.Response(200, json=GOOD)}, "one", "two")
        for _ in range(2):
            result, usage = gemini.generate("", "hi", {})
            self.assertEqual((result, usage.model), ({"a": 1}, "two"))
        self.assertEqual([name for name, _ in asked], ["one", "two", "two"])

    def test_a_short_limit_is_waited_out(self) -> None:
        gemini, asked = self.client({"one": [limit("0.05s"), httpx.Response(200, json=GOOD)]}, "one")
        self.assertEqual(gemini.generate("", "hi", {})[0], {"a": 1})
        self.assertEqual(len(asked), 2)

    def test_a_long_limit_is_reported_at_once(self) -> None:
        gemini, asked = self.client({"one": limit("300s")}, "one")
        with self.assertRaises(ProviderError) as caught:
            gemini.generate("", "hi", {})
        self.assertGreater(caught.exception.retry_after, 290)
        self.assertEqual(len(asked), 1)

    def test_each_model_gets_the_thinking_setting_it_knows(self) -> None:
        gemini, asked = self.client({"gemini-3.5-x": limit("99s"), "gemini-2.5-x": httpx.Response(200, json=GOOD)}, "gemini-3.5-x", "gemini-2.5-x")
        gemini.generate("", "hi", {})
        self.assertEqual([body["generationConfig"]["thinkingConfig"] for _, body in asked], [{"thinkingLevel": "low"}, {"thinkingBudget": 512}])

    def test_errors_never_show_the_key(self) -> None:
        gemini, _ = self.client({"one": httpx.Response(400, text="bad key")}, "one")
        with self.assertRaises(ProviderError) as caught:
            gemini.generate("", "hi", {})
        self.assertEqual(str(caught.exception), "one: HTTP 400")


if __name__ == "__main__":
    unittest.main()
