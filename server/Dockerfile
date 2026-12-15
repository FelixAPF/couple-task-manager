FROM eclipse-temurin:21-jre-noble

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-venv libglib2.0-0 libgl1 \
    && rm -rf /var/lib/apt/lists/*

ENV OCR_VENV=/opt/ocr-venv
COPY ocr/requirements.txt /app/ocr/requirements.txt
RUN python3 -m venv $OCR_VENV \
    && $OCR_VENV/bin/pip install --no-cache-dir -r /app/ocr/requirements.txt

COPY ocr/receipt_ocr.py /app/ocr/receipt_ocr.py
RUN $OCR_VENV/bin/python /app/ocr/receipt_ocr.py --warmup

ENV RECEIPT_OCR_PYTHON_BIN=/opt/ocr-venv/bin/python
ENV RECEIPT_OCR_SCRIPT_PATH=/app/ocr/receipt_ocr.py

VOLUME /tmp
COPY target/*.jar app.jar
ENTRYPOINT ["java","-jar","/app.jar"]
