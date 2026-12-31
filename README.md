# Face Verification Panel — NIDW AFRS Relay (Node)

zip-এর Face Verification Panel UI + Node.js CORS-প্রক্সি। UI সাবমিট করে zip-এর আসল এন্ডপয়েন্টে:
`POST https://services.nidw.gov.bd/nid-pub/claim-account/v2-afrs-check/MATCH`
(`cipher_b64` + ঐচ্ছিক `photoUrl`/`photo_file`, CSRF + session cookie সহ)।

আগের `commence?jobId=` ফ্লোও `/api/submit`-এ উপলব্ধ (UI বর্তমানে MATCH ব্যবহার করে)।

## চালানো
```bash
cd afrs-system
npm start
# http://127.0.0.1:3000
```

## UI
zip-এর UI অক্ষুণ্ণ (`public/index.html`, `styles.css`, `app.js`, `manifest.json`, `icon.svg`)। সাবমিট `/api/verify`-এ multipart হিসেবে যায়।

- **Cipher Base64 Token / QR Data**: QR কোড ডিকোড করে পাওয়া এনক্রিপ্টেড `cipher_b64` টেক্সট পেস্ট করুন (লাইন ব্রেক অটো সরে যায়)।
- **Photo URL**: ছবির লিংক (ঐচ্ছিক)।
- **Upload Photo File**: ছবি আপলোড করলে multipart `photo_file` হিসেবে পাঠানো হয় (ফাইল থাকলে URL বাদ যায়)।
- **সেশন কুকি / CSRF**: ঐচ্ছিক অ্যাডভান্সড অংশ — QR যে সেশনে তৈরি সেই cookie/CSRF দেওয়া যায়।

## ব্যাকএন্ড (`/api/submit`)
- `jobId` query প্যারামিটার বের করে (QR URL, নেস্টেড URL বা ম্যানুয়াল ইনপুট থেকে)।
- `text/plain` বডিতে `imageUrl` ও `qrCodeUrl` পাঠায় (NIDW-এর এজ WAF `application/json`/`form` ব্লক করে)।
- UI-Friendly ফলাফল: `success`, `http_status`, `message`, `hint`, `diagnostics`, `raw_body`।
- বৈধ `jobId` ছাড়া `400 — Required String parameter 'jobId' is not present`; ভুল jobId-এ `400 — No afrs job found for jobId ...`।

## একই সেশনের Cookie/CSRF (প্রয়োজনে)
QR টোকেনটি যে ব্রাউজার সেশনে তৈরি হয়, NIDW অনেক সময় সেই সেশনের সাথে বেঁধে রাখে। UI-র **"সেশন কুকি / CSRF"** অংশে ওই সেশনের `JSESSIONID` (বা পুরো Cookie হেডার) ও `_csrf` মেটা ভ্যালু দিলে রিলে সেগুলোই ব্যবহার করে (না দিলে নতুন পাবলিক সেশন থেকে CSRF নেয়)। API: `session_cookie`, `csrf_token` ফিল্ড।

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
