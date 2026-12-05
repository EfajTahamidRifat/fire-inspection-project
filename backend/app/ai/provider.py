"""One interface for every AI model. DeepSeek today; any OpenAI-compatible model tomorrow
(change AI_BASE_URL / AI_MODEL in .env). `fake` gives deterministic output for tests and
offline demos."""

import base64
import json
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import httpx

from app.config import get_settings

PROMPTS = Path(__file__).parent / "prompts"


@dataclass
class Image:
    data: bytes
    content_type: str


@dataclass
class AIResponse:
    data: dict
    model: str
    prompt_tokens: int | None
    completion_tokens: int | None
    duration_ms: int


def load_prompt(name: str) -> str:
    return (PROMPTS / f"{name}.txt").read_text()


class AIProvider:
    name = "base"
    model = ""

    def complete_json(self, prompt: str, images: list[Image] | None = None) -> AIResponse:
        raise NotImplementedError


class OpenAICompatibleProvider(AIProvider):
    """Works with DeepSeek, OpenAI, OpenRouter and other OpenAI-style chat APIs."""

    def __init__(self, base_url: str, api_key: str, model: str, timeout: int, name: str = "openai-compatible"):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.name = name
        self.client = httpx.Client(timeout=timeout)

    def complete_json(self, prompt: str, images: list[Image] | None = None) -> AIResponse:
        content: list[dict] | str
        if images:
            content = [{"type": "text", "text": prompt}] + [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{im.content_type};base64,{base64.b64encode(im.data).decode()}"},
                }
                for im in images
            ]
        else:
            content = prompt
        started = time.monotonic()
        r = self.client.post(
            f"{self.base_url}/chat/completions",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={
                "model": self.model,
                "messages": [
                    {"role": "system", "content": "You return only valid JSON. No markdown, no commentary."},
                    {"role": "user", "content": content},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.2,
            },
        )
        r.raise_for_status()
        body = r.json()
        text = body["choices"][0]["message"]["content"]
        usage = body.get("usage") or {}
        return AIResponse(
            data=_parse_json(text),
            model=body.get("model", self.model),
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            duration_ms=int((time.monotonic() - started) * 1000),
        )


class FakeProvider(AIProvider):
    """Deterministic stand-in. Reads the step from the prompt and returns plausible output."""

    name = "fake"
    model = "fake-1"

    def complete_json(self, prompt: str, images: list[Image] | None = None) -> AIResponse:
        if "Return ONLY JSON in this shape" in prompt:  # extract
            loc = _between(prompt, "Location given by technician: ", "\n") or None
            notes = _between(prompt, "Typed notes: ", "\n")
            data = {
                "findings": [
                    {
                        "location_text": None if loc in (None, "None", "not given") else loc,
                        "category": "sprinkler head",
                        "description": f"Deficiency noted: {notes or 'see photo'}".strip(),
                        "severity": "major",
                        "recommended_action": "Replace the affected component and retest.",
                        "confidence": 0.9 if images else 0.6,
                    }
                ]
            }
        elif "PRICE LIST" in prompt:  # match
            first_code = _between(prompt, "PRICE LIST (code | name | category | unit):\n", " |")
            refs = [l.split(" | ")[0] for l in prompt.split("FINDINGS (ref | category | description | recommended action):\n")[1].splitlines() if " | " in l]
            data = {"matches": [{"finding_ref": r, "code": first_code or None, "quantity": 1, "confidence": 0.8} for r in refs]}
        else:  # summary
            data = {"summary": "The inspection found items that need attention. Details and recommended actions are listed below."}
        return AIResponse(data=data, model=self.model, prompt_tokens=0, completion_tokens=0, duration_ms=1)


def _between(s: str, start: str, end: str) -> str:
    if start not in s:
        return ""
    rest = s.split(start, 1)[1]
    return rest.split(end, 1)[0].strip()


def _parse_json(text: str) -> dict:
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("{"):]
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("AI did not return JSON")
    return json.loads(text[start : end + 1])


@lru_cache
def get_provider() -> AIProvider:
    s = get_settings()
    if s.ai_provider == "fake":
        return FakeProvider()
    if not s.ai_api_key:
        raise RuntimeError("AI_API_KEY is not set")
    return OpenAICompatibleProvider(s.ai_base_url, s.ai_api_key, s.ai_model, s.ai_timeout_seconds, name=s.ai_provider)
