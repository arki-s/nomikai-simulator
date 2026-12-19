COMPOSE ?= docker compose

.PHONY: help up down logs ps

help:
	@printf '%s\n' 'make up    : start the local app (http://127.0.0.1:3000)' 'make down  : stop the local app' 'make logs  : follow the web logs (Ctrl+C to exit)' 'make ps    : show service status'

up:
	$(COMPOSE) up -d

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f web

ps:
	$(COMPOSE) ps
