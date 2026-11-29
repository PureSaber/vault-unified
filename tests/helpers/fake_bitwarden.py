from __future__ import annotations

import copy

from vault_unified.models import SecretEntry, Source
from vault_unified.sync.ledger import AdapterCapabilities


class FakeBitwarden:
    name = "Bitwarden"
    source = Source.BITWARDEN
    capabilities = AdapterCapabilities(
        authoritative_list=True,
        revision_token=True,
        idempotent_create=False,
        delete_confirm=True,
        absence_is_delete=False,
    )

    def __init__(self) -> None:
        self.entries: dict[str, SecretEntry] = {}
        self.create_calls = 0
        self.update_calls = 0
        self.delete_calls = 0
        self.available = True

    def is_configured(self) -> bool:
        return True

    def is_available(self) -> bool:
        return self.available

    def list_entries(self) -> list[SecretEntry]:
        return [copy.deepcopy(entry) for entry in self.entries.values()]

    def get_entry(self, external_id: str) -> SecretEntry | None:
        value = self.entries.get(external_id)
        return copy.deepcopy(value) if value else None

    def create_entry(
        self,
        entry: SecretEntry,
        *,
        operation_id: str | None = None,
    ) -> SecretEntry:
        assert operation_id
        self.create_calls += 1
        external_id = f"bw-{self.create_calls}"
        remote = copy.deepcopy(entry)
        remote.external_id = external_id
        remote.link_source(Source.BITWARDEN, external_id)
        remote.remote_updated_at = f"revision-{self.create_calls}"
        self.entries[external_id] = remote
        return copy.deepcopy(remote)

    def update_entry(
        self,
        entry: SecretEntry,
        *,
        operation_id: str | None = None,
    ) -> SecretEntry:
        assert operation_id
        self.update_calls += 1
        external_id = entry.get_linked_id(Source.BITWARDEN)
        self.entries[external_id] = copy.deepcopy(entry)
        return copy.deepcopy(entry)

    def delete_entry(
        self,
        external_id: str,
        *,
        permanent: bool = False,
        operation_id: str | None = None,
    ) -> None:
        assert operation_id
        self.delete_calls += 1
        self.entries.pop(external_id, None)
