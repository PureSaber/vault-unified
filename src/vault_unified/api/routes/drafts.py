from __future__ import annotations

from uuid import UUID
from contextlib import contextmanager, ExitStack
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from vault_unified.api.deps import get_token, get_vault
from vault_unified.editor_drafts import records, save, discard
from vault_unified.session import sessions
from vault_unified.storage import StorageError

router = APIRouter(prefix="/personal/drafts", tags=["personal"])


@contextmanager
def active_session(token, vault):
    with ExitStack() as stack:
        try:
            stack.enter_context(sessions.active(token, vault))
        except PermissionError:
            raise HTTPException(401, "Unlock again before using drafts") from None
        # Storage PermissionError is a failed write, not expired authorization.
        yield


class DraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: dict = Field(repr=False)


@router.get("")
def list_drafts(response: Response, vault=Depends(get_vault), token: str = Depends(get_token)) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with active_session(token, vault):
        return {"items": [{"id": key, "saved_at": value["saved_at"]} for key, value in records(vault.local).items()]}


@router.get("/{draft_id}")
def read_draft(draft_id: UUID, response: Response, vault=Depends(get_vault), token: str = Depends(get_token)) -> dict:
    response.headers["Cache-Control"] = "no-store"
    with active_session(token, vault):
        value = records(vault.local).get(str(draft_id))
        if value is None:
            raise HTTPException(404, "Draft was not found")
        return value["content"]


@router.put("/{draft_id}")
def save_draft(draft_id: UUID, body: DraftIn, vault=Depends(get_vault), token: str = Depends(get_token)) -> dict:
    try:
        with active_session(token, vault):
            save(vault.local, str(draft_id), body.content)
    except (ValueError, OSError, StorageError):
        raise HTTPException(409, "Could not save the encrypted draft") from None
    return {"saved": True}


@router.delete("/{draft_id}")
def delete_draft(draft_id: UUID, vault=Depends(get_vault), token: str = Depends(get_token)) -> dict:
    with active_session(token, vault):
        discard(vault.local, str(draft_id))
    return {"discarded": True}
