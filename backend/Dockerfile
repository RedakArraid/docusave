FROM python:3.12-slim

WORKDIR /srv

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OCR_LANG=fra+eng

RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr \
    tesseract-ocr-fra \
    poppler-utils \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir \
      "fastapi>=0.115,<1" \
      "uvicorn[standard]>=0.32,<1" \
      "sqlalchemy[asyncio]>=2.0.36,<3" \
      "asyncpg>=0.30,<1" \
      "alembic>=1.14,<2" \
      "pydantic-settings>=2.6,<3" \
      "pydantic[email]>=2.10,<3" \
      "argon2-cffi>=23.1,<24" \
      "cryptography>=44.0,<51" \
      "PyJWT>=2.10,<3" \
      "redis>=5.2,<6" \
      "boto3>=1.35,<2" \
      "httpx>=0.28,<1" \
      "pypdf>=5.1,<7" \
      "Pillow>=11.0,<14" \
      "python-multipart>=0.0.18,<1" \
      "aiosmtplib>=3.0,<5" \
      "prometheus-client>=0.21,<1" \
      "pytest>=8.3,<9" \
      "pytest-asyncio>=0.24,<1" \
    && useradd --create-home --shell /bin/sh secupapper

COPY alembic.ini .
COPY alembic ./alembic
COPY app ./app
COPY tests ./tests

RUN chown -R secupapper:secupapper /srv
USER secupapper

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
