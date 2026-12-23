"""Local launcher for the packaged web app."""
import argparse
import os
from pathlib import Path
import socket
import threading
import webbrowser

for name in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ.setdefault(name, "2")


def main():
    import uvicorn

    parser = argparse.ArgumentParser(description="Launch the local ScoutIQ app")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--offline", action="store_true", help="Skip all feed and Groq refresh jobs")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not (Path(__file__).resolve().parents[1] / "frontend/dist/index.html").exists():
        raise SystemExit("Missing web build. Extract the full ZIP or build frontend first.")
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", args.port))
        except OSError:
            print(f"Port {args.port} is busy. Using an available local port.")
            sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}/"
        server = uvicorn.Server(uvicorn.Config("scoutiq.api:app", access_log=False))
        done = threading.Event()

        def ready():
            while not server.started:
                if done.wait(.2):
                    return
            print(f"Open {url} in a browser. Press Ctrl+C here to stop ScoutIQ.", flush=True)
            if not args.no_browser:
                webbrowser.open_new_tab(url)
            if not args.offline:
                from .live import run_schedule
                run_schedule(done)

        threading.Thread(target=ready, daemon=True).start()
        try:
            server.run(sockets=[sock])
        finally:
            done.set()
        if not server.started:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
