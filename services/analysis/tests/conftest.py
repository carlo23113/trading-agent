"""Keep analysis tests offline regardless of operator shell configuration."""

import os

os.environ.pop("OPENAI_API_KEY", None)
os.environ.update(
    LLM_PROVIDER="MOCK",
    LLM_MODEL="mock-selector-v1",
    LLM_ALLOW_PAID="false",
    LLM_MAX_TOOL_CALLS="5",
    LLM_TIMEOUT_MS="10000",
)
