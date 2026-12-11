# itpea-mcp: MCP server for AI agents over the ITPEA databases

An [MCP](https://modelcontextprotocol.io) server that gives AI agents (Claude Code, Claude Desktop, other MCP
clients) **read-only, analysis-level access** to the four ITPEA databases. It runs on the server VM next to the
Parquet lake (`../lake`) and reads `/srv/itpa-lake` directly: the typed tables (one row per time slice) and
`dictionary.json` (what every column means). It needs no SimDB access, F5 login or IMAS installation.

```
MCP client ──stdio── itpea-mcp-bridge ──HTTPS + F5 session── F5 ── landing nginx /mcp ── itpea-mcp ── /srv/itpa-lake
(laptop/SDCC)        (this repo's package)                    (ITER login)    (Docker network)  (container)  (read-only)
```

Remote clients use `itpea-mcp-bridge` (`src/itpa_imas_migration/itpea_mcp_bridge.py`), installed with this
repository's package: the MCP client starts it as a local command, and it forwards the MCP messages to
`https://itpea-db.iter.org/mcp` with the user's F5 session, the one the SimDB client keeps for the `itpa` remote
(renewed with `simdb remote itpa version`). No password is stored or asked by the bridge.

## Tools

| Tool | What it returns |
|---|---|
| `list_datasets` | per database: title, paper and DOI, licence, time slices, pulses, machines, paper-subset flag and size, DD version, sync time |
| `describe_columns` | search the column dictionary: exact IMAS DD documentation, SI unit, type, DD path, ITPA source column, mapping status and notes, share filled |
| `summarize` | count, min, quartiles, median, max, mean of columns per group (default dataset × machine), paper subset by default, with filters; works for every dataset |
| `query` | one read-only DuckDB `SELECT` over the tables and the view `slices`; at most 200 rows |
| `get_pulse` | all time slices of a pulse (alias or UUID) with the main parameters and units, plus SimDB dashboard and API links |
| `explorer_link` | a link to the Data Explorer showing a given plot (axes, filters, ranges) |

Resources: `itpea://guide` (conventions and caveats: units, signs, `power_loss` = PLTH, paper subsets, licences),
`itpea://datasets`, `itpea://dictionary/{dataset}`. Prompt: `reproduce_paper_subset`.
The server's instructions (the same guide) are sent to the client when it connects.

## Safety and licences

- **Read-only SQL**: the tables are loaded into an in-memory DuckDB; external access (files, network, extensions)
  is then disabled and the configuration locked. Only a single `SELECT` is accepted, with a 15 s time limit and
  at most 200 returned rows. The container runs as `nobody`, read-only, with the lake mounted read-only.
- **Licences** (`ITPEA_MCP_RAW_ROWS`): with `cc-by` (default) individual rows (`query`, `get_pulse`) are only
  returned for the CC BY datasets (`tau_e_hmode`, `p_lh_metal`); `p_lh` and `tau_e_lmode` (no open licence yet)
  are available through `summarize` only. `all` lifts the restriction. Anything a tool returns is sent to the
  AI provider of the client, so set this with the data owners.
- **Network**: only through the F5 (ITER login) and the landing nginx route `/mcp`, which reaches the container on
  the `itpea-landing` Docker network. The container's port is published on the VM's localhost only, for `make check`.
  The server accepts only the expected `Host` headers (DNS-rebinding protection, `ITPEA_MCP_ALLOWED_HOSTS`).

## Install and use

Commands: [DEPLOY.md](DEPLOY.md). Tests: `pytest tests/test_itpea_mcp.py` (synthetic lake; with the `mcp`
package the MCP round trip, with Node.js the explorer-link check against the explorer's JavaScript).

## Layout

```
itpea_mcp/server.py      MCP server: tools, resources, prompt, guide; streamable HTTP at /mcp
itpea_mcp/lake.py        data layer: in-memory DuckDB over the lake, sandbox, statistics, pulses
itpea_mcp/links.py       explorer / dashboard / API links (explorer fragment = explore.js stateToHash)
../src/itpa_imas_migration/itpea_mcp_bridge.py   client side: stdio <-> HTTPS with the F5 session
Dockerfile, Dockerfile.dockerignore, docker-compose.yml, itpea-mcp.service, itpea-mcp.env.example, Makefile
```
