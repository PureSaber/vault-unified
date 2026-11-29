from __future__ import annotations

import os
import secrets
import stat
from uuid import uuid4
from unittest.mock import patch
import pytest

from test_browser_daily_use import app
from vault_unified.editor_drafts import NAMESPACE, MAX_DRAFT_BYTES, records, save
from vault_unified.crypto import recover_encrypted_file
from vault_unified.local_store import LocalVault
from vault_unified.models import SecretEntry
from vault_unified.personal_sync.payload import project, materialize
from vault_unified.session import sessions
from vault_unified.v3_crypto import create_v3_file


def draft_content():
    return {"draft": {"password": secrets.token_urlsafe(24), "notes": "Generated incomplete note"}, "original": {}, "entry": None}


def test_checkpoint_survives_lock_and_reopen_without_plaintext_or_account_creation(app):
    draft_id, content = str(uuid4()), draft_content()
    url = f"/api/personal/drafts/{draft_id}"
    assert app.client.put(url, headers=app.desktop, json={"content": content}).status_code == 200
    assert content["draft"]["password"].encode() not in app.path.read_bytes()
    listed = app.client.get("/api/personal/drafts", headers=app.desktop)
    assert listed.headers["cache-control"] == "no-store"
    assert content["draft"]["password"] not in listed.text
    assert app.client.get(url, headers=app.desktop).json() == content
    assert app.client.get("/api/entries", headers=app.desktop).json() == []
    sessions.lock_all()
    assert app.client.get(url, headers=app.desktop).status_code == 401
    assert app.client.put(url, headers=app.desktop, json={"content": content}).status_code == 401
    assert app.client.delete(url, headers=app.desktop).status_code == 401
    reopened = LocalVault(app.path, app.master)
    assert records(reopened)[draft_id]["content"] == content


def test_browser_cannot_read_write_or_discard_desktop_drafts(app):
    url = f"/api/personal/drafts/{uuid4()}"
    for method in ("get", "delete", "put"):
        response = getattr(app.client, method)(url, headers=app.browser, **({"json": {"content": draft_content()}} if method == "put" else {}))
        assert response.status_code in {401, 403}


def test_drafts_are_local_and_preserved_by_sync_materialization(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    payload = app.vault.local.export_payload()
    objects = project(payload)
    assert "metadata/" + NAMESPACE not in objects
    result = materialize(payload, objects, {})
    assert result["metadata"][NAMESPACE] == payload["metadata"][NAMESPACE]
    with pytest.raises(ValueError):
        materialize(payload, {**objects, "metadata/" + NAMESPACE: {"data": payload["metadata"][NAMESPACE]}}, {})


def test_save_consumes_matching_draft_atomically_and_failure_preserves_it(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    candidate = SecretEntry(title="Generated committed account")
    before = app.path.read_bytes()
    with patch.object(app.vault.local, "_write_payload", side_effect=OSError("generated write failure")):
        with pytest.raises(OSError):
            app.vault.local.commit_entry(candidate, create=True, completed_draft_id=draft_id)
    assert app.path.read_bytes() == before and draft_id in records(app.vault.local)
    assert app.vault.local.get(candidate.id) is None
    app.vault.local.commit_entry(candidate, create=True, completed_draft_id=draft_id)
    reopened = LocalVault(app.path, app.master)
    assert draft_id not in records(reopened) and reopened.get(candidate.id) is not None


def test_stale_entry_cannot_be_overwritten_by_recovered_draft(app):
    candidate = SecretEntry(title="Generated original")
    app.vault.local.commit_entry(candidate, create=True)
    draft_id = str(uuid4())
    save(app.vault.local, draft_id, draft_content())
    candidate.title = "Generated stale edit"
    with pytest.raises(ValueError):
        app.vault.local.commit_entry(candidate, create=False, expected_updated_at="stale", completed_draft_id=draft_id)
    assert draft_id in records(app.vault.local)


def test_discard_is_idempotent_and_checkpoint_updates_replace_same_record(app):
    draft_id = str(uuid4())
    url = f"/api/personal/drafts/{draft_id}"
    for _ in range(2):
        assert app.client.put(url, headers=app.desktop, json={"content": draft_content()}).status_code == 200
    assert len(records(app.vault.local)) == 1
    for _ in range(2):
        assert app.client.delete(url, headers=app.desktop).status_code == 200
    assert app.client.get(url, headers=app.desktop).status_code == 404


def test_invalid_or_oversized_requests_do_not_echo_secret_or_write(app):
    secret = secrets.token_urlsafe(24)
    before = app.path.read_bytes()
    url = f"/api/personal/drafts/{uuid4()}"
    for body in ({"content": secret}, {"content": {"draft": {"password": secret}}}):
        response = app.client.put(url, headers=app.desktop, json=body)
        assert response.status_code in {409, 422} and secret not in response.text
    with pytest.raises(ValueError):
        save(app.vault.local, str(uuid4()), {"draft": {"notes": "x" * MAX_DRAFT_BYTES}, "original": {}, "entry": None})
    assert app.path.read_bytes() == before


def test_legacy_payload_is_not_implicitly_upgraded(tmp_path):
    path, master = tmp_path / "generated-old.vault", secrets.token_urlsafe(32)
    create_v3_file(path, master, {"version": 2, "entries": {}})
    local = LocalVault(path, master)
    before = path.read_bytes()
    with pytest.raises(ValueError):
        save(local, str(uuid4()), draft_content())
    assert path.read_bytes() == before and local.payload_version == 2


def test_checkpoint_failure_leaves_previous_encrypted_checkpoint_intact(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    before = app.path.read_bytes()
    with patch.object(app.vault.local, "_write_payload", side_effect=OSError("generated write failure")):
        response = app.client.put(f"/api/personal/drafts/{draft_id}", headers=app.desktop, json={"content": draft_content()})
    assert response.status_code == 409 and app.path.read_bytes() == before
    assert records(app.vault.local)[draft_id]["content"] == content


def test_storage_permission_failure_keeps_session_and_prior_checkpoint(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    before = app.path.read_bytes()
    with patch.object(app.vault.local, "_write_payload", side_effect=PermissionError("generated read-only storage")):
        response = app.client.put(f"/api/personal/drafts/{draft_id}", headers=app.desktop, json={"content": draft_content()})
    assert response.status_code == 409 and app.path.read_bytes() == before
    assert app.client.get("/api/entries", headers=app.desktop).status_code == 200
    assert app.client.get(f"/api/personal/drafts/{draft_id}", headers=app.desktop).json() == content


@pytest.mark.skipif(os.name != "nt", reason="Windows read-only replacement semantics")
def test_read_only_vault_retains_session_and_checkpoint_through_storage_recovery(app):
    draft_id, content = str(uuid4()), draft_content()
    url = f"/api/personal/drafts/{draft_id}"
    save(app.vault.local, draft_id, content)
    before = app.path.read_bytes()
    next_content = draft_content()
    try:
        app.path.chmod(stat.S_IREAD)
        response = app.client.put(url, headers=app.desktop, json={"content": next_content})
        assert response.status_code == 409 and app.path.read_bytes() == before
        assert app.client.get("/api/entries", headers=app.desktop).status_code == 200
        assert app.client.get(url, headers=app.desktop).json() == content
    finally:
        app.path.chmod(stat.S_IREAD | stat.S_IWRITE)
    # The existing durable writer deliberately retains its interrupted journal.
    assert app.client.put(url, headers=app.desktop, json={"content": next_content}).status_code == 409
    assert app.client.get(url, headers=app.desktop).json() == content
    plan = recover_encrypted_file(app.path, app.master, dry_run=False)
    assert plan.action == "discard_uncommitted" and app.path.read_bytes() == before
    assert app.client.put(url, headers=app.desktop, json={"content": next_content}).status_code == 200
    assert app.client.get(url, headers=app.desktop).json() == next_content


def test_concurrent_file_writer_rejects_checkpoint_without_overwriting_disk(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    other = LocalVault(app.path, app.master)
    account = SecretEntry(title="Generated concurrent account")
    other.commit_entry(account, create=True)
    before = app.path.read_bytes()
    response = app.client.put(f"/api/personal/drafts/{draft_id}", headers=app.desktop, json={"content": draft_content()})
    assert response.status_code == 409 and app.path.read_bytes() == before
    assert app.client.get("/api/entries", headers=app.desktop).status_code == 200
    reopened = LocalVault(app.path, app.master)
    assert records(reopened)[draft_id]["content"] == content
    assert reopened.get(account.id) == account


def test_lock_between_dependency_resolution_and_checkpoint_commit_rejects_write(app, monkeypatch):
    from contextlib import contextmanager
    original = sessions.active

    @contextmanager
    def revoked(token, vault):
        sessions.lock_all()
        with original(token, vault):
            yield

    before = app.path.read_bytes()
    monkeypatch.setattr(sessions, "active", revoked)
    response = app.client.put(f"/api/personal/drafts/{uuid4()}", headers=app.desktop, json={"content": draft_content()})
    assert response.status_code == 401 and app.path.read_bytes() == before


def test_older_entry_writer_preserves_unknown_optional_drafts(app):
    draft_id, content = str(uuid4()), draft_content()
    save(app.vault.local, draft_id, content)
    reopened = LocalVault(app.path, app.master)
    reopened.commit_entry(SecretEntry(title="Generated ordinary edit"), create=True)
    assert records(LocalVault(app.path, app.master))[draft_id]["content"] == content
