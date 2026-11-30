"""Generated external-service fixture for the real desktop API journey."""
import copy
import json
import os
import sys
import time
from types import SimpleNamespace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from helpers.fake_bitwarden import FakeBitwarden
from vault_unified import integration_credentials as credentials
from vault_unified.models import SecretEntry, Source
from vault_unified.sync.preview import preview_store
from vault_unified.adapters import registry
from vault_unified import manager
from vault_unified.sync import engine
from vault_unified.api.routes import integrations

control_path = Path(os.environ["VAULT_FILE"]).parent / "integration-control.json"

def control():
    return json.loads(control_path.read_text()) if control_path.exists() else {}

for spec in credentials.INTEGRATION_SPECS.values():
    for field in spec.fields:
        os.environ.pop(field.key, None)
secrets = {}
credentials._keyring_get = lambda source, key: secrets.get((source, key))
credentials._keyring_set = lambda source, key, value: secrets.__setitem__((source, key), value)
credentials._keyring_delete = lambda source, key: secrets.pop((source, key), None)

class GeneratedBitwarden(FakeBitwarden):
    cli_name = sys.executable

    def is_configured(self):
        return credentials.integration_snapshot("bitwarden")["configured"]

    def is_available(self):
        return self.is_configured() and control().get("available", True)

    def status_message(self):
        return "Generated connection ready" if self.is_available() else "Generated connection unavailable"

    def list_entries(self):
        state = control()
        self.list_reads = getattr(self, "list_reads", 0) + 1
        if state.get("fail_on_list_read") == self.list_reads:
            raise ConnectionError("Generated import read failure")
        if not state.get("available", True):
            raise ConnectionError("Generated network failure")
        if state.get("empty", False):
            self.entries = {}
        else:
            item = SecretEntry(title=state.get("title", "Generated service account"), username="generated-service-user", password=state.get("password", os.environ["UI_TEST_ENTRY_PASSWORD"]), notes="Generated remote note", url="https://generated.example.invalid", source=Source.BITWARDEN, external_id="generated-service-id", remote_updated_at=str(state.get("revision", 1)))
            item.created_at = item.updated_at = "2026-11-29T00:00:00+00:00"
            item.link_source(Source.BITWARDEN, item.external_id)
            self.entries = {item.external_id: item}
        return copy.deepcopy(list(self.entries.values()))

adapter = GeneratedBitwarden()
unconfigured = {source: SimpleNamespace(source=source, name=source.value, cli_name="", is_configured=lambda: False, is_available=lambda: False, status_message=lambda: "Generated connection not configured") for source in Source if source not in (Source.LOCAL, Source.BITWARDEN)}

def get_adapter(source):
    return adapter if source == Source.BITWARDEN else unconfigured[source]

registry.get_adapter = get_adapter
manager.get_adapter = get_adapter
engine.get_adapter = get_adapter
integrations.get_adapter = get_adapter
preview_store._clock = lambda: time.time() + control().get("clock_offset", 0)

from vault_unified.api.app import main
main()
