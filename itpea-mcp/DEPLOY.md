# itpea-mcp on the VM: commands

Prerequisite: the lake is installed and synced (`ls /srv/itpa-lake` shows the four `.parquet` files and
`dictionary.json`; otherwise `sudo make -C lake rebuild`).

## Install (server VM)

```bash
cd ~/ITPA-IMAS-Migration && git pull
sudo make -C landing update                    # adds the /mcp route to the landing nginx
sudo make -C itpea-mcp install                 # builds the image, starts itpea-mcp.service on the itpea-landing network
sudo make -C itpea-mcp check                   # initialize + list_datasets on 127.0.0.1:8095
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:8081/mcp -H 'Content-Type: application/json' \
     -H 'Accept: application/json' -H 'Host: itpea-db.iter.org' \
     -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}'   # 200
```

Settings: `/etc/itpea-mcp/itpea-mcp.env` (licence mode, allowed hosts), then `sudo systemctl reload itpea-mcp`.

## Connect a client (laptop or SDCC)

Needs this repository's package (Python >= 3.11) and the `itpa` SimDB remote pointing at the F5:

```bash
pip install -e .                                # in a checkout of this repository: provides itpea-mcp-bridge
simdb remote config list                       # itpa = https://itpea-db.iter.org/scenarios/api, firewall F5
simdb remote itpa version                      # ITER login; renews the F5 session the bridge uses
claude mcp add itpea-mcp -- itpea-mcp-bridge   # Claude Code, once
claude mcp list                                # itpea-mcp ... Connected
```

Claude Desktop: add a local (stdio) MCP server with the command `itpea-mcp-bridge` (full path of the command if it
is in a virtual environment). Then ask, for example: "Which ITPEA datasets are there?",
"Median |Ip| per machine in the TC-26 paper subset", "Show the operating space of JET in the explorer".

When the F5 session expires, tool calls answer "The F5 session … has expired": run `simdb remote itpa version`
again; the bridge picks up the new session without restarting.

## Later

| Task | Command |
|---|---|
| After `git pull` | `sudo make -C itpea-mcp update` |
| After the nightly lake sync | nothing: the server reloads changed lake files on the next request |
| Status / log | `sudo make -C itpea-mcp status` / `sudo make -C itpea-mcp logs` |
| Remove | `sudo make -C itpea-mcp uninstall` |

## If something fails

| Symptom | Likely cause and fix |
|---|---|
| `make check` prints nothing | Service not running: `sudo make -C itpea-mcp status`, `sudo make -C itpea-mcp logs` |
| Log: `no dataset tables in /lake` | Lake empty or `LAKE_DIR` wrong: `ls /srv/itpa-lake`, `sudo make -C lake sync` |
| `curl … /mcp` through the landing page gives 502 | itpea-mcp not running or not on the `itpea-landing` network: `sudo make -C itpea-mcp status`, `docker network inspect itpea-landing` |
| `curl … /mcp` gives 421 or 403 | Host not allowed: set `ITPEA_MCP_ALLOWED_HOSTS` in `/etc/itpea-mcp/itpea-mcp.env` |
| Client: "F5 session … expired" or "missing" | `simdb remote itpa version`; check that `itpa` points at https://itpea-db.iter.org/scenarios/api with `--firewall F5` |
| Tool error mentioning the licence | Expected for `p_lh` / `tau_e_lmode` rows with `ITPEA_MCP_RAW_ROWS=cc-by`; use `summarize` |
