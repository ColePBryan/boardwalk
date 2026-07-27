# serve.py
"""Start the ThroughLine server.

    uv run serve.py              # default port 8000
    uv run serve.py --port 3000  # custom port
"""
import argparse
import uvicorn


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--reload", action="store_true")
    args = ap.parse_args()

    uvicorn.run("server.app:app", host=args.host, port=args.port, reload=args.reload)


if __name__ == "__main__":
    main()
