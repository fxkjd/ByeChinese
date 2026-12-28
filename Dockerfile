FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 BYECHINESE_DATA=/data BYECHINESE_BIND=0.0.0.0
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && mkdir -p /data/.private && chown -R 10001:10001 /data && chmod 700 /data /data/.private
COPY study.py access.py chatgpt.py server.py tutor.py exercises.py notes.py LICENSE ./
COPY public/ public/
USER 10001:10001
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s --retries=3 \
    CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8765/healthz', timeout=3).close()"]
CMD ["python", "server.py"]
