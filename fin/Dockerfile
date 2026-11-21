FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml README.md ./
COPY finncore/ finncore/
COPY finncli/ finncli/
COPY finnapi/ finnapi/

RUN pip install --no-cache-dir -e ".[api]"

EXPOSE 8000

CMD ["uvicorn", "finnapi.main:app", "--host", "0.0.0.0", "--port", "8000"]
