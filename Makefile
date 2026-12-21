.PHONY: up up-security down logs ps test migrate restart

up:
	docker compose up --build -d

up-security:
	CLAMAV_HOST=clamav docker compose --profile security up --build -d

down:
	docker compose down

restart:
	docker compose restart api worker web

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

migrate:
	docker compose exec -T api alembic upgrade head

test:
	docker compose exec -T api python -m pytest -v
