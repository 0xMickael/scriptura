# Two-Tier Money — Makefile (run it from Git Bash: recipes use POSIX sh syntax).
# CHAIN selects the target: local (default) | sepolia. Recipes source the matching env file
# themselves (set -a) so the per-role keys/addresses reach forge/npm: .env for local,
# .env.sepolia for Sepolia (templates: .env.example, .env.sepolia.example).
# NB: processes receive the chain as CHAIN_NAME — foundry binaries auto-load .env and bind
# a CHAIN variable to their --chain flag, so the env name must not collide.

CHAIN ?= local
LOCAL_RPC := http://127.0.0.1:8545
# Call the local tsx binary directly: under MSYS2 `npm run`/`npx` spawn the script in
# an env-stripped shim, so the per-role keys & co. never reach it. The .bin shim resolves its
# own imports, so the working directory does not matter.
TSX := relayer/node_modules/.bin/tsx

ifeq ($(CHAIN),sepolia)
# No existence check: a missing .env.sepolia must stop the recipe, not run it half-configured.
ENV := set -a; . ./.env.sepolia; set +a
RPC_FLAG = --rpc-url "$$SEPOLIA_RPC_URL"
# Vite loads .env, then .env.sepolia on top (only VITE_* values reach the browser bundle).
VITE_MODE := --mode sepolia
else
ENV := set -a; [ -f .env ] && . ./.env; set +a
RPC_FLAG = --rpc-url $(LOCAL_RPC)
VITE_MODE :=
endif

# Values deploy-sepolia needs (script/GenesisSeed.s.sol + foundry.toml [etherscan]).
SEPOLIA_REQUIRED := CENTRAL_BANK_OPERATOR_PK BANK_A_OPERATOR_PK BANK_B_OPERATOR_PK \
	STABLECO_OPERATOR_PK RELAYER_ADDRESS ALICE1_ADDRESS ALICE2_ADDRESS BOB1_ADDRESS \
	BOB2_ADDRESS SEPOLIA_RPC_URL ETHERSCAN_API_KEY

.PHONY: build test fmt fmt-check anvil deploy-local deploy-sepolia check-sepolia-env seed \
	fund-check relayer indexer front front-build

build:
	cd contracts && forge build

test:
	cd contracts && forge test -vv

fmt:
	cd contracts && forge fmt

fmt-check:
	cd contracts && forge fmt --check

# Local chain on Anvil's default mnemonic — its well-known accounts are exactly the
# public keys/addresses .env.example carries, so no mnemonic needs to be passed or stored.
anvil:
	anvil

deploy-local:
	@$(ENV); cd contracts && forge script script/Deploy.s.sol:Deploy --rpc-url $(LOCAL_RPC) --broadcast

# Guard before any Sepolia broadcast: every required value set in .env.sepolia, keys and
# addresses well-formed (catches a key pasted on an address line and vice versa), and none of
# the public Anvil keys/addresses from .env.example reused (bots sweep anything sent there).
check-sepolia-env:
	@[ -f .env.sepolia ] || { echo "Missing .env.sepolia: copy .env.sepolia.example and fill it in."; exit 1; }
	@for v in $(SEPOLIA_REQUIRED); do \
		grep -Eq "^$$v=[\"']?[^\"' ]" .env.sepolia || { echo ".env.sepolia: $$v is missing or empty."; exit 1; }; \
		case $$v in \
			*_PK) re='0x[0-9a-fA-F]{64}'; what='a private key (0x + 64 hex chars)';; \
			*_ADDRESS) re='0x[0-9a-fA-F]{40}'; what='an address (0x + 40 hex chars)';; \
			*) continue;; \
		esac; \
		grep -Eq "^$$v=[\"']?$$re[\"']?[[:space:]]*$$" .env.sepolia || { echo ".env.sepolia: $$v is not $$what."; exit 1; }; \
	done
	@for k in $$(grep -E '^[A-Z0-9_]+_(PK|ADDRESS)=' .env.example | cut -d= -f2 | tr -d '"'); do \
		if grep -qi "$$k" .env.sepolia; then echo ".env.sepolia reuses a public Anvil test value ($$k): generate fresh keys."; exit 1; fi; \
	done
	@echo ".env.sepolia: required values set, no Anvil test values."

# One-shot testnet deploy + seed; --verify uses foundry.toml [etherscan] (ETHERSCAN_API_KEY).
# Always reads .env.sepolia, whatever CHAIN says.
deploy-sepolia: check-sepolia-env
	@set -a; . ./.env.sepolia; set +a; cd contracts && forge script script/Deploy.s.sol:Deploy --rpc-url "$$SEPOLIA_RPC_URL" --broadcast --verify

# Idempotent re-seed against deployments/<chain>.json (clients, DEP, sETH top-ups).
seed: $(if $(filter sepolia,$(CHAIN)),check-sepolia-env)
	@$(ENV); cd contracts && forge script script/Seed.s.sol:Seed $(RPC_FLAG) --broadcast

# Relayer sETH balance alert (exit 1 when under MIN_RELAYER_BALANCE).
fund-check:
	@$(ENV); CHAIN_NAME=$(CHAIN) $(TSX) relayer/scripts/fund-check.ts

# Relayer on the host with the env file loaded (CHAIN=local|sepolia).
relayer:
	@$(ENV); CHAIN_NAME=$(CHAIN) $(TSX) watch relayer/src/index.ts

# Ponder indexer on the host (reads deployments/<chain>.json, serves its API on :42069).
# Calls the local ponder binary directly (npm-run shims strip env under MSYS2).
indexer:
	@$(ENV); cd indexer && CHAIN_NAME=$(CHAIN) node_modules/.bin/ponder dev

# Vite dev server for the frontend (http://localhost:5173). Vite reads the env files itself;
# CHAIN=sepolia layers .env.sepolia on top of .env.
front:
	cd frontend && npm run dev -- $(VITE_MODE)

# Production build of the frontend (static assets in frontend/dist).
front-build:
	cd frontend && npm run build -- $(VITE_MODE)
