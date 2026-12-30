# คู่มือ Setup Google Cloud Platform (Free Tier) สำหรับ MyCondos

คู่มือนี้ตั้งค่า **Google Cloud + Firebase (งบ 0 บาท/เดือน ช่วงเริ่มต้น)** โดยสามารถรันคำสั่งได้ทันทีผ่าน **Google Cloud Shell** บนเบราว์เซอร์ (ไม่ต้องติดตั้ง `gcloud` ในเครื่อง Windows)

---

## ขั้นตอนที่ 1: สร้าง GCP Project ใหม่
1. เข้า https://console.cloud.google.com/
2. กดเลือก Project ด้านบนซ้าย $\rightarrow$ **New Project**
3. ตั้งชื่อโปรเจค: `MyCondos` (จด **Project ID** ที่ได้ไว้ เช่น `mycondos-2026`)
4. **ตั้งงบแจ้งเตือน (Budget Alert) กันบิลเกิน (สำคัญมาก):**
   - ไปที่เมนู **Billing** $\rightarrow$ **Budgets & alerts** $\rightarrow$ **Create Budget**
   - ตั้งยอดเป็น **\$1 USD** (หรือ 35 บาท) ให้แจ้งเตือนเข้าอีเมลที่ 50%, 90%, 100%

> 💡 **Region แนะนำสำหรับ Free Tier:**
> - **Cloud Run Always Free** ครอบคลุม Region Tier 1 เช่น `asia-southeast1` (สิงคโปร์ — เร็วสุดสำหรับไทย!) หรือ `us-central1`

---

## ขั้นตอนที่ 2: เปิด API ที่จำเป็น (รันใน Google Cloud Shell)
เปิด **Cloud Shell** (ไอคอน `>_` มุมขวาบนของ Google Cloud Console) แล้ววางคำสั่งนี้ (เปลี่ยน `mycondos-2026` เป็น Project ID จริงของคุณ):

```bash
export PROJECT_ID="mycondos-2027"
export REGION="asia-southeast1"

gcloud config set project $PROJECT_ID

# เปิดใช้งาน API ที่จำเป็น (Cloud Run, Cloud Build, Artifact Registry, Cloud Scheduler, Secret Manager)
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com \
  secretmanager.googleapis.com
```

---

## ขั้นตอนที่ 3: เชื่อมฐานข้อมูล PostgreSQL ฟรี (Supabase Free Tier)
*(ใช้ Supabase Free 500MB แทน GCP Cloud SQL ซึ่งไม่มี Free Tier ถาวร)*
1. สมัครและสร้าง Project ฟรีที่ https://supabase.com/ (เลือก Region: **Singapore**)
2. ไปที่ **SQL Editor** ใน Supabase แล้วก๊อปปี้โค้ดทั้งหมดจากไฟล์ `apps/api/db/schema.sql` ไปกด **Run** (จะได้ครบ 9 ตาราง + RLS + 10 ช่องทางประกาศไทย)
3. ไปที่ **Project Settings $\rightarrow$ Database $\rightarrow$ Connection string (URI / Session pooler)** เพื่อก๊อปปี้ `DATABASE_URL`

---

## ขั้นตอนที่ 4: เก็บความลับใน GCP Secret Manager (ปลอดภัย ไม่ฝังรหัสในโค้ด)
รันใน Cloud Shell (แทนค่าด้วยค่าจริงของคุณ):

```bash
# เก็บ DATABASE_URL จาก Supabase
printf "postgresql://postgres.xxxx:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres" | \
  gcloud secrets create MYCONDOS_DATABASE_URL --data-file=-

# เก็บ JWT_SECRET และ CRON_SECRET (สุ่มอัตโนมัติ)
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create MYCONDOS_JWT_SECRET --data-file=-
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create MYCONDOS_CRON_SECRET --data-file=-
```

---

## ขั้นตอนที่ 5: Deploy Backend API (`apps/api`) ขึ้น Google Cloud Run
รันใน Cloud Shell (ดึงโค้ดล่าสุดจาก GitHub `MyCondos` แล้ว Deploy ขึ้น Cloud Run โดยตรง):

```bash
git clone https://github.com/gigadoy2016/MyCondos.git
cd MyCondos

# Build และ Deploy ขึ้น Cloud Run (Always Free: scale-to-zero เมื่อไม่มีคนใช้)
gcloud run deploy mycondos-api \
  --source . \
  --region $REGION \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 2 \
  --memory 256Mi \
  --set-secrets="DATABASE_URL=MYCONDOS_DATABASE_URL:latest,JWT_SECRET=MYCONDOS_JWT_SECRET:latest,CRON_SECRET=MYCONDOS_CRON_SECRET:latest"
```

หลัง Deploy เสร็จจะได้ URL ของ API เช่น `https://mycondos-api-xxxxx-as.a.run.app` ลองเปิด `/health` เพื่อเช็กว่าออนไลน์แล้ว!

---

## ขั้นตอนที่ 6: ตั้ง Cloud Scheduler (เช็กโพสต์หมดอายุ / รอบรีโพสต์อัตโนมัติ — ฟรี 3 Jobs)
```bash
export API_URL="https://mycondos-api-xxxxx-as.a.run.app"
export CRON_SECRET=$(gcloud secrets versions access latest --secret="MYCONDOS_CRON_SECRET")

# ให้ปลุก API เช็กวันหมดอายุและรอบรีโพสต์ทุกวันเวลา 09:00 น. (เวลาไทย)
gcloud scheduler jobs create http mycondos-daily-expiry-check \
  --location=$REGION \
  --schedule="0 9 * * *" \
  --time-zone="Asia/Bangkok" \
  --uri="$API_URL/api/v1/cron/check-expiry" \
  --http-method=POST \
  --headers="x-cron-secret=$CRON_SECRET"
```

---

## ขั้นตอนที่ 7: เปิด Firebase Hosting (Web App) + FCM (Mobile Push ฟรี 100%)
1. เข้า https://console.firebase.google.com/ $\rightarrow$ **Add Project** $\rightarrow$ เลือก **Project `MyCondos` ที่เพิ่งสร้างบน GCP** (เชื่อมโปรเจคเดียวกันเลย ไม่ต้องสร้างใหม่)
2. เปิด **Hosting** (สำหรับ Web App `apps/web/dist`) และ **Cloud Messaging (FCM)** (สำหรับแจ้งเตือนเข้าแอป React Native Expo)
3. สร้างไฟล์ `.firebaserc` ในเครื่อง (ใส่ Project ID จริงของคุณ) แล้ว Deploy Web App จากเครื่องได้เลย:
   ```powershell
   cd D:\06_Project\04_MyCondo
   npm install
   npm run build:web
   npx firebase-tools deploy --only hosting
   ```

---

## ทางลัด: สคริปต์ Deploy อัตโนมัติ (แนะนำ)
- **Backend + Cloud Scheduler (รันใน Google Cloud Shell หลัง push โค้ดขึ้น GitHub และสร้าง Secret `MYCONDOS_DATABASE_URL` แล้ว):**
  ```bash
  bash scripts/deploy-gcp.sh
  ```
- **Web App ขึ้น Firebase Hosting (รันบน Windows PowerShell):**
  ```powershell
  cd D:\06_Project\04_MyCondo
  .\scripts\deploy-web.ps1
  ```
