"""Exercise the built project and the React integration tests on a temporary loopback port."""
from pathlib import Path
import os
import shutil
import socket
import subprocess
import threading
import time
from urllib.request import ProxyHandler, build_opener

import uvicorn


def main():
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("Install Node and npm for frontend development.")
    project = Path(__file__).resolve().parents[1]
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config("scoutiq.api:app", access_log=False))
        thread = threading.Thread(target=server.run, kwargs={"sockets":[sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(600):
                if server.started or not thread.is_alive():
                    break
                time.sleep(.1)
            if not server.started:
                raise RuntimeError("Local API failed to start")
            http = build_opener(ProxyHandler({}))
            for path in ("/", "/health", "/report", "/media/418560.png"):
                with http.open(origin + path, timeout=10) as r:
                    if r.status != 200 or not r.read():
                        raise RuntimeError(f"Failed GET {path}")
            subprocess.run([npm, "test"], cwd=project / "frontend", check=True,
                           env={**os.environ,"VITE_TEST_API":origin})
        finally:
            server.should_exit = True
            thread.join(timeout=10)


if __name__ == "__main__":
    main()
