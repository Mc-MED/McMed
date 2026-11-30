FROM python:3.12-slim-bookworm

WORKDIR /app

# fonts-liberation: Liberation Serif/Sans mają te same szerokości znaków co Times New Roman/Arial (czcionki szablonów).
# Bez nich LibreOffice podstawia szersze DejaVu i certyfikat w PDF rozjeżdża się na 2 strony.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq-dev gcc \
    libreoffice-writer \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 8000
ENTRYPOINT ["/entrypoint.sh"]
