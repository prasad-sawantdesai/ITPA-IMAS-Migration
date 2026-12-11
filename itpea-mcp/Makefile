# Build, install and run itpea-mcp (MCP server over the ITPEA Parquet lake) as a systemd service.
#
#   sudo make install     build the image, copy to /opt/itpea-mcp, install and start the unit
#   sudo make update      after `git pull`: rebuild the image and restart
#   sudo make check       call the server on the VM (initialize + list_datasets)
#   sudo make status/logs service status, container log
#   sudo make uninstall   stop, disable and remove the unit (keeps the env file and image)

SHELL := /bin/sh

NAME ?= itpea-mcp
optdir ?= /opt/$(NAME)
etcdir ?= /etc/$(NAME)
unitdir ?= /etc/systemd/system
IMAGE ?= itpea-mcp:local
PORT ?= 8095

.PHONY: help image copy-files install update check status logs uninstall

help:
	@sed -n '3,8p' Makefile

# Build context: the repository root (only itpea-mcp/itpea_mcp is sent, see Dockerfile.dockerignore).
image:
	docker build -f Dockerfile -t $(IMAGE) ..

copy-files:
	install -d -m 0755 $(optdir)
	install -m 0644 docker-compose.yml $(optdir)/
	install -m 0644 $(NAME).service $(unitdir)/

install: image copy-files
	install -d -m 0755 $(etcdir)
	@if [ ! -f $(etcdir)/$(NAME).env ]; then install -m 0644 $(NAME).env.example $(etcdir)/$(NAME).env; fi
	systemctl daemon-reload
	systemctl enable --now $(NAME)
	@echo "Installed. Check with: sudo make check"

update: image copy-files
	systemctl daemon-reload
	systemctl reload $(NAME)

check:
	@curl -s -m 10 -X POST http://127.0.0.1:$(PORT)/mcp -H 'Content-Type: application/json' \
		-H 'Accept: application/json, text/event-stream' \
		-d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"make-check","version":"0"}}}' \
		| head -c 200; echo
	@curl -s -m 30 -X POST http://127.0.0.1:$(PORT)/mcp -H 'Content-Type: application/json' \
		-H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-06-18' \
		-d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_datasets","arguments":{}}}' \
		| head -c 600; echo

status:
	-systemctl status --no-pager $(NAME)
	-docker ps --filter name=$(NAME)

logs:
	docker logs --tail 50 $(NAME)

uninstall:
	-systemctl disable --now $(NAME)
	rm -f $(unitdir)/$(NAME).service
	systemctl daemon-reload
	@echo "Left in place: $(optdir), $(etcdir) and the $(IMAGE) image."
