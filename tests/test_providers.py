"""The clients for Gemini and Groq: which model is asked, and what happens at a limit. No network is used."""

import json
import unittest
from typing import Any

try:
    import httpx

    from careergraph import providers
    from careergraph.providers import Fallback, Gemini, Groq, ProviderError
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


TOOL = {"name": "open_node", "description": "Opens a node.", "parametersJsonSchema": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}}


class GroqTests(unittest.TestCase):
    def setUp(self) -> None:
        providers._resting.clear()
        self.addCleanup(providers._resting.clear)

    def groq(self, replies: dict[str, Any], *models: str) -> tuple[Groq, list[dict[str, Any]]]:
        asked: list[dict[str, Any]] = []

        def answer(request: httpx.Request) -> httpx.Response:
            asked.append(json.loads(request.content))
            reply = replies[asked[-1]["model"]]
            return reply if isinstance(reply, httpx.Response) else httpx.Response(200, json={"choices": [{"message": reply}], "usage": {"prompt_tokens": 7, "completion_tokens": 3}})

        groq = Groq("key", models)
        groq._http.close()
        groq._http = httpx.Client(transport=httpx.MockTransport(answer), base_url="https://example.com/v1")
        self.addCleanup(groq._http.close)
        return groq, asked

    def gemini(self, reply: httpx.Response) -> Gemini:
        gemini = Gemini("key", ["gem"])
        gemini._http.close()
        gemini._http = httpx.Client(transport=httpx.MockTransport(lambda _: reply), base_url="https://example.com/v1beta")
        self.addCleanup(gemini._http.close)
        return gemini

    def test_a_reply_must_fill_every_field_of_the_schema(self) -> None:
        groq, asked = self.groq({"one": {"content": '{"a": 1}'}}, "one")
        inner = {"type": "object", "properties": {"b": {"type": "string"}}}
        result, usage = groq.generate("Rules", "hi", {"type": "object", "properties": {"a": {"type": "array", "items": inner}}, "required": []})
        self.assertEqual((result, usage.model, usage.input_tokens, usage.output_tokens), ({"a": 1}, "one", 7, 3))
        schema = asked[0]["response_format"]["json_schema"]["schema"]
        self.assertEqual((schema["required"], schema["additionalProperties"]), (["a"], False))
        self.assertEqual((schema["properties"]["a"]["items"]["required"], schema["properties"]["a"]["items"]["additionalProperties"]), (["b"], False))
        self.assertEqual(asked[0]["messages"], [{"role": "system", "content": "Rules"}, {"role": "user", "content": "hi"}])

    def test_a_tool_call_and_its_result_stay_paired(self) -> None:
        call = {"tool_calls": [{"id": "x1", "function": {"name": "open_node", "arguments": '{"name": "TideWatch"}'}}]}
        groq, asked = self.groq({"one": call}, "one")
        contents = [{"role": "user", "parts": [{"text": "hi"}]}]
        turn = groq.act("Rules", contents, [TOOL])
        self.assertEqual(turn.calls, [{"id": "x1", "name": "open_node", "args": {"name": "TideWatch"}}])
        reply = {"role": "user", "parts": [{"functionResponse": {"name": "open_node", "id": "x1", "response": {"result": "A tide model."}}}]}
        groq.act("Rules", [*contents, turn.content, reply], [TOOL], "one")
        sent = asked[1]["messages"]
        self.assertEqual([m["role"] for m in sent], ["system", "user", "assistant", "tool"])
        self.assertEqual((sent[2]["tool_calls"][0]["id"], sent[3]["tool_call_id"], sent[3]["content"]), ("x1", "x1", "A tide model."))
        self.assertEqual(asked[1]["tool_choice"], "required")

    def test_another_model_goes_on_when_one_is_over_its_limit(self) -> None:
        call = {"tool_calls": [{"id": "x1", "function": {"name": "open_node", "arguments": "{}"}}]}
        full = httpx.Response(429, headers={"retry-after": "900"}, text="limit")
        groq, asked = self.groq({"one": full, "two": call}, "one", "two")
        self.assertEqual(groq.act("", [{"role": "user", "parts": [{"text": "hi"}]}], [TOOL], "one").usage.model, "two")
        self.assertEqual([body["model"] for body in asked], ["one", "two"])
        self.assertGreater(providers._resting["one"], providers.time.monotonic() + 800)

    def test_a_reply_that_cannot_be_read_is_an_error(self) -> None:
        for message in ({"content": "sorry"}, {"content": None}):
            groq, _ = self.groq({"one": message}, "one")
            with self.assertRaises(ProviderError):
                groq.generate("", "hi", {})
            with self.assertRaises(ProviderError):
                groq.act("", [{"role": "user", "parts": [{"text": "hi"}]}], [TOOL])

    def test_groq_answers_only_when_gemini_cannot(self) -> None:
        groq, asked = self.groq({"one": {"content": '{"a": 2}'}}, "one")
        self.assertEqual(Fallback(self.gemini(httpx.Response(200, json=GOOD)), groq).generate("", "hi", {})[0], {"a": 1})
        self.assertEqual(asked, [])
        with self.assertLogs("careergraph", "WARNING"):
            self.assertEqual(Fallback(self.gemini(limit("42054s")), groq).generate("", "hi", {})[0], {"a": 2})

    def test_a_conversation_that_gemini_began_is_not_handed_over(self) -> None:
        groq, asked = self.groq({"one": {"content": "{}"}}, "one")
        with self.assertRaises(ProviderError):
            Fallback(self.gemini(limit("42054s")), groq).act("", [{"role": "user", "parts": [{"text": "hi"}]}], [TOOL], "gem")
        self.assertEqual(asked, [])


if __name__ == "__main__":
    unittest.main()
