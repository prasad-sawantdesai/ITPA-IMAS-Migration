"""itpea-mcp-bridge: connect a local MCP client (Claude Code, Claude Desktop, ...) to the itpea-mcp server behind
the ITER F5 (https://itpea-db.iter.org/mcp).

    claude mcp add itpea-mcp -- itpea-mcp-bridge

The client starts this command and talks MCP over its stdin/stdout (one JSON-RPC message per line). Each message is
POSTed to the server with the user's F5 session; the JSON answer is written back. The F5 session is the one the
SimDB client keeps for the `itpa` remote (<simdb config dir>/itpa-cookies.pkl, created or renewed by
`simdb remote itpa version`), so nothing is asked here: stdin belongs to the MCP client. If the session is missing
or expired, each request gets an error saying how to renew it; a renewed session is picked up without a restart.

Options (or environment): --url (ITPEA_MCP_URL), --remote (ITPEA_SIMDB_REMOTE, default itpa), --cookies (path).
"""

import argparse
import json
import os
import pathlib
import pickle
import sys
from typing import Any, Optional

import requests

DEFAULT_URL = "https://itpea-db.iter.org/mcp"
RENEW = "run `simdb remote {remote} version` in a terminal (ITER login), then retry"


def simdb_config_dir() -> pathlib.Path:
    try:
        import appdirs  # installed with the SimDB client

        return pathlib.Path(appdirs.user_config_dir("simdb"))
    except ImportError:
        return pathlib.Path.home() / ".config" / "simdb"


class Bridge:
    def __init__(self, url: str, cookies_path: pathlib.Path, remote: str) -> None:
        self.url = url
        self.cookies_path = cookies_path
        self.remote = remote
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": "it_script_basic",  # the F5's scripted-client policy, as used by the SimDB client
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        })
        self._cookies_mtime: Optional[int] = None
        self.protocol_version: Optional[str] = None

    def _load_cookies(self) -> bool:
        """(Re)load the F5 cookies when the file changed; False if there is none."""
        try:
            mtime = self.cookies_path.stat().st_mtime_ns
        except FileNotFoundError:
            return False
        if mtime != self._cookies_mtime:
            with self.cookies_path.open("rb") as f:
                jar = pickle.load(f)
            self.session.cookies.clear()
            self.session.cookies.update(jar)
            self._cookies_mtime = mtime
        return True

    def _error(self, message: Any, text: str, code: int = -32000) -> Optional[Any]:
        """JSON-RPC error answer(s) for the request(s) in `message` (none for notifications)."""
        def one(m: Any) -> Optional[dict]:
            if isinstance(m, dict) and "id" in m and "method" in m:
                return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": code, "message": text}}
            return None

        if isinstance(message, list):
            errs = [e for e in (one(m) for m in message) if e]
            return errs or None
        return one(message)

    def handle(self, message: Any) -> Optional[Any]:
        """Forward one message (or batch); return the answer to write, or None."""
        if not self._load_cookies():
            return self._error(message, f"No F5 session for {self.url} ({self.cookies_path} missing): " + RENEW.format(remote=self.remote))
        headers = {"MCP-Protocol-Version": self.protocol_version} if self.protocol_version else {}
        try:
            r = self.session.post(self.url, data=json.dumps(message), headers=headers, timeout=120, allow_redirects=False)
        except requests.RequestException as err:
            return self._error(message, f"Cannot reach {self.url}: {err}")
        if r.status_code in (301, 302, 303, 307, 401) or "text/html" in r.headers.get("Content-Type", ""):
            return self._error(message, f"The F5 session for {self.url} has expired or was refused: " + RENEW.format(remote=self.remote))
        if r.status_code in (202, 204) or not r.content.strip():
            return None  # notification accepted
        answer = self._parse(r)
        if answer is None:
            return self._error(message, f"Unexpected answer from {self.url}: HTTP {r.status_code} {r.text[:200]!r}")
        if isinstance(answer, dict) and isinstance(answer.get("result"), dict) and "protocolVersion" in answer["result"]:
            self.protocol_version = answer["result"]["protocolVersion"]
        return answer

    @staticmethod
    def _parse(r: requests.Response) -> Optional[Any]:
        if "text/event-stream" in r.headers.get("Content-Type", ""):
            data = [line[5:].strip() for line in r.text.splitlines() if line.startswith("data:")]
            msgs = [json.loads(d) for d in data if d]
            return msgs[0] if len(msgs) == 1 else (msgs or None)
        try:
            return r.json()
        except ValueError:
            return None

    def run(self, stdin=sys.stdin, stdout=sys.stdout) -> None:
        for line in stdin:
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line)
            except ValueError:
                print(f"itpea-mcp-bridge: ignoring a line that is not JSON: {line[:80]!r}", file=sys.stderr)
                continue
            answer = self.handle(message)
            if answer is not None:
                stdout.write(json.dumps(answer) + "\n")
                stdout.flush()


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--url", default=os.environ.get("ITPEA_MCP_URL", DEFAULT_URL), help="itpea-mcp endpoint")
    parser.add_argument("--remote", default=os.environ.get("ITPEA_SIMDB_REMOTE", "itpa"), help="SimDB remote whose F5 session is used")
    parser.add_argument("--cookies", type=pathlib.Path, help="F5 cookie file (default: <simdb config dir>/<remote>-cookies.pkl)")
    args = parser.parse_args(argv)
    cookies = args.cookies or simdb_config_dir() / f"{args.remote}-cookies.pkl"
    print(f"itpea-mcp-bridge: {args.url} with the F5 session in {cookies}", file=sys.stderr)
    Bridge(args.url, cookies, args.remote).run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
