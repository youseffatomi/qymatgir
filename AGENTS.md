# AGENTS.md — راهنمای پروژهٔ «قیمت گیر»

> این فایل مرجعِ واحدِ زمینه (context) برای هر ایجنت/توسعهدهندهای است که روی این پروژه کار میکند.
> پیش از هر تغییر، این فایل را بخوان. اگر تغییری در معماری، قرارداد API یا مدل داده دادی، همین فایل را هم بهروز کن.
> مستندات کاربری/نصب در `README.md` است؛ این فایل برای «کار کردن روی کد» نوشته شده است.

---

## ۱. این پروژه چیست

افزونهٔ وردپرس/ووکامرس **«قیمت گیر»** (اسلاگ: `qeymat-begir`) که قیمت و موجودی محصولات را از دو فروشگاه **باسلام** و **دیجیفای** میخواند و روی محصولات ووکامرس اعمال میکند.

نسخهٔ ۲ یک بازنویسی است: **سرویس Node.js/TypeScript orchestrator است** و وردپرس فقط «محرک» و «نمایشدهنده». نود خودش دیتابیس را میخواند، محصولات را به chunkهای ۵۰تایی تقسیم میکند، از فروشگاهها fetch میکند، پورسانت میزند، با **WooCommerce REST (`wc/v3`)** روی محصولات مینویسد و آمار را ذخیره میکند. PHP هیچ منطق سنگین سینک ندارد.

| مورد | مقدار |
|---|---|
| نسخهٔ افزونه | `2.0.0` (`QB_VERSION`) |
| PHP | حداقل `7.4` |
| WordPress | حداقل `6.0` |
| WooCommerce | حداقل `8.0` |
| Node.js | حداقل `18` |
| Text Domain | `qeymat-begir` (اما رشتهها فعلاً hardcode فارسیاند و `__()` ندارند) |
| پوشهٔ محلی | `C:\xampp\htdocs\test\wp-content\plugins\new_qymatgir` |
| آدرس محلی | `http://localhost/test/` |
| Git | این پوشه **مخزن git نیست** |

---

## ۲. معماری در یک نگاه

```
cPanel Cron (0 0,12 * * *)
        │  curl + X-QB-Token
        ▼
POST /wp-json/qeymat/v1/sync            (QB_REST)  ← وردپرس فقط «محرک»
        │  QB_Node_Client::trigger_sync()
        ▼
POST http://127.0.0.1:3100/sync         (Node، Bearer/X-QB-Token)
        │  → 202 فوری؛ حلقه در پسزمینهٔ همان پروسه (setImmediate)
        ▼
Node cycleRunner.runSync()
        ├─ SELECT از posts/postmeta (mysql2)  → chunk ۵۰تایی (قدیمیترین last_update)
        ├─ fetch از باسلام/دیجیفای (concurrency)
        ├─ محاسبهٔ پورسانت (priceCalculator)
        ├─ نوشتن روی محصول با WooCommerce REST wc/v3 (wooClient + OAuth1/Basic)
        ├─ نوشتن last_update در postmeta (setLastUpdate)
        ├─ لاگ در wp_qb_sync_log + تاریخچهٔ حذف در wp_options
        └─ نوشتن آمار در option qb_sync_stats
```

مسیر دستی (متاباکس محصول):

```
دکمهٔ «گرفتن قیمت» → POST /wp-json/qeymat/v1/get-price (nonce + edit_product)
                   → QB_REST::handle_get_price()  (ذخیرهٔ متای اتصال در وردپرس)
                   → QB_Node_Client::sync_single() → POST /sync-single
                   → Node: fetch + applyResult (wc/v3) → { status, still_linked, message }
```

**قانون معماری:** سینک فقط در نود اجرا میشود. نود فقط `SELECT` روی `posts`/`postmeta` میزند و روی **optionها، جدول لاگ و متای `_yf_qeymat_last_update`** مینویسد؛ نوشتن روی خودِ محصول/قیمت/موجودی/واریانت فقط با **WooCommerce REST (`wc/v3`)** است. PHP هرگز روی قیمت/موجودی محصول نمینویسد (بهجز متادیتای اتصال از فرم ادمین و حذف متا در «حذف اتصال»).

---

## ۳. قواعد طلایی (نقض نکن)

1. **سازگاری ۱۰۰٪ با اسکیمای دیتای قدیمی.** کلیدهای متا، نام optionها (بهجز آمار که در بخش ۵ آمده) و رفتار قیمت/پورسانت/۴۰۴ باید عیناً مثل افزونهٔ قبلی بمانند. دیتای production به آنها وابسته است.
2. **نامگذاری:** کلاسها `QB_*`، توابع `qb_*`، اکشنها/فیلترها `qb_*`، متاها `_yf_qeymat_*`.
3. **دسترسی نود به MySQL محدود است:** فقط `SELECT` روی `posts`/`postmeta`، و **نوشتن** روی `options`، جدول لاگ خودمان (`${prefix}qb_sync_log`) و متای `_yf_qeymat_last_update`. هیچ SQL مستقیم روی جدولهای ووکامرس (`postmeta` قیمت/موجودی/واریانت، `wc_*`) ننویس.
4. **نوشتن روی محصول فقط با WooCommerce REST (`wc/v3`)** و فقط از نود. «تنها نویسندهٔ قیمت/موجودی/واریانت» = `node/src/applyService.ts`.
5. **نود عمومی نیست.** روی `127.0.0.1` گوش میدهد و فقط وردپرس (سرور به سرور) صدایش میزند. مرورگر هرگز مستقیم به نود درخواست نمیزند و توکن نود هرگز به مرورگر نمیرسد.
6. **بدون Redis، بدون WP-CLI، بدون SSH.** قفل سینک **in-memory در پروسهٔ نود** است (`running` در `cycleRunner.ts`)، نه transient و نه Redis.
7. **بدون Action Scheduler / cron داخلی وردپرس** برای سینک. کرون خارجی cPanel تنها محرک است؛ کرون به **وردپرس** میزند نه مستقیم به نود (تا توکن در آرگومان cron لو نرود).
8. **توکن مشترک** `QB_NODE_TOKEN` باید در سه جا یکی باشد: `wp-config.php`، `node/.env`، هدر کرون. هرگز توکن را در URL، لاگ یا خروجی چاپ نکن.
9. **قیمتها به تومان** و **پورسانت روی قیمت پایه** اعمال میشود؛ محاسبهٔ نهایی در نود انجام میشود.
10. **`last_update` همیشه باید وجود داشته باشد** (حتی رشتهٔ خالی) تا محصول در چرخش سینک دیده شود.
11. **پاسخها و پیامها کوتاه باشند.** خروجی JSON، خلاصهٔ لاگ، و پیامهای UI را کوتاه و بدون دادهٔ اضافی نگه دار؛ هر پاسخ API باید تنها فیلدهای لازم را برگرداند.
12. **تغییرات را کوچک و سازگار نگه دار.** این پروژه test suite ندارد؛ هر تغییر باید با `php -l`، `node --check` و در صورت امکان `npm run build` تأیید شود.
13. **بدون تأیید کاربر، حذف/بازنویسی فایل یا تغییر اسکیمای متا انجام نده.**

---

## ۴. ساختار فایلها و مسئولیتها

### PHP (نازک؛ فقط تریگر + نمایش + ذخیرهٔ متادیتای فرم)

| فایل | مسئولیت |
|---|---|
| `qeymat-begir.php` | بوتاسترپ، ثابتها، `qb_meta_keys()`، `qb_store_type_label()`، `qb_datetime_shamsi()`، activation/deactivation، لود کلاسها |
| `includes/class-qb-admin.php` | متاباکس، منوها، صفحهٔ لیست/حذفشدهها/محصولات با خطا/گزارش بروزرسانی، AJAX handlers (شامل بازبررسی تکی/گروهی)، enqueue، **رندر پنل آمار** (خواندن از option) |
| `includes/class-qb-list-table.php` | `WP_List_Table` محصولات متصل (۲۰ در صفحه، فیلتر فروشگاه، bulk unlink) |
| `includes/class-qb-rest.php` | ثبت `qeymat/v1/sync` (+ alias `tick`) و `qeymat/v1/get-price` + احراز هویت + فوروارد به سرویس |
| `includes/class-qb-sync-service.php` | **helper کوچک**: `save_connection_meta()`، `cycle_window_start/end()`، `last_update_timestamp()`، `count_linked()`، ثابتهای نام option |
| `includes/class-qb-node-client.php` | کلاینت HTTP سرورساید (`trigger_sync`، `sync_single`، `sync_one`، `sync_errors`، Bearer + `X-QB-Token`) |
| `includes/class-qb-log.php` | جدول `${prefix}qb_sync_log`، `add()`، `get_logs($limit,$offset)`، `count_logs()`، `clear()`، `install()` |
| `assets/admin.js` | تعاملات ادمین (متاباکس، حذف اتصال، پاککردن تاریخچه/گزارش، **بازبررسی تکی/گروهی محصولات با خطا**) + poller آمار |
| `assets/admin.css` | استایل پنل آمار، فیلمترها، پیلها، نوار پیشرفت، کارت آرشیو، وضعیت بازبررسی |

> `class-qb-apply-service.php` **حذف شده** است؛ منطق آن به `node/src/applyService.ts` منتقل شده. دیگر هیچ نویسندهٔ محصولی در PHP وجود ندارد.

### Node/TypeScript (orchestrator)

| فایل | مسئولیت |
|---|---|
| `node/src/index.ts` | اجرای سرور (احترام به `PORT` برای Passenger) + هندلر `unhandledRejection`/`uncaughtException` |
| `node/src/app.ts` | Express، auth، روتها: `/health`، `/ready`، `/sync`، `/status`، `/sync-single`، `/sync-one`، `/sync-errors`، `/fetch-single`، `/fetch-chunk` (فقط عیبیابی)، 404 |
| `node/src/config.ts` | خواندن `.env` (DB/WP/WC/Fetch) و مقادیر پیشفرض |
| `node/src/db.ts` | pool `mysql2/promise`، `q()`/`one()`/`exec()`/`ping()`، `table()` |
| `node/src/store.ts` | option read/write (serialize PHP)، `setLastUpdate`، `deletePluginMeta`، `addLog`، `addDeletedHistory`، `readSiteOffset` |
| `node/src/productRepo.ts` | کوئریهای `SELECT` و انتخاب chunk (`fetchChunk`، `countEligible`، `countTyped`، `titles`، `getItem`، `isLinked`، `lastUpdateTimestamp`) + `resolveProductId()` (شناسه یا slug → ID) |
| `node/src/productState.ts` | خواندن وضعیت فعلی محصول از DB برای **مقایسه** (`readProductSnapshot`: نوع/قیمت/موجودی/`manage_stock`/واریانت‌ها و attributeها) — فقط `SELECT`، بدون REST |
| `node/src/clock.ts` | ساعت «بهوقت سایت» (`nowMysql`) + پنجرهٔ ۱۲ ساعته |
| `node/src/php.ts` | `phpSerialize` / `phpUnserialize` / `phpMaybeUnserialize` (سازگاری با serialize وردپرس) |
| `node/src/stats.ts` | کلاس `Stats` (شمارندهٔ تجمعی) + نوشتن `qb_sync_stats` و آرشیو `qb_last_completed_cycle` |
| `node/src/cycleRunner.ts` | `startSync()`/`isRunning()`/`statsSnapshot()` + حلقهٔ chunkها + قفل in-memory |
| `node/src/errorResync.ts` | بازبررسی تکی (`syncOne`/`syncOneByIdentifier`) و گروهی (`startErrorResync`/`isResyncing`) خطاها + نوشتن `qb_last_error_resync` |
| `node/src/aggregate.ts` | `applyManualResults()`: هماهنگکردن اعداد آرشیو `qb_last_completed_cycle` و آمار زنده `qb_sync_stats` پس از بازبررسی دستی |
| `node/src/applyService.ts` | **تنها نویسندهٔ محصول**؛ ساده/متغیر/حذف‌شده؛ مقایسه از `productState` (DB) و نوشتن با `wc/v3`، لاگ، `setLastUpdate` |
| `node/src/wooClient.ts` | کلاینت `wc/v3` (get/update product، variations CRUD، `ping`) |
| `node/src/oauth.ts` | امضای OAuth1 (لازم برای HTTP؛ روی HTTPS از Basic استفاده میشود) |
| `node/src/ready.ts` | بررسی عمیق توکن/DB/وردپرس/WooCommerce (`/ready`) |
| `node/src/fetchService.ts` | orchestration یک آیتم، retry/backoff، اعمال پورسانت |
| `node/src/priceCalculator.ts` | `calculateFinalPrice()` و `normalizeSalePrice()` |
| `node/src/errors.ts` | `MarketplaceError`، `isRetryable()`، `parseRetryAfter()` |
| `node/src/concurrency.ts` | `mapLimit()` و `sleep()` (بدون وابستگی خارجی) |
| `node/src/logger.ts` | `log()`/`logError()` (بدون چاپ secret) |
| `node/src/marketplaces/*` | آداپتورهای باسلام/دیجی‌فای/پخش فهیم/سازیتو + `http.ts` (شامل `requestJson` و `requestText`) + `types.ts` |
| `node/dist/` | خروجی build (در `.gitignore` است ولی برای آپلود deploy لازم) |
| `README.md` | راهنمای نصب/کرون/عیبیابی برای کاربر |
| `AGENTS.md` | همین فایل |

---

## ۵. مدل داده (قرارداد با production)

### ۵.۱ متاهای محصول

| کلید متا | معنا |
|---|---|
| `_yf_qeymat_store_type` | `basalam` / `digify` / `pakhshefahim` / `sazito` |
| `_yf_qeymat_store_url` | آدرس سایت فروشگاه (برای دیجیفای الزامی) |
| `_yf_qeymat_product_id` | شناسهٔ محصول در فروشگاه مبدأ |
| `_yf_qeymat_porsant` | مبلغ پورسانت (تومان) |
| `_yf_qeymat_porsant_type` | `add` (پیشفرض) یا `sub` |
| `_yf_qeymat_store_name` | نام نمایشی فروشگاه |
| `_yf_qeymat_last_update` | کرسر چرخش؛ رشتهٔ خالی = قدیمیترین |

نکتهها:
- `qb_meta_keys()` در PHP و `META_KEYS` در `node/src/store.ts` مرجع همین فهرستاند؛ اگر کلیدی اضافه شد، **هر دو** را بهروز کن.
- «حذف اتصال» یعنی حذف **همهٔ** این کلیدها تا محصول از چرخش خارج شود (PHP با `delete_post_meta`؛ نود با `deletePluginMeta` در حالت ۴۰۴).
- `last_update` با وقت سایت نوشته میشود (PHP: `current_time('mysql')`؛ نود: `nowMysql()` با آفست خواندهشده از `wp_options`).

### ۵.۲ Optionها

| Option | نویسنده | مقدار |
|---|---|---|
| `qb_db_version` | PHP | نسخهٔ اسکیمای لاگ؛ با `QB_VERSION` مقایسه میشود |
| `qb_deleted_products_history` | نود (نوشتن) / PHP (پاککردن) | آرایهٔ حداکثر ۵۰ موردی تاریخچهٔ حذف |
| `qb_sync_stats` | **نود** | آمار زندهٔ سینک جاری (autoload=false) |
| `qb_last_completed_cycle` | **نود** | آرشیو «آخرین سینک کامل» (autoload=false) |
| `qb_last_error_resync` | **نود** | نتیجهٔ آخرین بازبررسی دستی محصولات با خطا (autoload=false) |

> optionهای قدیمی `qb_tick_cycle`، `qb_last_tick_summary` و transient `qb_tick_lock` **دیگر استفاده نمیشوند** و میتوانند حذف شوند.

ساختار `qb_sync_stats` (`interface SyncStats` در `stats.ts`):

```ts
{
  running: boolean,
  started_at: string, finished_at: string,   // 'Y-m-d H:i:s'
  window_start: string, window_end: string,
  total: number,        // محصولات قابلسینک قدیمیتر از شروع همین اجرا (last_update < runStart)
  incomplete: number,   // متای فروشگاه دارد ولی product_id ندارد
  processed: number,    // جمع آیتمهای اعمالشده (شامل موکول)
  updated: number, unchanged: number, deleted: number,
  errors: number, deferred: number, skipped: number,
  chunks: number,
  last_at: string,
  items: {             // فقط در finalize با نام پر میشود
    updated: { id: number, name: string }[],
    errors:  { id: number, name: string, message: string }[],
    deleted: { id: number, name: string }[],
  },
}
```

ساختار `qb_last_completed_cycle` (در پایان هر سینکِ کاملِ موفق نوشته میشود و آخرین اجرا را نشان میدهد):

```ts
{
  window_start: string, window_end: string, completed_at: string,
  total: number,   // محصولات قابلسینک قدیمیتر از شروع همان اجرا (همتای qb_sync_stats.total)
  counts: { updated: number, unchanged: number, deleted: number, error: number },
  items: { updated: [...], errors: [...], deleted: [...] },  // مانند بالا با نام
}
```

ساختار `qb_last_error_resync` (پس از پایان هر بازبررسی دستی گروهی نوشته میشود؛ برای تشخیص پایان کار در poller):

```ts
{
  started_at: string, finished_at: string,   // 'Y-m-d H:i:s' (وقت سایت)
  total: number,                              // تعداد خطاهایی که بررسی شدند
  counts: {
    updated: number,      // بروزرسانی موفق
    unchanged: number,    // تغییری نداشت
    deleted: number,      // در فروشگاه پیدا نشد
    still_error: number,  // همچنان خطا
    missing: number,      // محصول دیگر وصل نیست
  },
}
```

ساختار هر ردیف تاریخچهٔ حذف (بدون تغییر نسبت به نسخهٔ قبل):

```php
array(
  'product_id'   => int,
  'product_name' => string,
  'store_type'   => string,
  'store_name'   => string,
  'deleted_at'   => 'Y-m-d H:i:s',
  'reason'       => 'product_not_found',
)
```

### ۵.۳ جدول لاگ (تنها افزایش اسکیمای نسبت به نسخهٔ قبل)

نام: `${prefix}qb_sync_log` (مثلاً `wp_qb_sync_log`). نود مستقیماً در آن INSERT میکند.

```sql
id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY
created_at DATETIME NOT NULL
product_id BIGINT UNSIGNED NOT NULL DEFAULT 0   -- 0 = ردیف خلاصه/عمومی
level VARCHAR(16) NOT NULL DEFAULT 'info'       -- info | error
store_type VARCHAR(32) NOT NULL DEFAULT ''
message TEXT NULL
context LONGTEXT NULL                            -- JSON اختیاری
KEY product_id (product_id)
KEY created_at (created_at)
```

- ساخت با `dbDelta` در activation و همچنین وقتی `qb_db_version !== QB_VERSION`.
- `QB_Log::add()` اگر جدول نبود، یک بار در همان request `install()` میکند (نود چنین کاری نمیکند؛ جدول باید از قبل باشد).
- `QB_Log::clear()` رشتهٔ `true|false` برمیگرداند؛ اگر جدول نباشد `true`.
- `get_logs($limit, $offset)` صفحه‌بندی‌شده است (سقف ۲۰۰۰ برای هر صفحه) و `count_logs()` تعداد کل را می‌دهد؛ صفحهٔ لاگ ۵۰ ردیف در هر صفحه نشان می‌دهد (فیلتر `qb_log_per_page`) با صفحه‌بندی استاندارد `paginate_links`.

---

## ۶. قراردادهای API

### ۶.۱ وردپرس

#### `POST /wp-json/qeymat/v1/sync` (alias: `/tick`)
- **احراز هویت:** `X-QB-Token: <token>` یا `Authorization: Bearer <token>` یا پارامتر `token` (fallback). مقایسه با `hash_equals`.
- **بدنه (اختیاری):** `{ "limit": 25 }` → به `chunk_size` نگاشت میشود.
- **رفتار:** فقط `QB_Node_Client::trigger_sync()` را صدا میزند و **سریع** برمیگردد؛ هیچ منطق سینکی در PHP نیست.
- **پاسخ موفق:** همان پاسخ نود → `202 { started: true, message }`؛ در حالت قفل `409 { started:false, reason:"locked"|"resync_running" }`.
- **خطاها:** `500` اگر `QB_NODE_TOKEN` تعریف نشده باشد؛ `403` توکن نامعتبر؛ `WP_Error` اگر نود در دسترس نباشد.

#### `POST /wp-json/qeymat/v1/get-price`
- **احراز هویت:** `X-WP-Nonce` (nonce `wp_rest`) + کاربر لاگین + `edit_products`؛ برای محصول مشخص `edit_product`.
- **بدنه:** `post_id`, `store_type`, `store_url`, `ext_id`, `porsant`, `porsant_type`, `store_name`.
- **رفتار:** متادیتای اتصال در وردپرس ذخیره میشود (`QB_Sync_Service::save_connection_meta`) و سپس به نود `/sync-single` فوروارد میشود.
- **پاسخ:** `{ status, still_linked, message }` (status: `updated|unchanged|deleted|error|skipped`).
- **خطاها:** `400` شناسه/دادهٔ ناقص، `401` لاگیننشده، `403` بدون دسترسی.

### ۶.۲ نود (فقط loopback)

| متد/مسیر | توضیح |
|---|---|
| `GET /health` | عمومی؛ سبک؛ `{ ok, service, version, running }` |
| `GET /ready` | عمومی؛ بررسی عمیق توکن/DB/وردپرس/WooCommerce؛ `200` یا `503` |
| `GET /status` | توکن؛ `{ running, stats }` (برای عیبیابی) |
| `POST /sync` | توکن؛ `{ chunk_size?, window_start?, window_end? }` → `202 { started:true }`؛ اگر سینک کامل در حال اجرا باشد `409 { started:false, reason:'locked' }`؛ اگر بازبررسی گروهی خطاها در جریان باشد `409 { started:false, reason:'resync_running' }` |
| `POST /sync-single` | توکن؛ `{ item:{...} }` → `{ result:{ status, still_linked, message } }` (متاباکس) |
| `POST /sync-one` | توکن؛ `{ identifier }` (ID یا slug) → `{ result:{ status, still_linked, message } }`؛ اگر سینک کامل در جریان باشد `409 { started:false, reason:'sync_running' }`؛ اگر بازبررسی گروهی در جریان باشد `409 { started:false, reason:'resync_running' }`؛ اگر محصول پیدا نشود `404 { error:'product_not_found' }` |
| `POST /sync-errors` | توکن؛ بدون بدنه → `202 { started:true }` و ادامه در پسزمینه؛ اگر سینک کامل یا بازبررسی دیگری در جریان باشد `409 { started:false, reason }` |
| `POST /fetch-single` | توکن؛ فقط fetch بدون نوشتن (عیبیابی) |
| `POST /fetch-chunk` | توکن؛ فقط fetch گروهی بدون نوشتن؛ حداکثر ۵۰۰ آیتم (عیبیابی) |

- همهٔ مسیرها بهجز `GET /health` و `GET /ready` توکن میخواهند (`Authorization: Bearer` یا `X-QB-Token`)، مقایسه با `crypto.timingSafeEqual`.
- `/sync` در `setImmediate` و در پسزمینهٔ همان پروسه اجرا میشود؛ باید نود **persistent** بماند.
- `/sync-errors` هم پسزمینه است (`202` فوری) و با `startErrorResync()` از `errorResync.ts` اجرا میشود؛ قفلش با `isRunning()` مشترک است، پس با بروزرسانی کامل همزمان نمیشود.
- قفل دوطرفه است: تا وقتی `isResyncing()` درست است، `POST /sync` و `POST /sync-one` با `reason:'resync_running'` رد میشوند؛ و تا وقتی `isRunning()` درست است، `/sync-one` و `/sync-errors` با `reason:'sync_running'` رد میشوند.
- `/sync-one` **همگام (synchronous)** است و نتیجهٔ همان محصول را برمیگرداند؛ شناسه از `resolveProductId()` عبور میکند (رقم → `ID`، متن → `post_name`).

### ۶.۳ شکل آیتم سینک (خروجی `productRepo` / ورودی fetch)

```json
{
  "id": 123,
  "store_type": "basalam",
  "store_url": "",
  "product_id": "456789",
  "porsant": 15000,
  "porsant_type": "add",
  "store_name": "نام فروشگاه"
}
```

### ۶.۴ شکل نتیجهٔ fetch

```json
{
  "id": 123,
  "status": "ok",
  "variants": [
    { "regular": 250000, "sale": 230000, "stock": 4, "attrs": { "رنگ": "مشکی" } }
  ],
  "message": ""
}
```

| status | معنا | رفتار `applyService` |
|---|---|---|
| `ok` | داده معتبر | نوشتن/مقایسه با `wc/v3` |
| `not_found` | ۴۰۴ از فروشگاه | ناموجود + تاریخچه + حذف متا (خروج از چرخش) |
| `error` | خطای موقت/دائمی | لاگ خطا + **جلو بردن** `last_update` |
| `skipped` | (مهلت) | **بدون** تغییر `last_update`؛ موکول به سینک بعد |

`error_type` یکی از `transient` | `ratelimited` | `permanent` است.

### ۶.۵ آمار و پنجرهٔ سینک

- پنجره با `clock.currentWindowStart()` (نود) و `QB_Sync_Service::cycle_window_start()` (PHP برای نمایش) تعیین میشود: آخرین `00:00` یا `12:00` به وقت سایت. پنجره فقط برای **نمایش بازه** در پنل است؛ نگهبانی روی اجرا ندارد.
- **ملاک انتخاب = شروع همین اجرا (`runStart = nowMysql()`)، نه شروع پنجره.** هر اجرای سینکِ کامل، همهٔ محصولات قابلسینک را بررسی میکند. پس محصولِ دستیآپدیتشده از سینک کامل نمیافتد و اگر قیمت عوض نشده باشد فقط «بدون تغییر» ثبت میشود.
- `total` = محصولات قابلسینک قدیمیتر از `runStart` (`last_update < runStart`)، یعنی `countEligible(runStart)`. بنابراین مخرج نوار پیشرفت، `total` آرشیو و جمع کارتها با کار واقعی همین اجرا برابر است.
- **تعداد و زمان اجرا بهعهدهٔ زمانبند سرور (کرون) است**؛ هیچ نگهبان پنجرهای وجود ندارد. هر فراخوانی `/sync` (هر زمان که کرون بخواهد، مثلاً هر ۶ ساعت) یک سینک کامل جدید اجرا میکند؛ تنها قفل in-memory (`running`) جلوی اجرای همزمان را میگیرد.
- `incomplete` = محصولات منتشرشده با متای فروشگاه ولی بدون `product_id`؛ معادل `countTyped() - countEligible()` (چیپ «اتصال ناقص»).
- آمار بین chunkها **تجمعی** است، در شروع هر سینک **ریست** میشود، و پایان (حتی بدون کار) در `qb_sync_stats` نوشته میشود تا «صفر بودن این سینک» هم دیده شود.
- `finalize()` در پایان هر سینک کاملِ موفق، آرشیو `qb_last_completed_cycle` را بازنویسی میکند تا پنل همیشه آخرین اجرا را نشان دهد.

---

## ۷. منطق قیمت و فروشگاهها

### ۷.۱ پورسانت

```ts
final = max(0, base + porsant)   // add
final = max(0, base - porsant)   // sub
```

- `base <= 0` یا نامعتبر → `0`.
- پورسانت نامعتبر → `0`.
- اگر `regular === sale` → `sale = ''` (یعنی «تخفیف ندارد»).
- قیمتها به تومان؛ گرد کردن انجام نمیشود (همان رفتار قبلی).

### ۷.۲ باسلام

- `GET https://openapi.basalam.com/v1/products/{id}`
- هدرها: `Accept: application/json` و `prefer: ''`
- قیمتها **ریالی** هستند → تقسیم بر ۱۰.
- `regular`: اگر `primary_price` ست باشد همان، وگرنه `price`.
- `sale`: همیشه `price`.
- `stock`: اگر `inventory` ست باشد همان، وگرنه `stock`.
- اگر `variants` آرایهٔ غیرخالی باشد، به ازای هر واریانت `properties[].property.title` → `properties[].value.value` به `attrs` تبدیل میشود.
- `isSet()` عیناً معادل `isset()` در PHP است: فقط `undefined`/`null` را «ستنشده» میداند.

### ۷.۳ دیجیفای

- `GET {store_url}/backend/customer/product/s/{id}/`
- `store_url` trim و اسلشهای انتهایی حذف میشوند.
- قیمتها از قبل تومانیاند.
- `regular`: اگر `primary_cost` ست باشد همان، وگرنه `cost`.
- `sale`: همیشه `cost`. `stock`: `stock`.
- `attrs` از `option_values[].option.name` → `option_values[].value`.
- `store_url` خالی → خطای `permanent`.

### ۷.۴ پخش فهیم

- `GET https://pakhshefahim.ir/Product/Details/{id}` (HTML؛ API JSON ندارد).
- `store_url` لازم نیست؛ آدرس پایه ثابت است.
- قیمت‌ها از قبل تومانی‌اند و تخفیف ندارند.
- دادهٔ واریانت‌ها از متغیر JS `productVariants` داخل HTML خوانده می‌شود.
- `regular`: اگر `Price > 0` بود همان، وگرنه `fallbackProductPrice`.
- `sale`: برابر `regular` (بعد از پورسانت `normalizeSalePrice` آن را `''` می‌کند).
- `stock`: `(State !== false && Quantity > 0 && !productOutOfStock) ? Quantity : 0`.
- `attrs`: `{"رنگ": Color, "سایز": Size}`.
- ترکیب تکراری (رنگ، سایز): **اولین ردیف** (مثل `.find()` خود سایت).
- جزئیات کامل در بخش ۱۹.

### ۷.۵ سازیتو

- `GET {store_url}/api/v1/products/{id}` → `{ result: { product: { product_variants: [...] } } }`.
- `store_url` لازم است (دامنهٔ فروشگاه، مثل `https://poshak-shikmoon.ir`).
- فیلد شناسه، **آدرس کامل محصول** (یا slug / ID عددی) را میپذیرد؛ موقع ذخیره به `ID` عددی تبدیل و ذخیره میشود (`qb_resolve_sazito_product_id()` در PHP و `resolveSazitoId()` در نود). متاباکس هنگام انتخاب سازیتو راهنمای «آدرس کامل محصول را وارد کنید» نشان میدهد.
- قیمت‌ها از قبل تومانیاند.
- `regular`: اگر `raw_price > 0` بود همان، وگرنه `price`. `sale`: همیشه `price`.
- `stock`: اگر `enabled === false` → `0`؛ وگرنه اگر `is_stock_managed === true` → `stock_number`؛ وگرنه موجودی «نامحدود» = `UNMANAGED_STOCK` (۱۰۰۰).
- `attrs` از `product_variants[].product_attributes[].name/value` با **trim** روی نام و مقدار (نام‌ها فاصلهٔ اضافی دارند: `" رنگ"`, `"رنگ "`) و حذف جفت‌های خالی.
- محصول ناموجود/نامعتبر: سازیتو `HTTP 400` می‌دهد (نه ۴۰۴)؛ آداپتور آن را به `not_found` نگاشت می‌کند.
- `store_url` خالی → خطای `permanent`.
- جزئیات کامل در بخش ۲۰.

### ۷.۶ نگاشت خطا و retry

| وضعیت HTTP | نوع | retry |
|---|---|---|
| `404` | `not_found` | خیر |
| `429` | `ratelimited` | بله (+ `Retry-After`) |
| `403` | `ratelimited` | بله (+ `Retry-After`) |
| `5xx` | `transient` | بله |
| سایر `4xx` | `permanent` | خیر |
| JSON نامعتبر | `permanent` | خیر |
| بدنهٔ خالی | `transient` | بله |
| timeout / شبکه | `transient` | بله |

- حداکثر تلاش: `QB_FETCH_MAX_ATTEMPTS` (پیشفرض ۳).
- backoff نمایی: `base * 2^(attempt-1)` با سقف `QB_FETCH_MAX_DELAY_MS`، سپس jitter تصادفی ۰٫۸ تا ۱٫۲.
- اگر `Retry-After > 60s` باشد، همان درخواست ریتری نمیشود و به سینک بعد موکول میشود (نتیجه `error` با `error_type=ratelimited`).
- `processItem()` خطاها را میگیرد و همیشه نتیجهٔ ساختیافته برمیگرداند؛ فقط خطای غیرمنتظرهٔ سطح route باعث `500` میشود.

---

## ۸. رفتار نوشتن روی محصول (در `applyService.ts`، با `wc/v3`)

### مقایسه از دیتابیس (بدون REST)
- وضعیت فعلی محصول (نوع/قیمت/موجودی/`manage_stock`/واریانت‌ها و attributeها) از `productState.ts` و با `SELECT` خوانده می‌شود.
- بنابراین محصولی که تغییری نکرده، **هیچ درخواست REST** نمی‌خورد؛ REST فقط برای نوشتن واقعی (`PUT`/`POST`/`DELETE`) صدا زده می‌شود.
- اگر دادهٔ DB ناقص/غیرقابل‌تفسیر باشد (مثلاً attribute تاکسونومی حل‌نشدنی)، نتیجه «تغییرکرده» فرض می‌شود تا تغییر واقعی از دست نرود.
- محصولی که تغییر نکرده در «گزارش بروزرسانی» ردیفی ثبت نمی‌کند؛ فقط تغییرکرده‌ها (`info`)، حذف‌شده‌ها (`info`) و خطاها (`error`) لاگ می‌شوند. بازهم `last_update` جلو می‌رود تا چرخش درست بماند.

### محصول ساده
- `PUT /products/{id}` با `type: 'simple'`.
- اگر طبق snapshot دیتابیس محصول فعلی ساده است، `manage_stock` دارد و **قیمت اصلی/موجودی** یکی است → هیچ نوشتنی انجام نمی‌شود (`unchanged`).
- `regular_price`, `manage_stock:true`, `stock_quantity`, `stock_status` ست میشوند. **`sale_price` ارسال نمیشود** تا تخفیف ووکامرس پاک نشود.
- **`manage_stock` همیشه `true` میشود** (همان رفتار قبلی).

### محصول متغیر
- اگر حداقل یک واریانت `attrs` غیرخالی داشته باشد، مسیر متغیر انتخاب میشود.
- `variableMatches()` اگر تعداد فرزندان، امضای صفتها، **قیمت اصلی** و موجودی یکی باشد → بدون نوشتن (`unchanged`)؛ تخفیف در مقایسه نقشی ندارد. اگر **هر** فرزند `manage_stock = false` باشد یا attributeها از DB بازسازی نشوند → بازنویسی اجباری.
- در غیر این صورت: `PUT` با `type:'variable'` و `attributes` (نام + گزینه‌ها)، سپس **همهٔ واریانت‌های قبلی (شناسه‌ها از DB) حذف** و از نو ساخته می‌شوند.
- **کارایی:** هر واریانت یک درخواست REST جداگانه است؛ محصولی با ۳۰ واریانت می‌تواند ۱–۲ دقیقه طول بکشد. برای بهینه‌سازی از endpoint دسته‌ای (`/products/{id}/variations/batch`) می‌توان استفاده کرد.
- شناسهٔ واریانتها در هر تغییر عوض میشود؛ به آنها وابسته نشو.
- تبدیل متغیر → ساده، واریانتهای یتیم را حذف **نمیکند** (همان رفتار افزونهٔ قبلی).
- **تستشده:** `wc/v3` میتواند نوع محصول را عوض کند (simple→variable→simple با وضعیت 200).

### تخفیف ووکامرس (قانون جدید)
- سینک **هرگز تخفیف را از فروشگاه مبدأ آپدیت نمیکند**؛ فقط `regular_price` و موجودی از مبدأ میآیند.
- محصول ساده: `sale_price` و `sale_price_dates_from/to` در ووکامرس دستنخورده میمانند (کلید `sale_price` اصلاً در PUT ارسال نمیشود).
- محصول متغیر: چون واریانتها حذف و بازسازی میشوند، `sale_price` + دو تاریخ آنها از `productState` خوانده و هنگام `createVariation` به واریانت تازه منتقل میشوند (تطبیق بر اساس امضای صفتها؛ fallback ترتیب ایندکس وقتی صفتها حلنشدهاند). واریانت بدون تخفیف، بدون `sale_price` ساخته میشود.
- **نام فیلد و فرمت REST:** ووکامرس postmeta تاریخها را بهصورت Unix timestamp در `_sale_price_dates_from/to` ذخیره میکند، ولی `wc/v3` فیلدهای **`date_on_sale_from` / `date_on_sale_to`** را با رشتهٔ `YYYY-MM-DDTHH:mm:ss` به وقت سایت میخواهد. `saleDateToRest()` در `clock.ts` تبدیل میکند (آفست از `siteOffset()`؛ timestamp نامعقول نادیده گرفته میشود). ارسال `sale_price_dates_*` به REST بیاثر است و زمانبندی گم میشود.
- مبنا **پیشفرض ووکامرس** است (فیلد Sale price + تقویم آن)؛ متای سفارشی افزونههای شخص ثالث پوشش داده نمیشود (به‌جز دو پرچم شگفت‌انگیزها که پایین آمد).
- **پرچم‌ها و دستهٔ «شگفت‌انگیزها»:** روی هر واریانت، دو متای `special_offers` (صفحهٔ شگفت‌انگیزها) و `inslider_special_offers` (اسلایدر شگفت‌انگیزها) با مقدار `yes`، و متای `off_product_cat` (اسلاگ دستهٔ شگفت‌انگیز)، با همان قاعدهٔ تطبیق (امضای صفت‌ها، سپس ترتیب ایندکس) از واریانت قبلی منتقل می‌شوند (`meta_data`). واریانت تازه یا بدون تطبیق، بدون این متاها (خاموش/بدون دسته) ساخته می‌شود.

### محصول حذفشده (۴۰۴)
- محصول و (اگر متغیر باشد) همهٔ فرزندان: `outofstock` + `stock_quantity = 0` + `manage_stock = true`.
- یک ردیف در `qb_deleted_products_history` (حداکثر ۵۰).
- یک ردیف لاگ info.
- **همهٔ متاهای `qb_meta_keys()` حذف میشوند** → از چرخش خارج میشود.

### انتخاب chunk (در `productRepo.ts`)
- `post_type = product`، `post_status = publish`.
- `store_type IN (basalam, digify, pakhshefahim, sazito)` و `product_id != ''`.
- مرتبسازی: `COALESCE(_yf_qeymat_last_update,'') ASC` (قدیمیترین اول)، `LIMIT chunk_size`.
- پیشفرض chunk_size: `QB_SYNC_CHUNK_SIZE` (۵۰)، قابل override با بدنهٔ `/sync`.
- **فیلتر اجرا:** فقط محصولاتی انتخاب میشوند که `COALESCE(last_update,'') < runStart` باشد (‏`runStart` = شروع همین اجرا). پس هر اجرای سینکِ کامل همهٔ محصولات قابلسینک را بررسی میکند.
- **محصولات draft/private هرگز سینک نمیشوند.**
- محافظ حلقه: اگر یک chunk تکراری بدون پیشرفت برگردد، حلقه متوقف میشود.
- **محصول متصل ولی بدون `last_update`** ممکن است انتخاب شود؛ برای همین هنگام اتصال، متا با رشتهٔ خالی ساخته میشود.

### بازبررسی دستی محصولات با خطا (در `errorResync.ts`)
- **منبع فهرست:** `qb_last_completed_cycle['items']['errors']`.
- **تکی (`syncOneByIdentifier`)**: ورودی شناسه (ID یا slug) → `resolveProductId()` → `getItem()` → `processItem()` → `applyResult()`؛ نتیجهٔ همان محصول برگردانده میشود. اگر محصول دیگر متصل نباشد `missing` و اگر بروزرسانی کامل در جریان باشد `409`.
- **گروهی (`startErrorResync`)**: پسزمینه (`202` فوری)؛ حلقه روی همهٔ خطاها با concurrency موجود فیچ میکند و روی هر آیتم `applyResult()` میزند.
- نتیجهٔ هر دو مسیر در `qb_last_error_resync` نوشته میشود (`finished_at` برای تشخیص پایان در poller).
- **هماهنگی اعداد:** `aggregate.ts` (`applyManualResults()`) پس از هر بازبررسی دستی، همان محصول را از `items.errors` آرشیو حذف میکند، `counts.error` را کم و دستهٔ متناظر (`updated`/`unchanged`/`deleted`) را بیشتر میکند؛ همین کار را برای `qb_sync_stats` زنده هم انجام میدهد.
- **حالت `missing`:** محصول دیگر وصل نیست؛ در فهرست خطا میماند ولی پیامش روشن میشود. `skipped` هم `last_update` را جلو نمیبرد و در فهرست میماند (در `aggregate.ts` از خطاها حذف نمیشود).
- **استقلال از PHP:** هیچ پیمایش/حلقهای در مرورگر نیست؛ وردپرس فقط یک درخواست میفرستد و سرویس کار را انجام میدهد.

### قفل
- متغیر in-memory `running` در `cycleRunner.ts`. سینک همزمان → `409 { started:false, reason:'locked' }`.
- قفل بازبررسی گروهی متغیر `resyncing` در `errorResync.ts` است (`isResyncing()`).
- دو طرف یکدیگر را میبندند: اگر بروزرسانی کامل در جریان باشد، بازبررسی تکی/گروهی `409 { reason:'sync_running' }` میگیرد؛ اگر بازبررسی گروهی در جریان باشد، `POST /sync` و `/sync-one` `409 { reason:'resync_running' }` میگیرند.
- فقط در **همان پروسه** کار میکند؛ در حالت چند-پروسه/چند-سروره قفل واقعی نیست.
- نود برای زندهماندن پروسه، `unhandledRejection`/`uncaughtException` را میگیرد.

---

## ۹. پیکربندی

### ثابتهای `wp-config.php`

```php
define( 'QB_NODE_TOKEN', '<long-random-secret>' );
define( 'QB_NODE_API_URL', 'http://127.0.0.1:3100' ); // پیشفرض همین است
```

- اگر `QB_NODE_TOKEN` خالی باشد: `sync`/`tick` با `500` و پیام واضح رد میشود.
- `QB_NODE_API_URL` را میتوان به URL عمومی Passenger هم داد.

### متغیرهای `.env` نود

| متغیر | پیشفرض | توضیح |
|---|---|---|
| `QB_NODE_HOST` | `127.0.0.1` | فقط loopback |
| `QB_NODE_PORT` | `3100` | با `PORT` محیط (Passenger) override میشود |
| `QB_NODE_TOKEN` | — | باید با وردپرس یکی باشد |
| `QB_FETCH_CONCURRENCY` | `10` | حداقل ۱ |
| `QB_FETCH_TIMEOUT_MS` | `20000` | حداقل ۱۰۰۰ |
| `QB_FETCH_MAX_ATTEMPTS` | `3` | حداقل ۱ |
| `QB_FETCH_BASE_DELAY_MS` | `2000` | پایهٔ backoff |
| `QB_FETCH_MAX_DELAY_MS` | `30000` | سقف backoff |
| `QB_SYNC_CHUNK_SIZE` | `50` | اندازهٔ chunk |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `3306` | دیتابیس وردپرس |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` | — | کاربر MySQL (SELECT روی محصولات + نوشتن options/log) |
| `DB_PREFIX` | `wp_` | پیشوند جداول |
| `DB_POOL` | `4` | اندازهٔ pool |
| `WP_URL` | — | مثلاً `https://example.com` (بدون اسلش انتهایی) |
| `WP_GMT_OFFSET` | `0` | fallback آفست؛ در عمل از `wp_options` خوانده میشود |
| `WP_TIMEOUT_MS` | `15000` | تایماوت بررسی وردپرس در `/ready` |
| `WC_KEY` / `WC_SECRET` | — | کلیدهای WooCommerce REST با دسترسی `Read/Write` |
| `WC_TIMEOUT_MS` | `20000` | تایماوت درخواستهای `wc/v3` |
| `WC_PER_PAGE` | `100` | صفحهبندی واریانتها |

- `node/.env` و `node/node_modules/` و `node/dist/` در `.gitignore` هستند.
- `src/config.ts` مقدار `dotenv/config` را در import زمان لود میکند.

### HTTP و HTTPS
- روی **HTTPS** کلاینت WooCommerce از **Basic Auth** استفاده میکند.
- روی **HTTP** ووکامرس Basic را رد میکند؛ `oauth.ts` امضای **OAuth1** میسازد. سایت محلی `http://localhost/test` از همین مسیر کار میکند.

---

## ۱۰. دستورات توسعه (ویندوز/XAMPP)

```powershell
# پوشهٔ پروژه
cd C:\xampp\htdocs\test\wp-content\plugins\new_qymatgir

# بررسی سینتکس همهٔ PHPها
Get-ChildItem -Recurse -Filter *.php | ForEach-Object { php -l $_.FullName }

# بررسی سینتکس JS ادمین
node --check assets/admin.js

# نود
cd node
npm install
npm run build          # tsc → dist/
npm start              # node dist/index.js
npm run dev            # tsx watch src/index.ts
```


### تست بارگذاری واقعی وردپرس (بدون WP-CLI)

PowerShell برای اسکریپت چندخطی از here-string استفاده کن. **نکته:** رشتههای فارسی در here-string پاورشل خراب میشوند؛ برای متن فارسی از tool `edit` استفاده کن یا اسکریپت را با UTF-8 ذخیره کن.

```powershell
$code = @'
define('WP_USE_THEMES', false);
require 'C:/xampp/htdocs/test/wp-load.php';
echo 'sync=' . (class_exists('QB_Sync_Service') ? 'yes' : 'no') . PHP_EOL;
echo 'rest=' . (class_exists('QB_REST') ? 'yes' : 'no') . PHP_EOL;
echo 'node=' . (class_exists('QB_Node_Client') ? 'yes' : 'no') . PHP_EOL;
'@
php -r $code
```

> در این نصب `mysql.exe` در دسترس نیست؛ برای بررسی DB از `php -r` + `wp-load.php` + `$wpdb` استفاده کن، نه کلاینت mysql.

### تست نود

```powershell
Invoke-RestMethod "http://127.0.0.1:3100/health"
Invoke-RestMethod "http://127.0.0.1:3100/ready" | ConvertTo-Json -Depth 6
Invoke-RestMethod "http://127.0.0.1:3100/status"
```

### اجرای سینک دستی

```powershell
$h = @{ "X-QB-Token" = "<token>" }
Invoke-RestMethod -Method Post -Uri "http://localhost/test/wp-json/qeymat/v1/sync" -Headers $h | ConvertTo-Json -Depth 5
```

- در PowerShell `curl` alias است؛ حتماً `curl.exe` بنویس.
- اگر permalink ساده است: `http://localhost/test/?rest_route=/qeymat/v1/sync`.

---

## ۱۱. استقرار روی cPanel

1. `npm install && npm run build` (یا آپلود `dist/` + `npm install --omit=dev`).
2. `node/.env` را بساز: توکن مشترک + اطلاعات DB + `WP_URL` + کلیدهای WooCommerce (`Read/Write`).
3. نود را پایدار اجرا کن:
   - حالت مطلوب: پروسهٔ مستقل روی `127.0.0.1:3100`.
   - حالت Passenger: startup file = `dist/index.js`؛ `PORT` را پلتفرم میدهد. اگر پلتفرم bind روی همهٔ اینترفیسها لازم داشت، `QB_NODE_HOST` را متناسب کن؛ در هر حال **توکن الزامی است**. نود باید persistent بماند چون سینک در پسزمینهٔ همان پروسه ادامه مییابد.
4. Cron Job (هر ۱۲ ساعت، ساعت ۰ و ۱۲):

```
0 0,12 * * * curl -s -m 120 -k --resolve example.com:443:127.0.0.1 -X POST -H "X-QB-Token: <token>" "https://example.com/wp-json/qeymat/v1/sync" >/dev/null 2>&1
```

- `--resolve` برای دور زدن WAF/CDN و رسیدن مستقیم به همان سرور است و باعث `REMOTE_ADDR=127.0.0.1` میشود.
- `-k` برای گواهی است (چون به IP مستقیم وصل میشویم).
- توکن در آرگومان خط فرمان دیده میشود؛ در محیط اشتراکی این ریسک را در نظر بگیر (گزینهٔ بهتر: اسکریپت کرون با متغیر محیطی/فایل محافظتشده).
- کرون به **وردپرس** میزند نه مستقیم به نود، تا توکن نود در cron لو نرود.
- اجرای مکرر کرون طبق زمانبندی خودتان انجام میشود؛ هر فراخوانی یک سینک کامل جدید است (تا وقتی سینک قبلی در جریان نباشد). زمانبندی را روی کرون تنظیم کنید (مثلاً هر ۶ ساعت یا هر ۱۲ ساعت).

---

## ۱۲. رابط مدیریت

| صفحه | slug | دسترسی |
|---|---|---|
| محصولات قیمتگیر | `qb-products-list` (top-level، آیکن `dashicons-update`، position 55) | `manage_options` |
| محصولات حذفشده | `qb-deleted-products` | `manage_options` |
| محصولات با خطا | `qb-sync-errors` | `manage_options` |
| گزارش بروزرسانی | `qb-sync-log` | `manage_options` |

- دکمهٔ «زمانبند سرور» بالای لیست صفحهٔ اصلی یک مودال باز می‌کند: آدرس REST (`qeymat/v1/sync`)، دستور کامل کرون (هر ۱۲ ساعت: `0 0,12 * * *`) و (فقط روی لوکال) دستور اجرا در ترمینال، هرکدام با دکمهٔ کپی. توکن همیشه جای‌نگهدار `<TOKEN>` است و هرگز چاپ نمی‌شود.
- متاباکس: «تعیین قیمت با قیمتگیر» در ستون کنار ویرایش محصول.
- پخش فهیم تکبرند است: فیلد «نام فروشگاه» (`#qb_store_name_wrapper`) مخفی است و متای `_yf_qeymat_store_name` پیشفرض «پخش فهیم» میشود (`qb_default_store_name()` در `save_meta_box_data()` و `handle_get_price()`); سایر نوعها بدون تغییر.
- دکمهٔ متاباکس: «بروزرسانی قیمت» (`#qb_fetch_price_btn`) → `POST qeymat/v1/get-price` با nonce.
- رفتار پیام متاباکس (`assets/admin.js`): موفقیت/بدون تغییر → سبز و رفرش خودکار؛ محصول پیدا نشد (`status='deleted'` یا `still_linked=false`) → دقیقاً «پیدا نشد» به رنگ **قرمز** و **بدون رفرش** (`missing` و `error` هم بدون رفرش و قرمز).
- دکمههای دیگر: «حذف اتصال» (تکبهتک و bulk)، «پاک کردن تاریخچه»، «پاک کردن گزارش».
- AJAX actions: `qb_unlink_product`، `qb_clear_deleted_history`، `qb_clear_sync_log`، `qb_get_tick_stats`، **`qb_resync_product`** (تکی؛ `edit_products`)، **`qb_resync_errors`** (گروهی؛ `manage_options`) — nonce: `qb_ajax_nonce`.
- **دکمهٔ بروزرسانی دستی کامل حذف شده است.** بروزرسانی کامل فقط از REST/زمانبند سرور اجرا میشود؛ اما در صفحهٔ «محصولات با خطا» بازبررسی **تکی/گروهی** همان محصولها وجود دارد.
- باکس بالای لیست (`.qb-tick-stats` → `.qb-panel`) = **آخرین بروزرسانی کامل** (آرشیو `qb_last_completed_cycle`):
  - سربرگ: «آخرین بروزرسانی کامل» + بازهٔ ۱۲ ساعته، و پیل «آخرین بروزرسانی» (از بیشترین `_yf_qeymat_last_update` با کش کوتاه `qb_last_update_ts`؛ تبدیل «بهوقت سایت» با `qb_mysql_to_timestamp()` انجام میشود تا آفست دوباره اعمال نشود).
  - کارتمتریکها (`.qb-metrics`/`.qb-metric`): بروزرسانی، بدون تغییر، حذفشده، خطا. کارت «حذفشده» به `qb-deleted-products` و کارت «خطا» به `qb-sync-errors` لینک است (`.qb-metric--link`).
  - اگر `running=true` باشد، باکس بالا فقط نوار پیشرفت زنده (`.qb-live-strip`) را نشان می‌دهد (پنل `qb-panel--running`) و کارت‌ها/پیل‌های آرشیو پنهان می‌شوند.
  - چیپ `.qb-chip--warn` فقط برای «اتصال ناقص» (محصول با متای فروشگاه ولی بدون `product_id`) وقتی بزرگتر از صفر باشد.
  - هشدار قرمز «این بروزرسانی هنوز کامل نشده...» اگر دو ساعت از شروع پنجرهٔ جاری گذشته و بروزرسانی کامل نشده باشد.
  - اگر آرشیو نبود ولی بروزرسانی جاری وجود داشت → پنل زندهٔ جاری (`.qb-panel--live`)؛ اگر هیچکدام نبود → حالت خالی «هنوز اجرا نشده» + تعداد محصولات متصل.
- صفحهٔ «محصولات با خطا» (`qb-sync-errors`, `render_sync_errors_page`): ابتدا باکس آمار (`render_tick_stats()`)، بعد جدول (`id="qb_errors_table"`) با ردیفهای `qb_last_completed_cycle['items']['errors']` (نام محصول + پیام خطا + فروشگاه از `get_post_meta`). هر ردیف دکمهٔ «بروزرسانی» (`.qb-resync-btn` با `data-identifier`) و ستون وضعیت (`.qb-resync-status`) دارد؛ `identifier` = ID عددی محصول (فرستادن slug کار نمیکند، چون `sanitize_text_field` در `ajax_resync_product()` دنبالههای `%XX` اسلاگ فارسی را حذف میکند). بالای جدول دکمهٔ «بروزرسانی همهٔ این محصولها» (`#qb_resync_errors_btn`). فیلد مخفی `#qb_resync_baseline` مقدار `qb_last_error_resync.finished_at` را در زمان رندر نگه میدارد؛ poller با تغییر آن، صفحه را یک بار reload میکند. باکس خلاصهٔ «آخرین بازبررسی دستی خطاها» حذف شده است.
- همهٔ تاریخ‌های نمایشی **شمسی** هستند (قالب `Y/m/d H:i`، ارقام لاتین) با helper `qb_datetime_shamsi()`؛ در HTML داخل `<bdi dir="ltr">` قرار می‌گیرند تا جهت‌بی‌بی خراب نشود. تاریخ‌های ذخیره‌شده در DB **میلادی** می‌مانند (اسکیمای داده دست‌نخورده).
- `qb_get_tick_stats` فقط optionها و کش کوتاه را میخواند و `{ inner, running, window_start, resync:{finished_at} }` برمیگرداند. رندر HTML سمت PHP است.
- `assets/admin.js` هر `qb_admin.stats_poll` میلیثانیه (پیشفرض `15000`، فیلتر `qb_stats_poll_interval`، حداقل `5000`) آمار را با AJAX تازه میکند؛ در تب مخفی متوقف و با بازگشت تب فوری تازه میشود؛ بعد از ۳ خطا هر ۶۰ ثانیه تلاش میکند. اگر `resync.finished_at` تغییر کند **و** `#qb_errors_table` در صفحه باشد، یک بار reload میکند.
- استایل: `.qb-panel` (`.qb-panel--archive|--live|--empty|--resync`), `.qb-pill` (`.qb-pill--ok|info|warn|err|muted|done|live`), `.qb-metrics`, `.qb-metric--ok|info|warn|err|muted`, `.qb-metric--link`, `.qb-live-strip`, `.qb-progress`, `.qb-chip`, `.qb-store-type`, `.qb-resync-toolbar`, `.qb-resync-msg`, `.qb-resync-status`, `.qb-status--ok|warn|err|muted`, `.qb-error-message`, `.qb-resync-notice` در `assets/admin.css`.

### نکتهٔ مهم enqueue
`add_menu_page()` هوک زیرمنو را با `sanitize_title($menu_title)` میسازد. چون عنوان منو فارسی است («لیست قیمتگیر»)، هوک واقعی با `qb-products-list_page_*` یکی نیست. بنابراین `enqueue_scripts()` بهجای `$hook`، برای صفحههای افزونه از `$_GET['page']` استفاده میکند و برای ویرایش محصول از `$hook`:

```php
$is_product_edit = ( 'post.php' === $hook || 'post-new.php' === $hook ) && isset( $post->post_type ) && 'product' === $post->post_type;
$page           = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
$is_plugin_page = in_array( $page, array( 'qb-products-list', 'qb-deleted-products', 'qb-sync-errors', 'qb-sync-log' ), true );
```

این را به `$hook` برنگردان؛ همان باگ «دکمهٔ پاک کردن لاگ کار نمیکند» را برمیگرداند.

---

## ۱۳. سبک کدنویسی

### PHP
- 4 spaces/تبهای وردپرسی، آکولاد همان خط، `if ( ! ... )` با فاصله.
- همهٔ خروجیها escape شوند (`esc_html`, `esc_attr`, `esc_url`).
- ورودیها: `sanitize_text_field( wp_unslash( ... ) )`، اعداد با `absint`/`floatval`.
- هر کلاس در فایل `class-qb-*.php` و با prefix `QB_`.
- توابع عمومی جدید در `qeymat-begir.php` با prefix `qb_`.
- سازگاری PHP 7.4: از syntax جدیدتر (enum، readonly، named args) استفاده نکن.
- PHP نباید نویسندهٔ محصول باشد؛ تنها نوشتنهای مجاز: متادیتای اتصال، حذف متا، و `QB_Log`.

### TypeScript
- `strict: true`، CommonJS، target ES2020.
- وابستگیها: `express`, `dotenv`, `mysql2`. کتابخانهٔ سنگین جدید اضافه نکن.
- خطاها را با `MarketplaceError`/`WooError` و نوع مشخص پرتاب کن، نه `throw new Error` خام.
- نتیجهٔ هر آیتم باید همیشه `id` داشته باشد.
- از `any` فقط در مرز JSON خارجی استفاده کن.
- همهٔ کوئریهای DB پارامتری (`?`) باشند؛ هیچ رشتهٔ کاربری مستقیم در SQL نرود.

### زبان
- پیامهای کاربر/لاگ فارسیاند. اصطلاحات فنی را انگلیسی نگه دار.
- پاسخها/پیامها کوتاه باشند (قاعدهٔ ۱۱).
- متنهای UI فعلاً hardcode هستند؛ اگر i18n اضافه کردی، text domain = `qeymat-begir`.

#### واژهنامهٔ رابط کاربری
- بهروزرسانی/همگامسازی/سینک → **بروزرسانی خودکار** (در متن کاربر) و **بروزرسانی** (در جاهای کوتاه).
- سرویس Node orchestrator → **سرویس بروزرسانی** (اصطلاح فنی «نود» فقط در کد/کامنت میماند).
- کرون → **زمانبند سرور**.
- متای ناقص → **اتصال ناقص**.
- آیدی → **شناسهٔ محصول**.
- لاگ همگامسازی → **گزارش بروزرسانی**.
- محصولات خطادار → **محصولات با خطا**.
- دیتا/Variants → **اطلاعات/گزینههای محصول**.
- نام فروشگاه‌ها عیناً **«با سلام»**، **«دیجی فای»**، **«پخش فهیم»** و **«سازیتو»** نوشته می‌شود.
- «بهروزرسانی» (با نیمفاصله) درست نیست؛ همیشه **بروزرسانی** بنویس.

---

## ۱۴. دامها و نکات غیرشهودی

1. **هوک منوی فارسی** — بالا توضیح داده شد؛ برای صفحههای افزونه از `$_GET['page']` استفاده کن.
2. **Apache ممکن است هدر `Authorization` را حذف کند** — برای همین هم `X-QB-Token` پشتیبانی میشود. در `.htaccess` سایت، `E=HTTP_AUTHORIZATION` تنظیم شده است.
3. **`hash_equals` / `timingSafeEqual`** برای مقایسهٔ توکن؛ مقایسهٔ ساده با `===` ننویس.
4. **`last_update` رشتهٔ خالی** = قدیمیترین. اگر هنگام اتصال ساخته نشود، ممکن است محصول هرگز انتخاب نشود.
5. **خطا هم کرسر را جلو میبرد.** این عمدی است تا یک محصول خراب کل سینک را نخواباند؛ محصول در پنجرهٔ بعدی دوباره تلاش میشود.
6. **`skipped` کرسر را جلو نمیبرد** تا در سینک بعد اول از همه انتخاب شود.
7. **ملاک انتخاب = شروع همین اجرا** (`countEligible(runStart)`)، نه شروع پنجره. پس هر اجرای سینکِ کامل همهٔ محصولات قابلسینک را بررسی میکند. تفاوت جزئی `total` با جمع کارتها فقط وقتی ممکن است که محصولی *وسط* همین اجرا از مسیر دیگری (متاباکس) تازه شود و از chunkهای بعدی بیفتد؛ آنوقت جمع کارتها یکی-دو تا کمتر از `total` میشود. محصول گم نمیشود — فقط در همان اجرا دوباره سینک نشده.
8. **فقط `publish`** سینک میشود.
9. **محصول ساده همیشه `manage_stock = true` میشود** — تنظیمات موجودی فروشگاه را override میکند.
10. **متغیر → ساده** واریانتهای یتیم را باقی میگذارد (سازگاری با نسخهٔ قبل).
11. **هر تغییر در متغیر، همهٔ variation IDها را عوض میکند.**
12. **مقایسهٔ قیمت با تلورانس `0.0001`** انجام میشود؛ مقایسهٔ رشتهای ننویس.
13. **`sale === regular` یعنی `sale = ''`**، نه صفر.
14. **باسلام ریالی است** (÷۱۰)؛ دیجیفای تومانی. این را جابهجا نکن.
15. **`prefer: ''`** برای باسلام عمدی است؛ حذفش نکن.
16. **قفل سینک in-memory است** (`running`)، نه transient/DB. در محیط چند-پروسه کار نمیکند؛ برای تک-پروسه (حالت پیشنهادی) کافی است.
17. **لاگ جدول جداگانه دارد** و پاککردنش روی تاریخچهٔ حذف اثر ندارد (و برعکس).
18. **`qb_sync_stats` و `qb_last_completed_cycle` autoload=false** هستند؛ با `get_option` معمولی خوانده میشوند.
19. **`get-price` با JSON body** صدا زده میشود؛ `get_param` وردپرس JSON را پارس میکند.
20. **پارامتر `token` در querystring** یک fallback است؛ اگر جایی توکن در URL گذاشتی، در access log لو میرود.
21. **Node روی `0.0.0.0` گوش نده** مگر در Passenger که پلتفرم مجبور کند؛ در آن حالت توکن تنها لایهٔ حفاظتی است.
22. **`dist/` در gitignore است** ولی برای deploy لازم است؛ build را فراموش نکن.
23. **لاگ رشد بیپایان دارد**؛ پاکسازی دستی است. اگر retention خواستی، یک آستانه/job اضافه کن.
24. **پنجرهٔ چرخه به timezone وردپرس وابسته است**؛ آفست از `wp_options` (`gmt_offset`/`timezone_string`) خوانده میشود و کرون سرور باید همتراز باشد. تغییر timezone بدون تغییر کرون، مرز پنجره را جابهجا میکند.
25. **پیل «در حال بروزرسانی» از `qb_sync_stats.running`** میآید؛ اگر سرویس با کرش بمیرد، مقدار ممکن است تا بروزرسانی بعدی `true` بماند.
26. **AJAX آمار فقط میخواند**؛ هیچ بروزرسانیای از مرورگر اجرا نمیشود و رمز سرویس هرگز به مرورگر نمیرسد.
27. **poller را روی همهٔ صفحات اجرا نکن**؛ فقط اگر `#qb_tick_stats` در صفحه باشد.
28. **نود به DB وصل میشود و روی `wp_options` مینویسد** — serialize/unserialize وردپرس در `php.ts` دستی پیاده شده؛ ساختار optionها را عوض نکن مگر `php.ts` را هم بهروز کنی.
29. **OAuth1 فقط برای HTTP لازم است**؛ روی HTTPS مسیر Basic انتخاب میشود. تغییر `WP_URL` از http به https مسیر auth را عوض میکند.
30. **`finalize()` آرشیو `qb_last_completed_cycle` را در پایان هر سینک کاملِ موفق بازنویسی میکند**؛ اگر سینک در میانهٔ راه بمیرد، آرشیو دستنخورده میماند و اجرای بعدی کرون از نو تلاش میکند تا یک بار کامل و موفق تمام شود.
31. **بازبررسی دستی خطاها اعداد را تغییر میدهد**: `aggregate.ts` آرشیو `qb_last_completed_cycle` و آمار زنده `qb_sync_stats` را هماهنگ میکند؛ منبع فهرست همچنان `qb_last_completed_cycle['items']['errors']` است.
32. **مقایسه از دیتابیس است، نه REST:** نوع محصول از ترم `product_type` خوانده می‌شود (نه از وجود فرزند؛ محصول سادهٔ ۱۸۷۰ یک variation یتیم دارد). قیمت/موجودی از `_regular_price`/`_sale_price`/`_stock`/`_manage_stock` و واریانت‌ها از `post_parent` + `_product_attributes` + متای `attribute_*`. اگر attribute تاکسونومی (`pa_*`) حل نشود، بازنویسی انجام می‌شود.

---

## ۱۵. وضعیت فعلی و تغییرات انجامشده

### انجامشده و تأییدشده
- بازنویسی کامل معماری نسخهٔ ۲: **Node orchestrator** (خواندن DB + fetch + نوشتن با `wc/v3` + آمار) و **وردپرس نازک** (تریگر + نمایش).
- ماژولهای نود: `php.ts`, `db.ts`, `clock.ts`, `store.ts`, `productRepo.ts`, `wooClient.ts` (+ `oauth.ts`), `applyService.ts`, `stats.ts`, `cycleRunner.ts`, `ready.ts`؛ بازنویسی `config.ts`, `app.ts`, `index.ts`.
- اضافه شدن `mysql2`؛ `npm run build` موفق.
- PHP: بازنویسی `class-qb-rest.php` (`/sync` + alias `/tick` + فوروارد `get-price`)، بازنویسی `class-qb-node-client.php` (`trigger_sync`/`sync_single`)، کوچککردن `class-qb-sync-service.php` به helper، حذف `class-qb-apply-service.php` و require آن.
- بازنویسی `render_tick_stats_inner()` برای خواندن از `qb_sync_stats` + بازطراحی CSS پنل/فیلمتر/پیل/نوار پیشرفت.
- بازطراحی پنل آمار: باکس بالا = آرشیو «آخرین سینک کامل» با کارت‌های لینک‌دار و نوار زندهٔ فقط‌هنگام‌اجرا؛ حذف پیل «در انتظار سینک بعدی»، مقدار «دسته‌ها»، چیپ «پردازش‌شده» و لیست بازشدنی «محصولات به‌روزرسانی‌شده».
- افزودن صفحهٔ «محصولات با خطا» (`qb-sync-errors`) با نام محصول/فروشگاه/پیام خطا؛ غنی‌سازی فروشگاه از متای محصول در PHP.
- افزودن helper تاریخ شمسی `qb_datetime_shamsi()`/`qb_gregorian_to_jalali()` در `qeymat-begir.php` و اعمال آن روی متاباکس، ستون «آخرین آپدیت»، جدول‌های حذف‌شده/لاگ و پنل آمار (با `<bdi dir="ltr">`).
- `/ready` سبز: توکن، DB (`prefix=wp_`)، WordPress (`http://localhost/test`)، WooCommerce.
- تست fetch واقعی باسلام (`/fetch-single` روی id 1870 → `ok`).
- تست نوشتن ساده: محصول 1870 → `unchanged` صحیح + جلو رفتن `last_update`.
- تست نوشتن متغیر: محصول 36 → `updated` (۵ واریانت با صفت «سایز»، قیمت و موجودی درست)، و اجرای دوم → `unchanged` با همان variation IDها.
- تست تریگر کامل وردپرس: `POST /wp-json/qeymat/v1/sync` → `200 { started:true }` و نوشته شدن `qb_sync_stats` (running=true، total=277، incomplete=1، اعداد صفر).
- `php -l` همهٔ PHPها و `node --check assets/admin.js` سالم.
- افزودن بازبررسی تکی/گروهی «محصولات با خطا»: روتهای نود `/sync-one` و `/sync-errors`، ماژولهای `errorResync.ts` و `aggregate.ts`، متدهای `sync_one()`/`sync_errors()` در کلاینت PHP، AJAXهای `qb_resync_product`/`qb_resync_errors`، صفحهٔ «محصولات با خطا» (باکس آمار + دکمهٔ تکی + دکمهٔ گروهی + باکس «آخرین بازبررسی») و reload خودکار پس از پایان گروهی.
- تست واقعی: `/sync-one` با ID و با slug و `/sync-errors` روی ۴ خطای باقیمانده → همه `unchanged` و `counts.error` از ۴ به ۰ و `unchanged` به ۲۵۴ رسید؛ `qb_last_error_resync` نوشته شد.
- انسانینویسی متنهای کاربر (PHP/JS/نود) طبق واژهنامهٔ بخش ۱۳ و بازنویسی `README.md`/`AGENTS.md`.
- افزودن کارت «بدون تغییر» به کارت «آخرین بازبررسی دستی خطاها» و حذف پیل «N مورد بررسی شد» (همظاهری با باکس بالا).
- تغییر ملاک انتخاب سینکِ کامل از «شروع پنجره» به **«شروع همین اجرا» (`runStart`)** تا محصول دستیآپدیتشده در سینک کامل بعدی هم بررسی شود.
- (تاریخی) افزودن نگهبان پنجره با option `qb_sync_window`: هر پنجرهٔ ۱۲ساعته فقط یک پاس کامل. **این نگهبان بعداً به درخواست کاربر حذف شد** تا زمانبندی کلاً بهعهدهٔ کرون باشد (هر فراخوانی `/sync` یک سینک کامل جدید).
- بهروزرسانی `README.md` و همین `AGENTS.md`.
- تأییدها: `npm run build` ✅ · `php -l` همهٔ PHPها ✅ · `node --check assets/admin.js` ✅ · رندر واقعی صفحهٔ خطا (`resync_panel=yes`, `unchanged_card=yes`, `no_total_pill=yes`, `no_resync_badges=yes`) ✅ · تست نگهبان با option موقت `qb_sync_window` → `{started:false, reason:'window_done'}` (سپس option پاک و وضعیت اولیه برگردانده شد) ✅.

- صفحه‌بندی صفحهٔ «گزارش بروزرسانی»: `count_logs()` و `get_logs($limit,$offset)` در `QB_Log`، صفحه‌بندی استاندارد وردپرس با `paginate_links` (۵۰ ردیف، فیلتر `qb_log_per_page`). تست رندر: ۵۶۸ ردیف، لینک `paged=2`، و clamp برای `paged=999/-5/abc` ✅.
- حالت «در حال اجرا»: باکس بالا فقط نوار پیشرفت (پنل `qb-panel--running`) را نشان می‌دهد و کارت‌ها/پیل‌های آرشیو پنهان می‌شوند. تست رندر با `running=true`: `running_panel=yes`, `no_metrics=yes`, `no_archive=yes`, `no_badges=yes` ✅.
- اصلاح نمایش زمان «آخرین بروزرسانی»: تبدیل «بهوقت سایت» با helper جدید `qb_mysql_to_timestamp()` (بهجای `mysql2date('U')`) در `last_update_timestamp()` و `render_sync_alert()`؛ آفست سایت دیگر دو بار اعمال نمیشود (قبلاً `07:41` بهجای `04:11`).
- حذف پیل خلاصهٔ «N محصول · اتمام …» از باکس آرشیو «آخرین بروزرسانی کامل».
- حذف باکس خلاصهٔ «آخرین بازبررسی دستی خطاها» از صفحهٔ «محصولات با خطا»؛ فیلد مخفی `#qb_resync_baseline` و reload خودکار باقی ماندند.
- اصلاح شناسهٔ دکمهٔ «بروزرسانی» ردیفی: ارسال **ID عددی** محصول بهجای `post_name` (slug)؛ چون `sanitize_text_field` دنبالههای `%XX` اسلاگ فارسی را حذف میکرد و بازبررسی تکی با `product_not_found` شکست میخورد. بازبررسی گروهی از قبل با ID کار میکرد.
- تأییدها: `php -l` ✅ · تست رندر: `data-identifier` عددی، حذف باکس `qb-panel--resync`، و پیل «آخرین بروزرسانی» با ساعت درست (`04:11` بهجای `07:41`).
- **حذف کامل نگهبان پنجره (`window_done`/`qb_sync_window`)**: از `cycleRunner.ts` (بلوک مقایسه + نوشتن در پایان)، `stats.ts` (ثابت `WINDOW_OPTION` و شرط «یکبار در هر پنجره» در `finalize()`)، و `app.ts` (حالت ویژهٔ `200`). حالا هر `/sync` یک سینک کامل جدید است و فقط قفل in-memory جلوی همزمانی را میگیرد؛ `finalize()` آرشیو را در پایان هر سینک موفق بازنویسی میکند. option یتیم `qb_sync_window` از DB پاک شد.
- تأییدها: `npm run build` ✅ · جستوجوی `window_done`/`qb_sync_window` در `node/src` و `node/dist` = صفر ✅ · کلید حذفشده از DB ✅ · ریاستارت سرویس نود و `/health` ✅.
- **مقایسهٔ قیمت/موجودی از دیتابیس (بدون REST):** ماژول جدید `node/src/productState.ts` (`readProductSnapshot`) نوع/قیمت/موجودی/`manage_stock`/واریانت‌ها و attributeها را با `SELECT` می‌خواند؛ `applyService` دیگر `GET /products` و `GET /variations` نمی‌زند و REST فقط برای نوشتن است. نتیجه: محصول بدون تغییر صفر درخواست REST.
- تأییدها: `npm run build` ✅ · تست snapshot روی محصول ۱۸۷۰ (ساده) و ۳۶/۱۶ (متغیر، شامل attribute تاکسونومی) مطابق REST ✅ · `variableMatches` برای دادهٔ یکسان `true` و برای تغییر قیمت/موجودی `false` ✅ · `getProduct`/`getVariations` دیگر در مسیر سینک صدا زده نمی‌شوند ✅.
- **بدون لاگ برای محصول بدون تغییر:** در `applyService` برای «بدون تغییر» دیگر ردیفی در `qb_sync_log` ثبت نمی‌شود؛ فقط تغییرکرده‌ها/حذف‌شده‌ها/خطاها لاگ می‌شوند. آمار و شمارش `unchanged` دست‌نخورده است.
- تأییدها: `npm run build` ✅ · تست زنده: «بدون تغییر» → ۰ ردیف لاگ، «تغییرکرده» → ۱ ردیف ✅ · ریاستارت سرویس و `/health` ✅.

- **افزودن منبع «پخش فهیم» (`pakhshefahim`)**: آداپتور `node/src/marketplaces/pakhshefahim.ts` (اسکرپ HTML صفحهٔ `/Product/Details/{id}` و استخراج `productVariants`/`fallbackProductPrice`/`productOutOfStock`)، `requestText()` در `http.ts`، ثبت در `index.ts`، افزودن به وایت‌لیست‌های `productRepo.ts` (۴ جا) و PHP (`qeymat-begir.php`، `class-qb-admin.php`، `class-qb-list-table.php`، `class-qb-sync-service.php`)، گزینهٔ متاباکس «پخش فهیم» و راهنمای فیلد شناسه. تخفیف ایمپورت نمی‌شود (`sale = regular`).
- **افزودن منبع «سازیتو» (`sazito`)**: آداپتور `node/src/marketplaces/sazito.ts` (API JSON عمومی `GET {store_url}/api/v1/products/{id}` و نگاشت آن به `RawVariant`)، ثبت در `index.ts`، افزودن به وایت‌لیست‌های `productRepo.ts` (۴ جا) و PHP (`qeymat-begir.php`، `class-qb-admin.php`، `class-qb-list-table.php`، `class-qb-sync-service.php`)، گزینهٔ متاباکس «سازیتو» و بازکردن کادر «آدرس سایت» برای آن (`class-qb-admin.php` + `assets/admin.js`). موجودی نامحدود (`is_stock_managed=false`) → `1000`. حذف راهنمای عمومی فیلد شناسه؛ سپس راهنمای مخصوص سازیتو («آدرس کامل محصول را وارد کنید») و تبدیل آدرس کامل/slug به ID عددی هنگام ذخیره و در نود اضافه شد (بخش ۲۰.۵).
- **حفظ تخفیف ووکامرس موقع بروزرسانی:** `sale_price` از PUT محصول ساده حذف شد؛ تخفیف واریانت هنگام بازسازی با نام فیلدها و فرمت درست REST (`date_on_sale_from/to` + تبدیل timestamp با `saleDateToRest()`) منتقل میشود؛ مقایسهٔ تغییر فقط price/stock است (بخش ۸).
- **حفظ پرچم‌های «شگفت‌انگیزها» در بازسازی واریانت‌ها:** دو متای `special_offers` و `inslider_special_offers` از واریانت قبلی به واریانت تازه منتقل می‌شوند؛ تطبیق با امضای صفت‌ها و در صورت نبود مقدار صفت با ترتیب ایندکس؛ واریانت جدید خاموش می‌ماند. تأییدها: `npm run build` ✅ · تست Offline با snapshot واقعی (۳۲۳۲، ۳۶، ۲۵۸۳) ✅
- **حفظ دستهٔ «شگفت‌انگیزها» (`off_product_cat`) در بازسازی واریانت‌ها:** مقدار متای `off_product_cat` (اسلاگ ترم دسته) هم مثل پرچم‌ها از واریانت قبلی به واریانت تازه منتقل می‌شود (همان تطبیق امضای صفت/ترتیب ایندکس)؛ واریانت جدید بدون دسته ساخته می‌شود. منبع UI این فیلدها `wp-content/themes/newkala/includes/special-offers-functions.php` است (ذخیرهٔ سطح محصول فقط در wp-admin اجرا می‌شود، پس سینک سطح محصول را دست نمی‌زند). تأییدها: `npm run build` ✅ · تست Offline (۳۲۳۲/۳۱۶۷/۲۵۸۳) ✅ · تست زنده روی محصول ۳۶ (بازسازی → حفظ هر دو چک‌باکس + دسته روی واریانت‌های سایز ۴۰/۴۱/۴۳ و خالی‌بودن بقیه) ✅
- تأییدها: `npm run build` ✅ · `php -l` همهٔ PHPها ✅ · `node --check assets/admin.js` ✅ · تست زندهٔ آداپتور روی `21132`/`20099`/`3004`/`16003`/`5004` مطابق انتظار ✅.

### تستنشده / تأییدنشده
- پایانِ کامل یک سینک گروهی ۲۷۷تایی و نوشتن آرشیو `qb_last_completed_cycle` و پیل «سینک کامل شد».
- اجرای واقعی کرون روی cPanel و `--resolve`.
- رفتار روی PHP/MySQL نسخهٔ production.
- بار همزمان ۶۰۰ محصول و رفتار تحت فشار.
- اجرای واقعی AJAX در مرورگر (nonce/capability) و حرکت نوار پیشرفت.
- عملکرد OAuth1 روی هاست production (در محلی تأیید شد).

---

## ۱۶. کارهای پیشنهادی بعدی (اولویتدار)

1. **بازبررسی زمانبندیشدهٔ خطاها** اگر لازم شد (الان فقط دستی از صفحهٔ «محصولات با خطا» اجرا میشود).
2. **Retention لاگ**: حذف ردیفهای قدیمیتر از N روز یا سقف تعداد.
3. **پوشش محصولات draft/private** اگر کسبوکار نیاز دارد (با احتیاط).
4. **تست خودکار**: چند تست ساده برای `priceCalculator`، `php.ts` (serialize)، و `applyService` با mock.
5. **قفل مقاومتر** اگر دامنه چند-پروسه/چند-سروره شد (قفل DB با `add_option` اتمی یا جدول قفل).
6. **i18n**: جایگزینی رشتههای hardcode با `__()`/`esc_html__()`.
7. **حذف fallback پارامتر `token`** اگر هیچ مصرفکنندهای ندارد.
8. **پاکسازی optionهای قدیمی** (`qb_tick_cycle`, `qb_last_tick_summary`) از نصبهای مهاجرتشده.
9. **مستندسازی دقیقتر Passenger** بر اساس هاست واقعی کاربر.
10. **بهینه‌سازی محصولات متغیر:** بازسازی واریانت‌ها الان یک درخواست به ازای هر واریانت است؛ برای محصولات با واریانت زیاد از `/products/{id}/variations/batch` استفاده کن.

---

## ۱۷. عیبیابی سریع

| نشانه | علت محتمل | کار |
|---|---|---|
| `404` روی `wp-json` | افزونه فعال نیست / permalink ساده | `?rest_route=/qeymat/v1/sync` را امتحان کن |
| `403 توکن نامعتبر` | `X-QB-Token` با `wp-config.php` یکی نیست | توکن را در سه جا sync کن |
| `500 QB_NODE_TOKEN ...` | ثابت تعریف نشده | `wp-config.php` را اصلاح کن |
| «ارتباط با سرویس نود برقرار نشد» | نود بالا نیست / پورت اشغال / آدرس غلط | `/health` و `QB_NODE_API_URL` |
| `/ready` روی db قرمز | `DB_*` غلط یا دسترسی کاربر MySQL ناکافی | `.env` و دسترسی DB را چک کن |
| `/ready` روی woocommerce قرمز | `WP_URL`/`WC_KEY`/`WC_SECRET` غلط یا scope اشتباه | کلید Read/Write بساز |
| بروزرسانی همیشه `409 locked` | بروزرسانی قبلی در همان پروسه در حال اجراست | چند دقیقه صبر یا `/status` را ببین |
| قیمت بروز نمیشود | گزارش را ببین؛ ممکن است محصول draft باشد یا اتصال ناقص | صفحهٔ «گزارش بروزرسانی» |
| محصولی از لیست غیب شد | ۴۰۴ از فروشگاه | صفحهٔ «محصولات حذفشده» |
| دکمهٔ پاک کردن گزارش کار نمیکند | JS روی صفحه لود نشده | بررسی `$_GET['page']` در `enqueue_scripts` |
| آمار بالای لیست نیست | هنوز بروزرسانیای ثبت نشده | حالت خالی پیام میدهد؛ با یک بروزرسانی واقعی پر میشود. poller/`qb_get_tick_stats` را چک کن |
| قیمت ۱۰ برابر/یکدهم است | تبدیل ریال/تومان | آداپتور باسلام (÷۱۰) را چک کن |
| variation IDها عوض شدهاند | بازنویسی محصول متغیر | رفتار عمدی؛ به ID وابسته نشو |
| نوشتن محصول با `401` از `wc/v3` شکست میخورد | auth اشتباه | روی HTTPS Basic، روی HTTP OAuth1؛ کلید/secret را چک کن |
| دکمهٔ بروزرسانی تکی خطا میزند | بروزرسانی کامل در جریان است یا محصول پیدا نشد | چند دقیقه صبر؛ وضعیت محصول/فروشگاه را بررسی کن |
| `404` روی `/Product/Details/{id}` | شناسه غلط یا محصول حذف‌شده | شناسه را از `sitemap.xml` بگیر |
| «اطلاعات محصول از پخش فهیم دریافت نشد» | تغییر ساختار HTML سایت | parser آداپتور `pakhshefahim.ts` را به‌روز کن |

---

## ۱۸. چکلیست تغییر امن

قبل از تحویل هر تغییر:

- [ ] `php -l` روی همهٔ فایلهای PHP.
- [ ] `node --check assets/admin.js` (اگر JS تغییر کرد).
- [ ] `npm run build` در `node/` (اگر TS تغییر کرد).
- [ ] تست `/fetch-single` روی `21132` (پخش فهیم) و روی یک شناسهٔ سازیتو (مثلاً `2069`) و `/sync-one` روی یک محصول متصل.
- [ ] لود واقعی وردپرس بدون Fatal (`php -r` + `wp-load.php`).
- [ ] متاها/optionها/نام کلاسها دستنخورده و سازگار با نسخهٔ قبل.
- [ ] هیچ نوشتن مستقیم SQL روی جداول ووکامرس اضافه نشده (فقط `wc/v3`).
- [ ] کوئریهای نود پارامتریاند و secret/توکن در کد یا لاگ چاپ نمیشود.
- [ ] خروجیهای HTML escape شدهاند و ورودیها sanitize.
- [ ] پاسخهای API کوتاه و بدون دادهٔ اضافیاند.
- [ ] `AGENTS.md` و در صورت نیاز `README.md` بهروز شدهاند.
- [ ] اگر روت/option جدیدی اضافه شد، `AGENTS.md` (بخش ۵/۶/۸/۱۲) و `README.md` بهروز شدهاند.
- [ ] پاسخهای بازبررسی تکی/گروهی کوتاهاند و رمز سرویس هرگز به مرورگر نمیرسد.
- [ ] اگر رفتار کرسر/خطا تغییر کرد، بخش ۷ و ۸ همین فایل هم اصلاح شده.

---

## ۱۹. منبع «پخش فهیم» (pakhshefahim.ir)

### ۱۹.۱ شناسنامه
| مورد | مقدار |
|---|---|
| آدرس | `https://pakhshefahim.ir` |
| نوع `store_type` | `pakhshefahim` |
| برچسب فارسی | «پخش فهیم» |
| پلتفرم | ASP.NET Core MVC (Razor) پشت `nginx/1.24.0 (Ubuntu)` — **نه ووکامرس/وردپرس** |
| API JSON | **ندارد**؛ همهٔ داده‌ها در HTML رندر می‌شوند |
| شناسهٔ محصول | عدد انتهای `/Product/Details/{id}` (مثلاً `21132`) |
| `store_url` | **لازم نیست** (آدرس پایه ثابت است) |
| واحد قیمت | تومان (بدون تبدیل) |
| تخفیف | ندارد؛ فقط قیمت اصلی |

### ۱۹.۲ کشف محصولات
- `GET /Product` → **همهٔ ۱۴۹ محصول در یک صفحه** (بدون صفحه‌بندی؛ `?page=` نادیده گرفته می‌شود).
- `GET /sitemap.xml` → فهرست کامل آدرس‌های `/Product/Details/{id}` (بهترین راه کشف شناسه‌ها).
- هر کارت لیست: لینک `/Product/Details/{id}`، تصویر `/Files/Product/...`، قیمت تومانی، و نشان «ناموجود» برای محصولات ناموجود.
- `robots.txt`: `/Product` مجاز است؛ `/Admin/`, `/Account/`, `/Profile/`, `/Cart/`, `/Order/` ممنوع.

### ۱۹.۳ خواندن یک محصول
`GET /Product/Details/{id}` → داخل HTML، متغیرهای JS زیر inline هستند:

```js
var productVariants = [
  {"Color":"مشکی","Size":"فری تا۵۲","Quantity":100,"Price":null,"State":true}
];
var fallbackProductPrice = 3200000;
var fallbackAvailableQuantity = 400;
var productOutOfStock = false;
var useVariantPrices = true;
```

- `Color` = رنگ، `Size` = سایز، `Quantity` = موجودی همان ترکیب.
- `State` → `false` یعنی ترکیب غیرفعال/غیرقابل فروش.
- `Price` → در بیشتر محصولات `null` است؛ اگر `> 0` بود همان قیمت، وگرنه `fallbackProductPrice`.
- `productOutOfStock = true` → کل محصول ناموجود است (حتی اگر `Quantity > 0` باشد).
- `useVariantPrices` در همهٔ محصولات `true` بود ولی عملاً بی‌اثر است (چون `Price` معمولاً `null` است).
- آپشن‌ها به‌صورت radio هم رندر می‌شوند: `input[name="Size"]`, `input[name="Color"]` و `#ProductId`.

### ۱۹.۴ نگاشت به ساختار افزونه (`RawVariant` / `Variant`)
```
گروه‌بندی بر اساس (رنگ، سایز)
برای هر ترکیب، اولین ردیف (first match) را بردار
stock   = (State !== false && Quantity > 0 && !productOutOfStock) ? Quantity : 0
regular = Price > 0 ? Price : fallbackProductPrice
sale    = regular          // → normalizeSalePrice آن را '' می‌کند (بدون تخفیف)
attrs   = { "رنگ": Color, "سایز": Size }
```

- **تخفیف هرگز ایمپورت نمی‌شود.** `sale` عمداً برابر `regular` گذاشته می‌شود تا بعد از پورسانت `normalizeSalePrice` مقدار `''` برگرداند. اگر `sale = 0` بفرستیم، `calculateFinalPrice` صفر می‌دهد و ممکن است `sale_price = 0` اشتباه نوشته شود.
- **ردیف‌های تکراری رنگ/سایز:** فقط ۲ محصول (`3004` و `16003`) ترکیب تکراری دارند (اشتباه ثبت فروشنده). بدون منطق خاص، **اولین ردیف** گرفته می‌شود؛ چون ردیف اول قیمت `null` دارد، قیمت از `fallbackProductPrice` می‌آید که همان عدد درست است.
- **`State=false`:** واریانت حذف نمی‌شود؛ با `stock=0` نگه داشته می‌شود (مثل سایت که گزینه را غیرفعال نشان می‌دهد).
- **قیمت مشکوک:** عیناً منتقل می‌شود (مثلاً محصول `5004` قیمت `1199` تومان دارد).
- **همهٔ محصولات متغیرند** (همیشه رنگ+سایز دارند) → `applyService` مسیر variable را انتخاب می‌کند.

### ۱۹.۵ آمار تأییدشده (روی کل ۱۴۹ محصول)
| مورد | مقدار |
|---|---|
| تعداد محصولات | ۱۴۹ (همه `200`) |
| محصول بدون واریانت | ۰ |
| کل ردیف واریانت | ۹۳۹ (حداکثر ۲۴ در یک محصول) |
| واریانت با `State=false` | ۴۴ ردیف |
| محصول با `productOutOfStock=true` | ۲۰ |
| محصول با `Price` واریانتی غیر null | ۴ (ردیف تکراری) |
| محصول با ترکیب تکراری | ۲ (`3004`, `16003`) |
| آپشن‌ها | همیشه `Color` + `Size` |

### ۱۹.۶ نقاط ادغام در کد
**Node:**
- `node/src/marketplaces/http.ts`: `requestText()` (پاسخ HTML) و `requestJson()` که روی آن ساخته شده است.
- `node/src/marketplaces/pakhshefahim.ts`: آداپتور (fetch HTML + استخراج regex + نگاشت بالا).
- `node/src/marketplaces/index.ts`: `case 'pakhshefahim': return fetchPakhshefahim;`
- `node/src/productRepo.ts`: `'pakhshefahim'` در همهٔ `IN ('basalam','digify',...)`ها (۴ جا: `ELIGIBLE_JOINS`، `countTyped`، `isLinked`، `lastUpdateTimestamp`).

**PHP:**
- `qeymat-begir.php` → `qb_store_type_label()`: `'pakhshefahim' => 'پخش فهیم'`.
- `includes/class-qb-admin.php`: گزینهٔ `<option value="pakhshefahim">پخش فهیم</option>` در متاباکس + راهنمای فیلد شناسه.
- `includes/class-qb-list-table.php`: افزودن به `value` فیلتر و `IN (...)`.
- `includes/class-qb-sync-service.php`: افزودن به دو `IN (...)`.
- `includes/class-qb-rest.php`: بدون تغییر (فقط `digify` نیاز به `store_url` دارد).
- `assets/admin.js`: بدون تغییر (کادر URL فقط برای `digify` باز می‌شود).

### ۱۹.۷ متاباکس
- گزینهٔ «پخش فهیم» اضافه می‌شود.
- **تنها فیلد لازم:** «شناسهٔ محصول در فروشگاه» = عدد انتهای آدرس، مثل `21132`.
- کادر «آدرس سایت» برای پخش فهیم پنهان است.

### ۱۹.۸ عیب‌یابی
| نشانه | علت | کار |
|---|---|---|
| `404` روی `/Product/Details/{id}` | شناسه غلط یا محصول حذف‌شده | شناسه را از `sitemap.xml` یا لیست بگیر |
| «اطلاعات محصول از پخش فهیم دریافت نشد» | regex پیدا نشد (تغییر تم سایت) | parser را به‌روز کن؛ خطا عمداً واضح است |
| قیمت صفر | `fallbackProductPrice` پیدا نشد | parser را چک کن |
| موجودی صفر برای رنگ موجود | `State=false` یا `productOutOfStock=true` | رفتار عمدی است |
| `sale_price` صفر نوشته شد | `sale` به‌جای `regular` صفر فرستاده شد | `sale = regular` بگذار |

---

## ۲۰. منبع «سازیتو» (sazito) و راهنمای افزودن منبع جدید

### ۲۰.۱ شناسنامهٔ سازیتو
| مورد | مقدار |
|---|---|
| پلتفرم | فروشگاه‌ساز SaaS «سازیتو» (React SSR + `window.__PRELOADED_STATE__`) |
| نوع `store_type` | `sazito` |
| برچسب فارسی | «سازیتو» |
| `store_url` | **لازم است** (دامنهٔ فروشگاه، مثل `https://poshak-shikmoon.ir`) |
| شناسهٔ محصول | **عدد** `id` محصول (مثل `2069`)؛ کاربر آدرس کامل/slug وارد میکند و سیستم ID را استخراج و ذخیره میکند (بخش ۲۰.۵) |
| واحد قیمت | تومان (بدون تبدیل) |
| تخفیف | `price` (فروش) و `raw_price` (قبل از تخفیف) |
| موجودی نامحدود | `is_stock_managed === false` → `UNMANAGED_STOCK = 1000` |
| نمونه | `poshak-shikmoon.ir` |

### ۲۰.۲ API کشف‌شده (عمومی، بدون احراز هویت)
| کار | متد و مسیر |
|---|---|
| جزئیات محصول | `GET {store_url}/api/v1/products/{id}` |
| لیست محصولات | `GET {store_url}/api/v1/products?page_number=1&page_size=100` |
| جست‌وجو | `GET {store_url}/api/v1/search?q=...` |
| دسته‌بندی‌ها | `GET {store_url}/api/v1/product_categories` |

- صفحه‌بندی با `page_number`/`page_size` (سقف ۱۰۰)؛ فیلترها: `product_categories`, `in_stock`, `has_raw_price`, `min_price`, `max_price`, `sort`, `sort_order`, `filters[]`.
- شکل واریانت: `{ price, raw_price, stock_number, is_stock_managed, enabled, product_attributes:[{name,value}] }`.
- **نکتهٔ بحرانی:** محصول ناموجود/نامعتبر `HTTP 400` برمی‌گرداند؛ آداپتور باید ۴۰۰ را به `not_found` نگاشت کند.

### ۲۰.۳ راهنمای افزودن منبع جدید (Provider) — دستورالعمل اجرایی
> اگر کاربر گفت «فلان سایت را به پروایدرها اضافه کن»، همین مراحل را بدون پرسیدن دوباره انجام بده و چک‌لیست پایان را کامل کن.

**گام ۱ — کشف پلتفرم و قرارداد داده:** صفحهٔ محصول/لیست را باز کن؛ دنبال API JSON بگرد (`/api/`، `window.__PRELOADED_STATE__`، `graphql` در HTML و باندل JS). API JSON → `requestJson`؛ فقط HTML → `requestText` + regex. مستند کن: آدرس endpoint، واحد قیمت (ریال/تومان)، معنی قیمت اصلی/تخفیف، معنی موجودی، ساختار واریانت/صفت، و رفتار «حذف‌شده» (۴۰۴/۴۰۰/پیام).

**گام ۲ — قرارداد آداپتور (باید رعایت شود):**
```ts
export type Adapter = (productId: string, storeUrl: string, timeoutMs: number) => Promise<RawVariant[]>;
export interface RawVariant { regular: number; sale: number; stock: number; attrs: Record<string, string>; }
```
- قیمت‌ها همیشه **تومان** (ریال ÷۱۰).
- `regular = raw/primary > 0 ? raw : price` و `sale = price`؛ بدون تخفیف `sale = regular` (بعداً `normalizeSalePrice` آن را `''` می‌کند).
- موجودی نامحدود → `1000` (ثابت `UNMANAGED_STOCK`).
- نام/مقدار صفت‌ها `trim` شوند.
- حذف‌شده → `throw new MarketplaceError('not_found', ...)` (حتی روی ۴۰۰).
- خطا: موقت/شبکه → `transient`، محدودیت نرخ → `ratelimited`، بقیه → `permanent`؛ `store_url` خالی (اگر لازم است) → `permanent`.

**گام ۳ — فایل‌هایی که باید تغییر کنند (چک‌لیست اجباری):**
| # | فایل | تغییر |
|---|---|---|
| ۱ | `node/src/marketplaces/<name>.ts` | فایل جدید آداپتور |
| ۲ | `node/src/marketplaces/index.ts` | `import` + `case '<name>': return fetch<Name>;` |
| ۳ | `node/src/productRepo.ts` | افزودن `'<name>'` به **هر ۴** فهرست `IN (...)` (`ELIGIBLE_JOINS`، `countTyped`، `isLinked`، `lastUpdateTimestamp`) |
| ۴ | `qeymat-begir.php` | `qb_store_type_label()`: `'<name>' => 'برچسب فارسی'` |
| ۵ | `includes/class-qb-admin.php` | `<option value="<name>">برچسب</option>` + شرط نمایش `#qb_url_wrapper` (اگر `store_url` لازم است) |
| ۶ | `includes/class-qb-list-table.php` | افزودن به `'value' => array(...)` و `IN (...)` |
| ۷ | `includes/class-qb-sync-service.php` | افزودن به دو `IN (...)` |
| ۸ | `includes/class-qb-rest.php` | اگر `store_url` لازم است، به شرط الزام اضافه شود |
| ۹ | `assets/admin.js` | اگر `store_url` لازم است، در toggle کادر URL اضافه شود |
| ۱۰ | `AGENTS.md` + `README.md` | بخش منبع جدید و به‌روزرسانی ارجاع‌ها |

> `node/dist/` را دستی ویرایش نکن؛ با `npm run build` ساخته می‌شود.

**گام ۴ — وایت‌لیست‌ها (همه باید هم‌زمان به‌روز شوند، وگرنه محصولات آن منبع در سینک دیده نمی‌شوند):**
`node/src/productRepo.ts` (۴ کوئری) · `includes/class-qb-sync-service.php` (دو کوئری) · `includes/class-qb-list-table.php` (فیلتر + کوئری) · `qeymat-begir.php` (برچسب) · `includes/class-qb-admin.php` (گزینهٔ متاباکس) · `includes/class-qb-rest.php` (الزام `store_url`) · `assets/admin.js` (نمایش کادر URL).

**گام ۵ — تأیید نهایی:**
```powershell
cd node; npm run build
cd ..
Get-ChildItem -Recurse -Filter *.php | ForEach-Object { php -l $_.FullName }
node --check assets/admin.js
```
- `POST /fetch-single` روی شناسهٔ واقعی → `ok` با قیمت/موجودی درست.
- `POST /sync-one` روی محصول متصل → `updated`/`unchanged`.
- `POST /sync` → `202` و انتخاب محصولات منبع جدید.

### ۲۰.۴ عیب‌یابی سازیتو
| نشانه | علت | کار |
|---|---|---|
| `400` روی `/api/v1/products/{id}` | شناسه غیرعدد یا محصول حذف‌شده | شناسهٔ عددی درست بده |
| «اطلاعات محصول از سازیتو دریافت نشد» | ساختار `result.product.product_variants` تغییر کرده | آداپتور `sazito.ts` را به‌روز کن |
| موجودی `1000` نوشته شد | `is_stock_managed=false` (موجودی نامحدود) | رفتار عمدی است |
| صفت تکراری در ووکامرس | نام صفت به‌خاطر فاصله trim نشده | `trim` در `sazito.ts` را چک کن |

### ۲۰.۵ تبدیل آدرس محصول به شناسه (فقط سازیتو)
- سازیتو ID عددی را نه در URL میگذارد و نه در صفحهٔ محصول نمایش میدهد؛ فقط slug مثل `/product/یقه-اسکی-جلو-پلیسه-f5838` دیده میشود.
- API جزئیات فقط با ID عددی کار میکند (`/api/v1/products/2069`)؛ `entity_route/route` و `products/details` هم slug را حل نمیکنند.
- صفحهٔ HTML محصول شناسه را در `window.__PRELOADED_STATE__` دارد: `{"entity_name":"product","entity_id":2069,...}`.
- الگوریتم (یکسان در PHP و نود): مقدار عددی → دستنخورده؛ آدرس کامل/slug → پارس مسیر، حذف query/# و پیشوند `product/` → `GET {store_url}/product/{slug}` → regex `"entity_name":"product","entity_id":(\d+)` (fallback `"themePageEntityId":(\d+)`).
- ذخیره: `save_meta_box_data()` در `class-qb-admin.php` و `handle_get_price()` در `class-qb-rest.php` مقدار را resolve و **ID عددی** در `_yf_qeymat_product_id` مینویسند؛ بنابراین بعد از رفرش فقط ID دیده میشود. پاسخ `get-price` هم `ext_id` عددی برمیگرداند تا فیلد JS بلافاصله بهروز شود.
- نود (`sazito.ts`) همان resolve را انجام میدهد تا اگر کاربر بدون ذخیره، دکمهٔ بروزرسانی زد، باز هم کار کند.
- خطا: slug ناموجود → ۴۰۴ (`not_found`)؛ ۲۰۰ ولی بدون الگوی ID → `permanent` («آدرس محصول در سازیتو قابل تشخیص نیست»).
- **دنبالههای `%XX`:** `sanitize_text_field` وردپرس آنها را حذف میکند (`...%D8%BB...` → `...--`)؛ بنابراین فیلد شناسهٔ سازیتو با `qb_sanitize_sazito_product_id()` پاکسازی میشود (جایگذاری موقتی `%`) — هم در `save_meta_box_data()` و هم در `handle_get_price()`.
- **آدرس سایت بدون scheme:** `poshak-shikmoon.ir` در helper و در `sazito.ts` به `https://` تبدیل میشود تا `wp_remote_get`/`fetch` کار کند.
- متاباکس: hint فقط برای سازیتو: **«آدرس کامل محصول را وارد کنید»** (`#qb_sazito_hint`، toggle در `assets/admin.js` و رندر اولیه در `class-qb-admin.php`).
- تأییدشده: آدرس کامل `.../product/یقه-اسکی-جلو-پلیسه-f5838` (و با `?x=1`) → `2069`؛ slug → `2069`؛ ID → `2069`؛ آدرس ناموجود → `not_found`؛ آدرس percent-encoded `.../product/%D8%B3%D8%AA-%DB%8C%D9%82%D9%87-%D9%85%D8%B5%D8%B1%DB%8C` با آدرس سایت بدون scheme (`poshak-shikmoon.ir`) → `2156` (PHP و نود).
