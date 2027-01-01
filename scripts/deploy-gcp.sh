#!/usr/bin/env bash
# Deploy MyCondos API to Google Cloud Run + Cloud Scheduler (Free Tier)
# Run inside Google Cloud Shell after cloning/pulling the repo.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-mycondos-2027}"
REGION="${REGION:-asia-southeast1}"
SERVICE_NAME="${SERVICE_NAME:-mycondos-api}"

echo "==> Using GCP Project: $PROJECT_ID ($REGION)"
gcloud config set project "$PROJECT_ID"

echo "==> Enabling required GCP APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com \
  secretmanager.googleapis.com

# Check secrets exist
for SECRET in MYCONDOS_DATABASE_URL MYCONDOS_JWT_SECRET MYCONDOS_CRON_SECRET; do
  if ! gcloud secrets describe "$SECRET" >/dev/null 2>&1; then
    if [[ "$SECRET" == "MYCONDOS_DATABASE_URL" ]]; then
      echo "ERROR: Secret $SECRET not found."
      echo "Create it with your Supabase Session Pooler URI (port 5432):"
      echo "  printf 'postgresql://postgres.xxxx:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres' | gcloud secrets create MYCONDOS_DATABASE_URL --data-file=-"
      exit 1
    else
      echo "==> Generating random secret $SECRET..."
      openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$SECRET" --data-file=-
    fi
  fi
done

PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
SA_EMAIL="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
echo "==> Granting Secret Manager Accessor to $SA_EMAIL..."
for SECRET in MYCONDOS_DATABASE_URL MYCONDOS_JWT_SECRET MYCONDOS_CRON_SECRET; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/secretmanager.secretAccessor" \
    --quiet >/dev/null
done

echo "==> Deploying $SERVICE_NAME to Cloud Run..."
gcloud run deploy "$SERVICE_NAME" \
  --source . \
  --region "$REGION" \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 256Mi \
  --set-env-vars="NODE_ENV=production" \
  --set-secrets="DATABASE_URL=MYCONDOS_DATABASE_URL:latest,JWT_SECRET=MYCONDOS_JWT_SECRET:latest,CRON_SECRET=MYCONDOS_CRON_SECRET:latest"

API_URL=$(gcloud run services describe "$SERVICE_NAME" --region "$REGION" --format='value(status.url)')
echo "==> Cloud Run API URL: $API_URL"
echo "==> Checking /health..."
curl -fsS "$API_URL/health"
echo ""

CRON_SECRET=$(gcloud secrets versions access latest --secret="MYCONDOS_CRON_SECRET")
JOB_NAME="mycondos-daily-expiry-check"
if gcloud scheduler jobs describe "$JOB_NAME" --location="$REGION" >/dev/null 2>&1; then
  echo "==> Updating existing Cloud Scheduler job $JOB_NAME..."
  gcloud scheduler jobs update http "$JOB_NAME" \
    --location="$REGION" \
    --schedule="0 9 * * *" \
    --time-zone="Asia/Bangkok" \
    --uri="$API_URL/api/v1/cron/check-expiry" \
    --http-method=POST \
    --update-headers="x-cron-secret=$CRON_SECRET"
else
  echo "==> Creating Cloud Scheduler job $JOB_NAME (09:00 Asia/Bangkok)..."
  gcloud scheduler jobs create http "$JOB_NAME" \
    --location="$REGION" \
    --schedule="0 9 * * *" \
    --time-zone="Asia/Bangkok" \
    --uri="$API_URL/api/v1/cron/check-expiry" \
    --http-method=POST \
    --headers="x-cron-secret=$CRON_SECRET"
fi

echo "==> Done! Update apps/web/.env.production with VITE_API_URL=$API_URL if changed."
