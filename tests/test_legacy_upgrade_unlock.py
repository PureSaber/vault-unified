from __future__ import annotations

import copy
import hashlib
from pathlib import Path

import pytest

from vault_unified import backup_manager, device_keyring, storage
from vault_unified.crypto import decrypt_payload, write_encrypted_file
from vault_unified.local_store import LocalVault
from vault_unified.models import SecretEntry
from vault_unified.personal_data import update_data
from vault_unified.session import SessionManager
from vault_unified.template_data import set_template
from vault_unified.vault_format import V3Container, parse_vault_container

PASSWORD = "generated-fixture-master-only"


class MemoryBackend:
    def __init__(self):
        self.records = {}
        self.fail_device_write = False

    def get_password(self, service, account):
        return self.records.get((service, account))

    def set_password(self, service, account, value):
        if service == device_keyring.DEVICE_SERVICE and self.fail_device_write:
            raise OSError("generated keyring write failure")
        self.records[(service, account)] = value

    def delete_password(self, service, account):
        del self.records[(service, account)]


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    backend = MemoryBackend()
    monkeypatch.setattr(device_keyring, "get_approved_backend", lambda: backend)
    monkeypatch.setattr(backup_manager, "backup_catalog_path", lambda: tmp_path / "catalog.json")
    monkeypatch.setattr(backup_manager, "default_backup_dir", lambda: tmp_path / "backups")
    return tmp_path / "synthetic.vault", backend


def upgrade(vault):
    return vault.upgrade_payload(expected_generation=vault.generation,
        expected_sha256=hashlib.sha256(vault.vault_path.read_bytes()).hexdigest())


@pytest.mark.parametrize("saved", [PASSWORD, None, "generated-other-vault-password"])
def test_upgrade_preserves_matching_saved_unlock_and_master_password(isolated, monkeypatch, saved):
    path, backend = isolated
    if saved is not None:
        backend.records[("vault-unified", "master-password")] = saved
    monkeypatch.setattr("vault_unified.session.get_master_password", lambda: saved)
    vault = LocalVault.create(path, PASSWORD)
    before = path.read_bytes()
    backup = upgrade(vault)
    assert Path(backup).read_bytes() == before
    SessionManager().unlock(PASSWORD, vault_path=path)
    if saved == PASSWORD:
        # Both the empty normal unlock form and the dedicated saved button use this path.
        SessionManager().unlock(vault_path=path)
        assert device_keyring.device_unlock_available(path)
    else:
        assert device_keyring.device_slot_metadata(path) is None
    assert backend.records.get(("vault-unified", "master-password")) == saved
    assert isinstance(parse_vault_container(path.read_bytes()), V3Container)


def test_saved_unlock_write_failure_does_not_activate_upgrade(isolated):
    path, backend = isolated
    backend.records[("vault-unified", "master-password")] = PASSWORD
    backend.fail_device_write = True
    vault = LocalVault.create(path, PASSWORD)
    before = path.read_bytes()
    with pytest.raises(device_keyring.DeviceKeyringError, match="preserve saved unlock"):
        upgrade(vault)
    assert path.read_bytes() == before and vault.payload_version == 2
    assert backend.records == {("vault-unified", "master-password"): PASSWORD}
    assert LocalVault(path, PASSWORD).payload_version == 2


def test_failed_activation_removes_only_new_device_record(isolated, monkeypatch):
    path, backend = isolated
    backend.records[("vault-unified", "master-password")] = PASSWORD
    vault = LocalVault.create(path, PASSWORD)
    before = path.read_bytes()
    writer = storage.atomic_write_bytes

    def fail_active(target, *args, **kwargs):
        if target == path:
            raise OSError("generated replacement failure")
        return writer(target, *args, **kwargs)

    monkeypatch.setattr(storage, "atomic_write_bytes", fail_active)
    with pytest.raises(OSError, match="replacement failure"):
        upgrade(vault)
    assert path.read_bytes() == before
    assert backend.records == {("vault-unified", "master-password"): PASSWORD}


def test_post_activation_error_keeps_device_key_for_recovery(isolated, monkeypatch):
    path, backend = isolated
    backend.records[("vault-unified", "master-password")] = PASSWORD
    vault = LocalVault.create(path, PASSWORD)
    writer = storage.atomic_write_bytes

    def activate_then_fail(target, *args, **kwargs):
        result = writer(target, *args, **kwargs)
        if target == path:
            raise OSError("generated post-replacement failure")
        return result

    monkeypatch.setattr(storage, "atomic_write_bytes", activate_then_fail)
    with pytest.raises(OSError, match="post-replacement"):
        upgrade(vault)
    assert device_keyring.device_unlock_available(path)
    SessionManager().unlock(PASSWORD, vault_path=path)
    SessionManager().unlock(vault_path=path)


def legacy_template_file(path):
    entry = SecretEntry(title="Historical API credential", password="generated-entry-value")
    update_data(entry, entry_type="api_credential")
    set_template(entry, {"environment": "development"})
    payload = {"version": 2, "entries": {entry.id: entry.to_dict()}}
    write_encrypted_file(path, PASSWORD, payload)
    return entry, payload


def test_import_logins_retains_historical_templates_without_format_upgrade(isolated):
    path, _ = isolated
    historical, before = legacy_template_file(path)
    vault = LocalVault(path, PASSWORD)
    logins = [SecretEntry(title=f"Google login {index}", username="nobody@example.invalid",
        password="", url=f"https://site{index}.example.invalid/",
        notes="Sign in with Google") for index in range(27)]
    vault.commit_import_batch(logins, updated_entry_ids=set(),
        expected_generation=vault.generation, expected_digest=vault.state_digest())
    restored = decrypt_payload(PASSWORD, path.read_bytes())
    assert restored["version"] == 2
    assert restored["entries"][historical.id] == before["entries"][historical.id]
    assert len(restored["entries"]) == 28
    assert all(restored["entries"][entry.id]["password"] == "" for entry in logins)
    assert not isinstance(parse_vault_container(path.read_bytes()), V3Container)
    SessionManager().unlock(PASSWORD, vault_path=path)


def test_new_or_changed_templates_still_require_upgrade(isolated):
    path, _ = isolated
    historical, _ = legacy_template_file(path)
    vault = LocalVault(path, PASSWORD)
    before = path.read_bytes()
    new = copy.deepcopy(historical)
    new.id = SecretEntry(title="New credential").id
    with pytest.raises(ValueError, match="Upgrade"):
        vault.add(new)
    edited = copy.deepcopy(historical)
    set_template(edited, {"environment": "production"})
    with pytest.raises(ValueError, match="Upgrade"):
        vault.commit_entry(edited, create=False, expected_updated_at=historical.updated_at)
    assert path.read_bytes() == before
    vault.add(SecretEntry(title="Ordinary login", password=""))
    assert len(LocalVault(path, PASSWORD).list_entries()) == 2
