FROM python:3.12-slim AS runtime
WORKDIR /app
RUN pip install --no-cache-dir uv && groupadd --system app && useradd --system --gid app --home-dir /nonexistent app
COPY pyproject.toml uv.lock ./
COPY pipelines/blocksignal pipelines/blocksignal
RUN uv sync --frozen --no-dev
ENV PATH="/app/.venv/bin:${PATH}"
USER app
ENTRYPOINT ["blocksignal"]
CMD ["--help"]
