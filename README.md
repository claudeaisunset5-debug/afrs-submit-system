# Face Verification Panel — AFRS Relay (Node)

Face Verification Panel UI + Node.js CORS-প্রক্সি রিলে, যা NIDW-এর AFRS ম্যাচ এন্ডপয়েন্টে অনুরোধ পাঠায়।

## চালানো
```bash
cd afrs-system
npm start
# http://127.0.0.1:3000
```

## UI
zip-এর Face Verification Panel UI অক্ষুণ্ণ রাখা হয়েছে (`public/index.html`, `styles.css`, `app.js`, `manifest.json`, `icon.svg`)। শুধু ব্যাকএন্ড কলগুলো Node API-তে বদলানো হয়েছে:
- `face.php` → `POST /api/verify`
- `stats.php` → `GET /api/stats`
- `mode.php` → `GET /api/mode`

ফর্মে তিনটি ইনপুট: **Cipher Base64 Token / QR Data**, **Photo URL**, **Upload Photo File** (JPEG/PNG/WebP, সর্বোচ্চ 5 MB)।

## রিলে লজিক (`lib/nidw.js`)
1. `https://services.nidw.gov.bd/nid-pub/` থেকে `_csrf` মেটা টোকেন ও সেশন কুকি নেওয়া।
2. `POST https://services.nidw.gov.bd/nid-pub/claim-account/v2-afrs-check/MATCH` এ multipart/form-data পাঠানো: `cipher_b64` (সব whitespace সরানো), `photoUrl`, ঐচ্ছিক `photo_file`, সাথে `X-CSRF-TOKEN` হেডার ও কুকি।
3. ফাইল থাকলে photoUrl পাঠানো হয় না; `example.com`/`localhost` প্লেসহোল্ডার URL কখনো পাঠানো হয় না।
4. ফলাফল JSON হলে অপরিবর্তিত ফেরত, ব্যর্থ হলে `hint` + `diagnostics` যোগ; খালি 30x রিডাইরেক্ট হলে বোঝা যায় টোকেন/সেশন মেয়াদোত্তীর্ণ।
5. ব্যবহারের সংখ্যা `data/usage.json`-এ রাখা হয়।

## কনফিগারেশন
| Env | ডিফল্ট | কাজ |
|---|---|---|
| `PORT` | `3000` | পোর্ট (Render স্বয়ংক্রিয়ভাবে সেট করে) |
| `HOST` | `0.0.0.0` | বাইন্ড ঠিকানা |
| `NID_TARGET_URL` | `https://services.nidw.gov.bd/nid-pub/claim-account/v2-afrs-check/MATCH` | আপস্ট্রিম ম্যাচ এন্ডপয়েন্ট (সেট করলে ডেমো বাটন দেখায়) |
| `NID_TIMEOUT_MS` | `45000` | আপস্ট্রিম টাইমআউট |
| `ACCESS_KEY` | unset | সেট করলে `/api/verify` ও `/api/history`-এ `X-Access-Key` প্রয়োজন |

পুরোনো `/api/submit` (AFRS v3 commence প্রক্সি) ও `/api/health`-ও রাখা আছে।

## Render-এ ডিপ্লয়
`render.yaml` blueprint আছে। রিপো: https://github.com/claudeaisunset5-debug/afrs-submit-system
লাইভ: https://afrs-submit-system.onrender.com

## টেস্ট
```bash
npm test
```
