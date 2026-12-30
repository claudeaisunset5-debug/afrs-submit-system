# Face Verification Panel — AFRS v3 Commence Relay (Node)

zip-এর Face Verification Panel UI + Node.js CORS-প্রক্সি, যা এখন **আগের এন্ডপয়েন্ট** ব্যবহার করে:
`POST https://prportal.nidw.gov.bd/nid-pub/afrs/v3/commence?jobId=...`

## চালানো
```bash
cd afrs-system
npm start
# http://127.0.0.1:3000
```

## UI
zip-এর UI অক্ষুণ্ণ (`public/index.html`, `styles.css`, `app.js`, `manifest.json`, `icon.svg`)। সাবমিট এখন `/api/submit`-এ যায় (`/api/verify` zip-এর বিকল্প এন্ডপয়েন্টের জন্য রাখা আছে)।

- **Cipher Base64 Token / QR Data**: QR কোডের URL / ডিকোড করা টেক্সট / `jobId` পেস্ট করুন। URL-এ `jobId` থাকলে স্বয়ংক্রিয়ভাবে বের হয়।
- **Photo URL**: ছবির লিংক (ঐচ্ছিক)।
- **Upload Photo File**: ছবি আপলোড করলে সেটি data URL হিসেবে ছবির URL-এ পাঠানো হয়।

## ব্যাকএন্ড (`/api/submit`)
- `jobId` query প্যারামিটার বের করে (QR URL, নেস্টেড URL বা ম্যানুয়াল ইনপুট থেকে)।
- `text/plain` বডিতে `imageUrl` ও `qrCodeUrl` পাঠায় (NIDW-এর এজ WAF `application/json`/`form` ব্লক করে)।
- UI-Friendly ফলাফল: `success`, `http_status`, `message`, `hint`, `diagnostics`, `raw_body`।
- বৈধ `jobId` ছাড়া `400 — Required String parameter 'jobId' is not present`; ভুল jobId-এ `400 — No afrs job found for jobId ...`।

## কনফিগারেশন
| Env | ডিফল্ট | কাজ |
|---|---|---|
| `PORT` | `3000` | পোর্ট |
| `HOST` | `0.0.0.0` | বাইন্ড ঠিকানা |
| `AFRS_BASE_URL` | `https://prportal.nidw.gov.bd` | আপস্ট্রিম বেস |
| `AFRS_ENDPOINT` | `/nid-pub/afrs/v3/commence` | ডিফল্ট এন্ডপয়েন্ট |
| `AFRS_BODY_MODE` | `text` | `none` / `text` / `json` / `form` / `query` |
| `AFRS_TIMEOUT_MS` | `60000` (Render) | টাইমআউট |
| `ACCESS_KEY` | unset | সেট করলে `X-Access-Key` প্রয়োজন |

বিকল্প `/api/verify` (zip-এর `v2-afrs-check/MATCH` CSRF রিলে) ও `/api/health`, `/api/stats`, `/api/mode` রাখা আছে।

## লাইভ
https://afrs-submit-system.onrender.com · GitHub: `claudeaisunset5-debug/afrs-submit-system`

## টেস্ট
```bash
npm test
```
