COMPOSE ?= docker compose

.PHONY: help up down logs ps

help:
	@printf '%s\n' 'make up    : start the local app (http://127.0.0.1:3000)' 'make down  : stop the local app' 'make logs  : follow the web logs (Ctrl+C to exit)' 'make ps    : show service status' 'make supabase-setup : install pinned local CLI' 'make supabase-check : validate local config' 'make supabase-up    : start local Supabase' 'make supabase-status : show local endpoints (contains local credentials)' 'make supabase-down  : stop local Supabase (keep local data)' 'make supabase-reset CONFIRM=1 : rebuild local DB (deletes local data)' 'make supabase-test : run local database tests' 'make supabase-fixtures : prepare and verify local-only fake Auth accounts' 'make supabase-registration-test : verify local email registration (disposable DB)'

up:
	$(COMPOSE) up -d

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f web

ps:
	$(COMPOSE) ps

# SupabaseはWebのコンテナとは別に、ホストのDockerで起動する。
SUPABASE := env -u SUPABASE_STACK -u SUPABASE_EXPERIMENTAL_STACK_ENABLED SUPABASE_TELEMETRY_DISABLED=1 ./tools/supabase-cli/node_modules/.bin/supabase --workdir "$(CURDIR)"
SUPABASE_NETWORK := nomikai-simulator-local
.PHONY: supabase-setup supabase-check supabase-up supabase-down supabase-status supabase-reset supabase-test supabase-fixtures

supabase-setup:
	npm --prefix tools/supabase-cli ci --no-audit --no-fund

supabase-check:
	$(SUPABASE) config validate

supabase-up: supabase-check
	@docker info >/dev/null
	@if ! docker network inspect $(SUPABASE_NETWORK) >/dev/null 2>&1; then \
		docker network create --driver bridge -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 $(SUPABASE_NETWORK) >/dev/null; \
	fi
	@test "$$(docker network inspect -f '{{ index .Options "com.docker.network.bridge.host_binding_ipv4" }}' $(SUPABASE_NETWORK))" = "127.0.0.1" || { echo "Supabase requires a localhost-only Docker network."; exit 1; }
	$(SUPABASE) start --network-id $(SUPABASE_NETWORK)

supabase-down:
	$(SUPABASE) stop --project-id nomikai-simulator

supabase-status:
	$(SUPABASE) status

# DB resetはv3.8.0では既定でローカル。リモート指定を渡さず、明示確認を必須にする。
supabase-reset:
	@test "$(CONFIRM)" = "1" || { echo 'Local Supabase data will be deleted. Run make supabase-reset CONFIRM=1 to proceed.'; exit 1; }
	$(SUPABASE) db reset

# pgTAP検証はローカルDBのみ。テストデータはトランザクションで破棄する。
supabase-test:
	$(SUPABASE) test db --network-id $(SUPABASE_NETWORK)

# 明示的にローカルAuthの架空アカウントだけを準備する。DB resetやクラウドへのseedは行わない。
supabase-fixtures:
	node apps/web/scripts/local-auth-fixtures.mjs

# 使い捨てローカルSupabase + Mailpitで実際の登録から本人取得まで検証。
.PHONY: supabase-registration-test
supabase-registration-test:
	node apps/web/scripts/local-registration-smoke.mjs
