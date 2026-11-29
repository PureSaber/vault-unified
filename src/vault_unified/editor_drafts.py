"""Incomplete edits encrypted by the vault writer, never exposed as accounts."""
from __future__ import annotations

import copy
import json
import time

NAMESPACE = "vault_unified:editor_drafts"
MAX_DRAFTS = 20
MAX_DRAFT_BYTES = 8 * 1024 * 1024


def records(local) -> dict:
    value = local.metadata_value(NAMESPACE)
    if value is None:
        return {}
    if not isinstance(value, dict) or value.get("version") != 1 or not isinstance(value.get("items"), dict):
        raise ValueError("Unsupported editor draft format")
    return value["items"]


def save(local, draft_id: str, content: dict) -> None:
    # Allow incomplete fields; the normal entry validator runs only on Save.
    if set(content) != {"draft", "original", "entry"} or not all(isinstance(content[k], dict) for k in ("draft", "original")):
        raise ValueError("Invalid editor draft")
    if content["entry"] is not None and not isinstance(content["entry"], dict):
        raise ValueError("Invalid editor draft")
    if len(json.dumps(content, ensure_ascii=False, allow_nan=False).encode("utf-8")) > MAX_DRAFT_BYTES:
        raise ValueError("Editor draft is too large")
    def transform(value):
        if value is not None and (not isinstance(value, dict) or value.get("version") != 1 or not isinstance(value.get("items"), dict)):
            raise ValueError("Unsupported editor draft format")
        items = copy.deepcopy((value or {"items": {}})["items"])
        if draft_id not in items and len(items) >= MAX_DRAFTS:
            raise ValueError("Resume or discard an existing draft first")
        items[draft_id] = {"content": copy.deepcopy(content), "saved_at": time.time()}
        return {"version": 1, "items": items}
    local.update_metadata(NAMESPACE, transform)


def without(metadata: dict, draft_id: str) -> dict:
    result = copy.deepcopy(metadata)
    state = result.get(NAMESPACE)
    if state and draft_id in state["items"]:
        del state["items"][draft_id]
    return result


def discard(local, draft_id: str) -> None:
    if draft_id in records(local):
        local.update_metadata(NAMESPACE, lambda value: {**value, "items": {key: item for key, item in value["items"].items() if key != draft_id}})
