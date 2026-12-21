FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home vault && mkdir data && chown vault:vault data
COPY app.py .
COPY static static
USER vault
VOLUME ["/srv/data"]
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--no-access-log"]
