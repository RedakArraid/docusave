FROM python:3.12-slim
WORKDIR /srv
ENV OCR_LANG=fra+eng
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-fra poppler-utils && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home vault && mkdir data && chown vault:vault data
COPY app.py launch.py countries.json markets.py jin.py collection.py audit.py core.py security.py providers.py commercial.py .
COPY static static
USER vault
VOLUME ["/srv/data"]
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--no-access-log"]
