"""Exercise a packaged sidecar using generated vaults and a disabled real keyring."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import urllib.error
import urllib.request

from vault_unified.crypto import decrypt_payload, write_encrypted_file
from vault_unified.models import SecretEntry
from vault_unified.personal_data import update_data
from vault_unified.template_data import set_template


PASSWORD = "generated-packaged-upgrade-fixture-only"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sidecar", type=Path, required=True)
    parser.add_argument("--expect-import", choices=("success", "failure"), required=True)
    args = parser.parse_args()
    executable = args.sidecar.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="vault-upgrade-generated-") as directory:
        root = Path(directory).resolve()
        assert root.is_relative_to(Path(tempfile.gettempdir()).resolve())
        path = root / ".vault" / "secrets.vault"
        historical = SecretEntry(title="Generated historical API credential", password="fixture-api-value")
        update_data(historical, entry_type="api_credential")
        set_template(historical, {"environment": "development"})
        payload = {"version": 2, "entries": {historical.id: historical.to_dict()}}
        write_encrypted_file(path, PASSWORD, payload)
        env = dict(os.environ)
        for key in ("VAULT_FILE", "VAULT_DIR", "VAULT_CONFIG_DIR", "VAULT_PASSWORD", "VAULT_API_BOOTSTRAP_SECRET"):
            env.pop(key, None)
        env.update(VAULT_DATA_DIR=str(root), VAULT_API_HOST="127.0.0.1", VAULT_API_PORT="0",
            VAULT_API_ALLOW_REMOTE="0", VAULT_API_DISABLE_DOCS="1",
            PYTHON_KEYRING_BACKEND="keyring.backends.null.Keyring")
        process = None

        def stop():
            nonlocal process
            if process is not None and process.poll() is None:
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
                process.wait(timeout=10)

        def start():
            nonlocal process
            process = subprocess.Popen([str(executable)], env=env, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
            timer = threading.Timer(35, process.kill)
            timer.start()
            try:
                for line in process.stdout:
                    if line.startswith("VAULT_API_READY "):
                        ready = json.loads(line.removeprefix("VAULT_API_READY "))
                        assert ready["host"] == "127.0.0.1"
                        return f"http://127.0.0.1:{ready['port']}/api", {
                            "X-Vault-Bootstrap": ready["bootstrap_secret"],
                            "X-Vault-Client": "vault-unified-desktop",
                        }
                raise RuntimeError("Generated sidecar did not become ready")
            finally:
                timer.cancel()

        def request(method, route, body=None):
            data = None if body is None else json.dumps(body).encode()
            req = urllib.request.Request(base + route, data=data, method=method,
                headers={**headers, "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=25) as response:
                    return response.status, json.load(response)
            except urllib.error.HTTPError as error:
                return error.code, json.load(error)

        def unlock():
            headers.pop("Authorization", None)
            status, result = request("POST", "/auth/unlock", {"password": PASSWORD, "remember": False})
            assert status == 200, ("generated master unlock", status, result)
            headers["Authorization"] = "Bearer " + result["token"]

        try:
            base, headers = start()
            unlock()
            entries = [{"title": f"Generated Google login {index}", "username": "nobody@example.invalid",
                "password": "", "url": f"https://site{index}.example.invalid/",
                "notes": "Sign in with Google", "entry_type": "login"} for index in range(27)]
            content = json.dumps({"schema": "vault-unified-transfer", "version": 3, "entries": entries})
            status, preview = request("POST", "/transfer/import/preview",
                {"format": "json", "content": content, "confirm_plaintext": True})
            assert status == 200, ("generated import preview", status, preview)
            decisions = [{"preview_id": item["preview_id"], "action": "create"} for item in preview["items"]]
            status, applied = request("POST", "/transfer/import/apply",
                {"preview_token": preview["preview_token"], "decisions": decisions, "confirm_plaintext": True})
            if args.expect_import == "success":
                assert status == 200 and applied["added"] == 27, ("generated import", status, applied)
                current = decrypt_payload(PASSWORD, path.read_bytes())
                assert current["version"] == 2 and len(current["entries"]) == 28
                assert current["entries"][historical.id] == payload["entries"][historical.id]
                assert all(item["password"] == "" for key, item in current["entries"].items() if key != historical.id)
            else:
                assert status == 500, ("expected original import failure", status)
                assert decrypt_payload(PASSWORD, path.read_bytes()) == payload
            _, preview = request("POST", "/personal/format/preview")
            status, result = request("POST", "/personal/format/apply",
                {"preview_token": preview["preview_token"], "confirm_upgrade": True})
            assert status == 200, ("generated upgrade", status, result)
            unlock()
            stop()
            base, headers = start()
            unlock()
            status, result = request("GET", "/personal/format")
            assert status == 200 and result["version"] == 3
            print(json.dumps({"packaged_import": args.expect_import, "master_after_upgrade": "passed",
                "master_after_restart": "passed", "real_keyring": "disabled", "real_vault": "untouched"}))
        finally:
            stop()


if __name__ == "__main__":
    main()
