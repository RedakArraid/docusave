# Secupapper V2

Coffre-fort documentaire personnel et RH conçu comme un **monolithe modulaire robuste dès le départ** (branche `v2` ; l’ancienne version V1 reste intacte sur `main`).

## Architecture V2

```text
[Navigateur / Mobile Flutter]
            │
       [Nginx SPA]  (:8010)
            │
   [FastAPI Modular API]  ──────► OpenAPI (/api/docs) · Prometheus (/metrics)
     │       │        │
[PostgreSQL] [Redis] [MinIO S3]
     │       │        │   ├── secupapper-quarantine
     │       │        │   ├── secupapper-vault (versionné, AES-256-GCM Envelope)
     ▼       ▼        ▼   └── secupapper-archive (versionné)
 [Async Worker (Outbox + Queue)]
     ├── Pipeline quarantaine → ClamAV (optionnel) → Chiffrement DEK/KEK
     ├── OCR asynchrone (pypdf + Poppler/Tesseract fra+eng) → tsvector GIN
     ├── Lots RH / Paie asynchrones + notifications SMTP (Mailpit)
     ├── Exports ZIP asynchrones
     └── Purge S3 garantie via Outbox
```

### Points forts techniques
- **PostgreSQL 16 + Alembic** : concurrence réelle, recherche plein texte française (`TSVECTOR` + index GIN), pagination serveur, pattern **Outbox** (`FOR UPDATE SKIP LOCKED`).
- **Stockage S3 (MinIO en local)** : zéro binaire en base, **upload résumable par fragments** (`init` → `chunks` → `complete`), séparation quarantaine / coffre / archive.
- **Chiffrement d’enveloppe (Envelope Encryption)** : une clé aléatoire **DEK** AES-256-GCM par document chiffrée par une **KEK versionnée** (`KEK_V1`, rotation instantanée sans rechiffrer les fichiers).
- **Authentification moderne** : **Argon2id**, JWT courts (15 min) + **Refresh Tokens rotatifs** avec détection de réutilisation (révocation de toutes les sessions en cas de vol), 2FA TOTP anti-replay + 8 codes de secours, sessions web (`HttpOnly` + CSRF `X-Secupapper`) et mobile (`Bearer`).
- **Partages fiables** : aperçu `GET` sûr qui **ne consomme pas** le lien (protection contre les bots WhatsApp/Slack/mail), téléchargement `POST` protégé par **code PIN** optionnel et compteur atomique.
- **Preuve & Audit** : journal **chaîné SHA-256** sérialisé par verrou transactionnel PostgreSQL (`pg_advisory_xact_lock`) + rapport **signé Ed25519**.
- **Multi-pays natif** : `CI` (Côte d’Ivoire, XOF, Wave/OM/MTN/Moov), `SN` (Sénégal, XOF) et `FR` (France/Europe, EUR) configurables par compte et organisation dans [`backend/app/countries.json`](backend/app/countries.json).

## Démarrage rapide (Docker Compose)

```sh
docker compose up --build -d
# Optionnel : activer l'antivirus ClamAV
make up-security
```

| Service | URL locale |
| --- | --- |
| Application web (React + TypeScript) | http://127.0.0.1:8010 |
| Documentation OpenAPI (Swagger) | http://127.0.0.1:8010/api/docs |
| Santé / Readiness | http://127.0.0.1:8010/readyz |
| Mailpit (boîte SMTP locale) | http://127.0.0.1:8027 |
| Console MinIO (S3) | http://127.0.0.1:9011 |

## Tests

```sh
make test
```

## Organisation du dépôt

- `backend/` : API FastAPI modulaire (`auth`, `vault`, `sharing`, `hr_payroll`, `billing`, `collection`, `audit`), migrations Alembic, worker asynchrone et tests pytest.
- `frontend/` : SPA React 19 + TypeScript + Vite + Tailwind CSS v4 servie par Nginx.
- `mobile/` : Client Flutter V2 avec tokens persistants dans le trousseau sécurisé, rafraîchissement automatique et upload résumable.
