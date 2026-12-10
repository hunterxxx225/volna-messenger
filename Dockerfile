# «Волна» на любом хостинге с Docker
# Сборка: docker build -t volna . && docker run -p 8000:8000 volna
FROM python:3.12-slim

WORKDIR /app
COPY messenger/ ./

ENV PORT=8000
ENV PYTHONUNBUFFERED=1
# чтобы данные пережили перезапуск контейнера, смонтируйте сюда том:
# docker run -v volna-data:/data -e VOLNA_DATA=/data -p 8000:8000 volna
ENV VOLNA_DATA=/data

RUN mkdir -p /data/uploads
VOLUME ["/data"]

EXPOSE 8000
CMD ["python", "server.py", "--host", "0.0.0.0"]
