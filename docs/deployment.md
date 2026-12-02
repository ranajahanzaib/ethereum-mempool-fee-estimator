# Deployment

Dockerfiles now build the Rust API, Next.js frontend, and Python pipeline, and Compose runs the API and web services while exposing the pipeline under the `pipeline` profile. The API image is non-root and has an HTTP health check; datasets and model registry are mounted as local paths.

```bash
cp .env.example .env
docker compose up --build
docker compose --profile pipeline run --rm pipeline download --profile quickstart --data-dir datasets
docker compose --profile pipeline run --rm pipeline normalize-all --data-dir datasets
```

Training remains gated by outcome ascertainment. The Compose definitions are provided for local deployment, but image builds and production deployment have not been verified. Production capacity, persistent volume ownership on non-macOS hosts, and model loading are not validated.
