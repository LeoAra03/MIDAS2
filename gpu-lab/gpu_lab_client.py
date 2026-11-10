"""Bounded client for the authenticated GPU Lab Gradio endpoint."""

from __future__ import annotations

import argparse
import os
import queue
import threading
import time
from dataclasses import dataclass

from gradio_client import Client


MAX_PROMPT_CHARS = 8_000
MAX_TOTAL_SECONDS = 270
MAX_HISTORY_TURNS = 8
MAX_HISTORY_CHARS = 4_000


class GpuLabError(RuntimeError):
    """Expected failure while calling the optional GPU Lab."""


@dataclass(frozen=True)
class GpuLabConfig:
    space: str = "haloharry2003/asdf"
    username: str = "api"
    timeout_seconds: int = MAX_TOTAL_SECONDS

    @classmethod
    def from_environment(cls) -> "GpuLabConfig":
        space = os.environ.get("GPU_LAB_SPACE", cls.space)
        username = os.environ.get("GPU_LAB_USERNAME", cls.username)
        timeout_raw = os.environ.get("GPU_LAB_TIMEOUT_SECONDS", str(cls.timeout_seconds))
        try:
            timeout = int(timeout_raw)
        except ValueError as exc:
            raise GpuLabError("GPU_LAB_TIMEOUT_SECONDS debe ser un entero.") from exc
        if timeout < 1 or timeout > MAX_TOTAL_SECONDS:
            raise GpuLabError(f"El timeout debe estar entre 1 y {MAX_TOTAL_SECONDS} segundos.")
        return cls(space=space, username=username, timeout_seconds=timeout)


def _bounded_history(history: list[dict[str, str]] | None) -> list[dict[str, str]]:
    if not history:
        return []
    bounded: list[dict[str, str]] = []
    for turn in history[-MAX_HISTORY_TURNS:]:
        role = turn.get("role")
        content = turn.get("content")
        if role in {"user", "assistant"} and isinstance(content, str):
            bounded.append({"role": role, "content": content[-MAX_HISTORY_CHARS:]})
    return bounded


def generate(prompt: str, history: list[dict[str, str]] | None = None) -> str:
    """Generate one bounded answer; never retries a generation automatically."""

    if not isinstance(prompt, str) or not prompt.strip():
        raise GpuLabError("El prompt no puede estar vacío.")
    if len(prompt) > MAX_PROMPT_CHARS:
        raise GpuLabError(f"El prompt no puede superar {MAX_PROMPT_CHARS} caracteres.")

    config = GpuLabConfig.from_environment()
    api_key = os.environ.get("GPU_LAB_API_KEY")
    if not api_key:
        raise GpuLabError("GPU_LAB_API_KEY no está configurada.")

    def call() -> object:
        client = Client(
            config.space,
            auth=(config.username, api_key),
            httpx_kwargs={"timeout": config.timeout_seconds},
        )
        return client.predict(
            prompt,
            _bounded_history(history),
            api_name="/chat",
        )

    started = time.monotonic()
    result_queue: queue.Queue[tuple[str, object]] = queue.Queue(maxsize=1)

    def run_call() -> None:
        try:
            result_queue.put(("ok", call()))
        except (OSError, ValueError, TimeoutError) as exc:
            result_queue.put(("error", exc))

    thread = threading.Thread(target=run_call, daemon=True)
    thread.start()
    try:
        status, result = result_queue.get(timeout=config.timeout_seconds)
    except queue.Empty as exc:
        raise GpuLabError("GPU Lab superó el presupuesto de tiempo.") from exc
    if status == "error":
        raise GpuLabError("GPU Lab no disponible; continuar con el flujo local.") from result

    if time.monotonic() - started > config.timeout_seconds:
        raise GpuLabError("GPU Lab superó el presupuesto de tiempo.")
    if not isinstance(result, str) or not result.strip():
        raise GpuLabError("GPU Lab devolvió una respuesta vacía.")
    return result.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="Ejecuta una tarea acotada en GPU Lab.")
    parser.add_argument("prompt", help="Prompt no sensible de hasta 8.000 caracteres.")
    args = parser.parse_args()
    try:
        print(generate(args.prompt))
    except GpuLabError as exc:
        print(f"GPU Lab: {exc}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
