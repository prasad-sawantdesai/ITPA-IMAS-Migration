# itpea-mcp on the VM: commands

Prerequisite: the lake is installed and synced (`ls /srv/itpa-lake` shows the four `.parquet` files and
`dictionary.json`; otherwise `sudo make -C lake rebuild`).

## Install

```bash
cd ~/ITPA-IMAS-Migration && git pull
sudo make -C itpea-mcp install                 # builds the image, starts itpea-mcp.service
sudo make -C itpea-mcp check                   # initialize + list_datasets on 127.0.0.1:8095
```

Settings: `/etc/itpea-mcp/itpea-mcp.env` (licence mode, port), then `sudo systemctl reload itpea-mcp`.

## Connect a client (SSH tunnel)

On the machine running the MCP client (laptop or SDCC):

```bash
ssh -N -L 8095:127.0.0.1:8095 <your-login>@<server-vm>      # keep open while using the server
claude mcp add --transport http itpea-mcp http://localhost:8095/mcp   # Claude Code, once
```

Claude Desktop and other clients: add an HTTP (streamable HTTP) MCP server with the URL
`http://localhost:8095/mcp`. Then ask, for example: "Which ITPEA datasets are there?",
"Median |Ip| per machine in the TC-26 paper subset", "Show the operating space of JET in the explorer".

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
| Client: connection refused on localhost:8095 | The SSH tunnel is not open (or the port is in use locally: use `-L 18095:127.0.0.1:8095` and that port) |
| Tool error mentioning the licence | Expected for `p_lh` / `tau_e_lmode` rows with `ITPEA_MCP_RAW_ROWS=cc-by`; use `summarize` |
