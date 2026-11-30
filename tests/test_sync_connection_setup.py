from unittest.mock import patch

import pytest

from test_sync_preview import api_client, FakeBitwarden, _headers, _unlock
from vault_unified.models import SecretEntry, Source
from vault_unified.sync.preview import preview_store


def remote(adapter, title="Generated setup account"):
    item = SecretEntry(title=title, username="generated-setup-user", password="generated-setup-password", source=Source.BITWARDEN, external_id="setup-1", remote_updated_at="revision-1")
    item.link_source(Source.BITWARDEN, "setup-1")
    adapter.entries[item.external_id] = item


def preview(client, token, **overrides):
    response = client.post("/api/sync/preview", headers=_headers(token), json={"include_pull": True, "include_push": False, "sources": ["bitwarden"], **overrides})
    assert response.status_code == 200
    return response.json()


def execute(client, token, plan):
    return client.post("/api/sync/execute", headers=_headers(token), json={"preview_token": plan["preview_token"], "enable_connection": True})


@pytest.mark.parametrize("existing,empty", [(False, False), (True, False), (False, True)])
def test_confirmed_import_enables_source_without_invalidating_preview(api_client, existing, empty):
    client, _ = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    if not empty:
        remote(adapter)
    client.put("/api/sync/preferences", headers=_headers(token), json={"enabled_sources": ["bitwarden"] if existing else []})
    with patch("vault_unified.manager.get_adapter", return_value=adapter), patch("vault_unified.sync.engine.get_adapter", return_value=adapter):
        plan = preview(client, token)
        assert client.get("/api/entries", headers=_headers(token)).json() == []
        result = execute(client, token, plan)
        assert result.status_code == 200, result.text
        assert result.json()["errors"] == []
        assert client.get("/api/sync/preferences", headers=_headers(token)).json()["enabled_sources"] == ["bitwarden"]
        assert len(client.get("/api/entries", headers=_headers(token)).json()) == (0 if empty else 1)
        assert adapter.create_calls == adapter.update_calls == adapter.delete_calls == 0
        duplicate = preview(client, token)
        assert duplicate["totals"]["pull_add"] == 0
        assert execute(client, token, duplicate).status_code == 200
        assert len(client.get("/api/entries", headers=_headers(token)).json()) == (0 if empty else 1)
        assert execute(client, token, plan).status_code == 409


@pytest.mark.parametrize("changed", ["local", "remote", "expired", "unavailable"])
def test_stale_or_failed_setup_never_enables_or_applies_import(api_client, changed):
    client, _ = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    remote(adapter)
    client.put("/api/sync/preferences", headers=_headers(token), json={"enabled_sources": []})
    with patch("vault_unified.manager.get_adapter", return_value=adapter), patch("vault_unified.sync.engine.get_adapter", return_value=adapter):
        plan = preview(client, token)
        if changed == "local":
            client.post("/api/entries", headers=_headers(token), json={"title": "Generated intervening edit"})
        elif changed == "remote":
            adapter.entries["setup-1"].notes = "Generated changed remote state"
        elif changed == "expired":
            with patch.object(preview_store, "_clock", return_value=10**12):
                assert execute(client, token, plan).status_code == 409
        else:
            adapter.available = False
        before = client.get("/api/entries", headers=_headers(token)).json()
        assert execute(client, token, plan).status_code == 409
        assert client.get("/api/sync/preferences", headers=_headers(token)).json()["enabled_sources"] == []
        assert client.get("/api/entries", headers=_headers(token)).json() == before
        assert adapter.create_calls == adapter.update_calls == adapter.delete_calls == 0


def test_setup_cannot_enable_a_push_or_multisource_preview(api_client):
    client, _ = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    client.put("/api/sync/preferences", headers=_headers(token), json={"enabled_sources": []})
    with patch("vault_unified.manager.get_adapter", return_value=adapter):
        plan = preview(client, token, include_push=True)
        assert execute(client, token, plan).status_code == 409
        assert client.get("/api/sync/preferences", headers=_headers(token)).json()["enabled_sources"] == []


def test_setup_keeps_conflicting_local_and_remote_versions(api_client):
    client, _ = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    remote(adapter)
    with patch("vault_unified.manager.get_adapter", return_value=adapter), patch("vault_unified.sync.engine.get_adapter", return_value=adapter):
        assert execute(client, token, preview(client, token)).status_code == 200
        item = client.get("/api/entries", headers=_headers(token)).json()[0]
        saved = client.patch(f"/api/entries/{item['id']}", headers=_headers(token), json={"password": "generated-local-conflict"})
        assert saved.status_code == 200
        adapter.entries["setup-1"].password = "generated-remote-conflict"
        adapter.entries["setup-1"].remote_updated_at = "revision-2"
        plan = preview(client, token)
        assert plan["totals"]["pull_conflict"] == 1
        response = execute(client, token, plan)
        assert response.status_code == 200
        assert response.json()["conflicts"]
        current = client.get(f"/api/entries/{item['id']}?reveal=true", headers=_headers(token)).json()
        assert current["password"] == "generated-local-conflict"
        assert adapter.entries["setup-1"].password == "generated-remote-conflict"
        assert adapter.create_calls == adapter.update_calls == adapter.delete_calls == 0


def test_setup_rejects_multisource_and_unauthenticated_confirmation(api_client):
    client, _ = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    with patch("vault_unified.manager.get_adapter", return_value=adapter):
        plan = preview(client, token, sources=["bitwarden", "keepassxc"])
        assert execute(client, token, plan).status_code == 409
        plan = preview(client, token)
        assert client.post("/api/sync/execute", headers=_headers(), json={"preview_token": plan["preview_token"], "enable_connection": True}).status_code == 401


def test_lock_during_remote_revalidation_cannot_enable_or_import(api_client):
    from vault_unified.session import sessions
    from vault_unified.sync_prefs import load_prefs
    client, path = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    remote(adapter)
    client.put("/api/sync/preferences", headers=_headers(token), json={"enabled_sources": []})
    with patch("vault_unified.manager.get_adapter", return_value=adapter), patch("vault_unified.sync.engine.get_adapter", return_value=adapter):
        plan = preview(client, token)
        before = path.read_bytes()
        vault = sessions.get(token)
        original = vault.preview_sync
        def revoked(*args, **kwargs):
            fresh = original(*args, **kwargs)
            sessions.lock_all()
            return fresh
        with patch.object(vault, "preview_sync", side_effect=revoked):
            assert execute(client, token, plan).status_code == 401
        assert path.read_bytes() == before
        assert load_prefs(path).enabled_sources == []
        assert adapter.create_calls == adapter.update_calls == adapter.delete_calls == 0

@pytest.mark.parametrize("mode", ["reported", "unexpected"])
def test_failure_after_persisting_connection_remains_visible_without_importing(api_client, mode):
    """A failed pull must not hide the already committed connection preference."""
    from vault_unified.session import sessions
    from vault_unified.sync.engine import SyncResult

    client, path = api_client
    token = _unlock(client)
    adapter = FakeBitwarden()
    remote(adapter)
    client.put("/api/sync/preferences", headers=_headers(token), json={"enabled_sources": []})
    with patch("vault_unified.manager.get_adapter", return_value=adapter), patch("vault_unified.sync.engine.get_adapter", return_value=adapter):
        plan = preview(client, token)
        vault = sessions.get(token)
        if mode == "reported":
            with patch.object(vault, "execute_sync", return_value=SyncResult(errors=["pull bitwarden: ConnectionError"])):
                response = execute(client, token, plan)
            assert response.status_code == 200
            assert response.json()["errors"] == ["pull bitwarden: ConnectionError"]
        else:
            with patch.object(vault, "execute_sync", side_effect=RuntimeError("Generated unexpected import failure")):
                with pytest.raises(RuntimeError, match="Generated unexpected import failure"):
                    execute(client, token, plan)

        assert client.get("/api/sync/preferences", headers=_headers(token)).json()["enabled_sources"] == ["bitwarden"]
        assert client.get("/api/entries", headers=_headers(token)).json() == []
        assert adapter.create_calls == adapter.update_calls == adapter.delete_calls == 0
