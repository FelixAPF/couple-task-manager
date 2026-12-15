FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 libgl1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/ocr
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY receipt_ocr.py .
RUN python receipt_ocr.py --warmup

EXPOSE 8090
CMD ["python", "receipt_ocr.py", "--serve", "--host", "0.0.0.0", "--port", "8090"]
