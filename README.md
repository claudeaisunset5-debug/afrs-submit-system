# AFRS v3 সাবমিট সিস্টেম

ছবির URL ও QR কোডের URL দিয়ে `https://prportal.nidw.gov.bd/nid-pub/afrs/v3/commence` এন্ডপয়েন্টে অনুরোধ পাঠানোর জন্য লোকাল Node সার্ভার + ওয়েব UI।

## কেন প্রক্সি লাগবে
NIDW সার্ভার ক্রস-অরিজিন অনুরোধ ব্লক করে (`403 Invalid CORS request`, কোনো `Access-Control-Allow-Origin` হেডার নেই)। তাই ব্রাউজার থেকে সরাসরি কল কাজ করবে না; Node সার্ভার সার্ভার-সাইড থেকে কল করে ফলাফল ফেরত দেয়।

## চালানো
```bash
cd afrs-system
npm start
# খুলুন: http://127.0.0.1:3000
```

## ব্যবহার
1. **ছবির URL** ও **QR কোডের URL** দিন।
2. QR URL-এ `jobId` থাকলে স্বয়ংক্রিয়ভাবে বের হয়; QR ইমেজের URL হলে ব্রাউজার jsQR দিয়ে ডিকোড করার চেষ্টা করে (ইমেজ হোস্টে CORS থাকতে হবে)। না পেলে **jobId** বা **QR-এর ডিকোড করা টেক্সট** ম্যানুয়ালি দিন।
3. **সাবমিট করুন** চাপলে স্ট্যাটাস, রেসপন্স, হেডার ও সময় দেখাবে; সাম্প্রতিক অনুরোধগুলো নিচের টেবিলে থাকবে এবং `logs/requests.ndjson`-এ লগ হবে।

> গুরুত্বপূর্ণ: `commence` এন্ডপয়েন্টটি শুধু **POST** গ্রহণ করে এবং **বৈধ `jobId`** আবশ্যক। ভুল/মেয়াদোত্তীর্ণ jobId দিলে `400 — No afrs job found for jobId ...` ফেরত আসে। বৈধ jobId NIDW-এর AFRS (QR + মুখ যাচাই) ফ্লোতেই তৈরি হয়।
>
> পর্যবেক্ষণ: `application/json` বা `application/x-www-form-urlencoded` বডি পাঠালে NIDW-এর এজ WAF সাধারণ `400 Bad Request` (HTML) দেয়; `text/plain` বা খালি বডি এড়িয়ে স্প্রিং কন্ট্রোলারে পৌঁছায়। তাই ডিফল্ট `text` মো드 রাখা হয়েছে, ছবি ও QR URL বডিতে পাঠানোর পাশাপাশি `jobId` query-তে যায়।

## কনফিগারেশন (Environment variables)
| ভ্যারিয়েবল | ডিফল্ট | কাজ |
|---|---|---|
| `PORT` | `3000` | লোকাল পোর্ট |
| `HOST` | `127.0.0.1` | বাইন্ড ঠিকানা |
| `AFRS_BASE_URL` | `https://prportal.nidw.gov.bd` | আপস্ট্রিম বেস (টেস্টে মক সার্ভার দেওয়া যায়) |
| `AFRS_ENDPOINT` | `/nid-pub/afrs/v3/commence` | ডিফল্ট এন্ডপয়েন্ট |
| `AFRS_METHOD` | `POST` | HTTP মেথড |
| `AFRS_BODY_MODE` | `text` | `none` / `text` / `json` / `form` / `query` |
| `AFRS_TIMEOUT_MS` | `45000` | আপস্ট্রিম টাইমআউট |
| `AFRS_RETRIES` | `2` | নেটওয়ার্ক ত্রুটিতে পুনঃচেষ্টা |
| `AFRS_PRE_SESSION` | `false` | আগে `/nid-pub/` থেকে `JSESSIONID` নেওয়া |

UI-র **অ্যাডভান্সড সেটিংস** থেকে প্রতি রিকোয়েস্টে এন্ডপয়েন্ট, বডি ফরম্যাট, অতিরিক্ত JSON ফিল্ড ও অ্যালিয়াস (`photoUrl`, `image`, `qrUrl`) নিয়ন্ত্রণ করা যায়। আসল রিকোয়েস্ট ফরম্যাট নিশ্চিত হলে ডিফল্ট ফিল্ডনাম সেখানেই বদলে নেওয়া যাবে।

## Render-এ লাইভ ডিপ্লয়
`render.yaml` blueprint ফাইলটি রিপোতে আছে। GitHub-এ পুশ করার পর:

1. [Deploy to Render](https://render.com/deploy?repo=https://github.com/claudeaisunset5-debug/afrs-submit-system) লিংকটি খুলুন (বা Render Dashboard → New → Blueprint → এই রিপো বাছুন)।
2. Render GitHub-এর সাথে কানেক্ট করে `afrs-submit-system` ওয়েব সার্ভিস তৈরি করবে; `npm start` চলবে এবং `/api/health` দিয়ে health check হবে।
3. চাইলে Render-এর Environment Variables-এ `ACCESS_KEY` যোগ করে সাবমিশন API পাসওয়ার্ড-সুরক্ষিত করুন (UI-তে Access Key ঘর আপনা থেকেই দেখা যাবে)।

> Render-এর ফ্রি প্ল্যানে কিছুক্ষণ নিষ্ক্রিয় থাকলে সার্ভিস ঘুমিয়ে যায়; প্রথম রিকোয়েস্টে কিছুটা সময় লাগতে পারে।

## টেস্ট
```bash
npm test
```
