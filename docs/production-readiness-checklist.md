# Withly Cart Rules — Production & App Store submission checklist

> Follow-up on 2026-10-15: the findings in this file are the audit of the tree at the time of that review. Later work is recorded in [docs/pre-submission-review.md](pre-submission-review.md), [docs/app-store-listing.md](app-store-listing.md), [docs/shopify-app-store-submission-guide.md](shopify-app-store-submission-guide.md), and [docs/deployment.md](deployment.md). This audit is kept as written.

Ngày review: 2026-10-15. Kết luận: **NO-GO cho production/submission hiện tại**.
Phạm vi: source hiện tại, cấu hình, automated checks, smoke cục bộ, đối chiếu tài liệu Shopify. Không sửa source, không deploy, không thao tác listing.

## 1. Quy ước và quyết định release

- `PASS`: đã chạy và quan sát đúng hành vi, chỉ trong phạm vi bằng chứng ghi kèm.
- `FAIL`: đã chạy và thấy sai tiêu chí.
- `NOT RUN`: chưa thực thi; phát hiện static không tự biến thành runtime FAIL.
- `BLOCKED`: thiếu prerequisite release/external evidence.
- `N/A`: có lý do kiến trúc rõ ràng; không dùng để bỏ qua việc chưa làm.
- Loại yêu cầu: `shopify-required`, `product-standard`, `conditional`.
- P0: bảo mật hoặc mất enforcement; P1: tính đúng đắn/vận hành/submission blocker; P2: cải thiện trước/sau release theo tác động.
- Chỉ submit khi tất cả mục bắt buộc có bằng chứng trên **release candidate thực tế**, các finding P0/P1 được đóng, hoặc rủi ro product-standard được chủ sản phẩm chấp thuận rõ ràng. Không miễn trừ yêu cầu Shopify.

## 2. Findings ưu tiên

### F01 — P0: Docker context có thể đóng gói secrets và dữ liệu local

**Bằng chứng static:** `.dockerignore:1-3` chỉ loại `.cache`, `build`, `node_modules`; `Dockerfile:14` chạy `COPY . .`. Workspace có `.env`, `.shopify/`, `prisma/dev.sqlite`. Không mở nội dung secrets.

**Tác động:** build từ workspace này đưa các file không bị ignore vào image/context; ai có quyền đọc image có thể đọc secrets nếu chúng hiện diện. Chưa build/push image chứa dữ liệu nhạy cảm; không khẳng định đã có leak.

- [ ] Loại dotenv, token/session artifacts, local databases, VCS và file riêng tư khỏi build context; tốt hơn là COPY whitelist.
- [ ] Kiểm tra image sạch bằng tên/path file và secret scanner có redaction, không in secret.
- [ ] Nếu image cũ đã publish: kiểm tra phạm vi truy cập, rotate những credentials thực sự đã đóng gói.

### F02 — P0: Snapshot quá lớn làm mất enforcement

**Bằng chứng:** `app/domain/rule-service.server.ts:1023-1100` serialize toàn bộ active rules vào hai metafield, không kiểm tra byte size. `extensions/cart-checkout-validation/src/run.ts:31-35` và `extensions/tier-discount/src/run.ts:74-77` trả no-op nếu thiếu metafield.

**Smoke đã chạy:** 100 product rules hợp lệ, UUID-like IDs, MOQ=12/pack=6: `validateRuleCollection` trả `isValid:true`; validation snapshot **14,923 bytes**. Gọi validation với metafield null và quantity=1 trả `{"operations":[]}`.

**Giới hạn Shopify:** metafield vượt **10,000 bytes** không được trả về trong Function input [S3]. Smoke chứng minh phần local; chưa publish payload lớn lên Shopify. Không dùng 100 rules làm giới hạn cố định vì độ dài IDs/tier count thay đổi kích thước.

- [ ] Kiểm tra UTF-8 byte size của **cả hai snapshot** trước khi commit/activate; báo lỗi actionable và giữ nguyên cấu hình checkout trước đó.
- [ ] Regression cho payload sát/vượt 10,000 bytes, Unicode, nhiều tiers; chạy WASM với input tương ứng.
- [ ] Xác nhận readback và enforcement thật sau xử lý giới hạn.

### F03 — P1: Race tạo active rules trùng target

**Bằng chứng:** `app/domain/rule-service.server.ts:142-175,274-353` check overlap rồi write trong transaction, nhưng không cấu hình serializable/khóa theo shop; `prisma/schema.prisma:36-51` chỉ có index `[shop,status]`, không có constraint đủ bảo vệ overlap.

**Tái hiện thực tế:** gọi `createRule` đồng thời 10 lần cho cùng shop/product trên PostgreSQL review DB: **5 successful writes, 5 active rules cùng target**. Hai Functions dùng `.find()`, nên quy tắc nào thắng không còn được bảo đảm bởi invariant thiết kế.

- [ ] Serialize mutation theo tenant hoặc dùng isolation/locking phù hợp với xử lý conflict; phải bảo vệ cả product–variant overlap, không chỉ identical target.
- [ ] Regression create/create, activate/activate, product/variant, khác tenant; chỉ một rule hợp lệ được active.

### F04 — P1: DB + Shopify không phải một transaction atomic

**Bằng chứng static:** `app/routes/app.rules.$id.tsx:151-193` commit update rồi publish, rollback bằng lần update riêng; `rule-service.server.ts:1019-1167` đọc snapshot rồi gọi GraphQL, không có publish revision/CAS.

**[INFERENCE] Interleaving:** A đọc snapshot cũ, B sửa và publish snapshot mới, A publish sau B → Shopify giữ cấu hình cũ dù cả hai request có thể thành công. Response bị mất sau Shopify commit cũng có thể dẫn đến rollback DB nhưng metafield vẫn mới. Atomic `metafieldsSet` chỉ đảm bảo **hai metafields**, không bao gồm DB.

- [ ] Thiết kế mutation/publication ordering theo shop, desired/published revision và reconciliation; xử lý ambiguous network outcome bằng readback.
- [ ] Thực thi deterministic interleaving A/B, timeout-after-commit, retry/recovery, delete/disable concurrent.
- [ ] Chỉnh README/contract để không hứa distributed atomicity chưa có.

### F05 — P1: Cấu hình production và API chưa an toàn để release

- `shopify.app.toml:5,36,39`: application/auth URL vẫn là `shopify.dev/apps/default-app-home`, config được include khi deploy.
- `shopify.app.toml:13`: webhooks dùng `2027-01` (release candidate theo [S2]).
- `app/shopify.server.ts:13,28`: Admin API `2025-10`; tài liệu [S2] ghi accessible-until **2026-10-16 15:00 UTC** và đánh dấu unsupported. Cần nâng ngay, không dựa vào fall-forward.
- Hai extension dùng `2026-01`, vẫn stable nhưng có vòng đời ngắn hơn các stable mới.

- [ ] Production config riêng, HTTPS app URL và callback đúng `/auth` flow; không để dev URL auto-update ghi đè prod.
- [ ] Chọn supported stable versions cho từng surface; không bắt buộc mọi surface cùng version, nhưng phải chủ động compatibility test.
- [ ] Kiểm tra `X-Shopify-API-Version`, schema/codegen, owner mutations và webhook payloads trên store thật.
- [ ] Deploy web server riêng; `npm run deploy` là Shopify app/config/extensions deploy, không chứng minh Node server đã được host.

### F06 — P1: Legal/help destinations chưa dùng được

**Bằng chứng:** `app/components/ContextualFooter.tsx:24-26` FAQ và Privacy đều `href="#"`. `/app/privacy` nằm dưới parent auth loader (`app/routes/app.tsx:8-12`). HTTP smoke anonymous `/app/privacy` trả **410**, không phải public policy page.

`app/routes/app.privacy.tsx` không cung cấp operator/contact/retention/backups/subprocessors; có các khẳng định rộng như “fully comply” và “cryptographically ... prevented”. `prisma/schema.prisma:16-33` có session access/refresh token và trường merchant/staff identity; cần phân biệt **không lưu buyer PII** với **không lưu dữ liệu cá nhân nào**. Không khẳng định những trường optional này hiện đã có dữ liệu.

- [ ] Public HTTPS privacy URL đọc được không login; nội dung đúng data inventory và thực tiễn retention/deletion, có contact.
- [ ] Help/FAQ và support contact hoạt động; sửa footer trỏ đúng đích, kiểm tra ngoài iframe và trong Admin.
- [ ] Review legal claims; không lấy no-op customer handlers làm bằng chứng pháp lý đầy đủ.

### F07 — P1: Build/container pipeline chưa được chứng minh sạch

`Dockerfile:12` cài `--omit=dev` trước build; `vite.config.ts:3` import `vite-tsconfig-paths`, package này chỉ ở devDependencies. **[INFERENCE]** clean production Docker build có nguy cơ thiếu build dependency; chưa chạy Dockerfile này vì F01. Dockerfile cũng chưa COPY workspace manifests trước `npm ci` — phải kiểm tra clean workspace install, không dựa vào node_modules có sẵn.

`npm run test:docker` thực tế FAIL tại migrate với Prisma **P1001**, dù Compose báo PostgreSQL healthy. Host kết nối DB riêng và chạy suite được; chưa điều tra root cause mạng/container.

- [ ] Multi-stage build có đầy đủ build dependencies + Prisma generation, runtime image tối thiểu; clean checkout build thành công.
- [ ] Sửa/kiểm chứng container DB connectivity, test DB độc lập với dev DB; cấu hình Compose hiện dùng cùng database cho test/dev.
- [ ] Không dùng Compose dev (`postgres/postgres`, publish 5432) như production configuration.

## 3. Verification ledger của phiên review

| Kiểm tra | Loại | Status | Bằng chứng/phạm vi |
|---|---|---|---|
| Prisma migrations fresh DB | product-standard | PASS | 2 migrations applied vào `readiness_review_261015`, không migrate dev DB |
| Automated tests trên host | product-standard | PASS | 212 tests / 18 files, PostgreSQL review DB |
| Typecheck | product-standard | PASS | Lần đầu FAIL 14 TS2339 do stale Prisma Client; `npx prisma generate` rồi chạy lại pass |
| ESLint | product-standard | PASS | `npm run lint`, exit 0 |
| App production build | product-standard | PASS | `npm run build`, client + SSR bundle; không phải Function WASM build |
| Node production server | product-standard | PASS | `npm run start`, synthetic Shopify credentials, port 3217; GET `/` 200 |
| Invalid webhook HMAC | shopify-required | PASS | HTTP POST `/webhooks/shop/redact` với signature giả → 401; thiếu headers → 400; chỉ probe route này |
| Concurrent overlap invariant | product-standard | FAIL | 10 concurrent create calls → 5 active rules cùng target |
| Snapshot input budget | product-standard | FAIL | Valid collection → 14,923-byte metafield; missing-metafield local runtime no-op |
| Docker test command | product-standard | FAIL | Prisma P1001 trong test container |
| Public policy HTTP | shopify-required | FAIL | Anonymous GET `/app/privacy` → 410 trên local production bundle |
| Production container build | product-standard | NOT RUN | Chưa build image mang `.env`; xử lý F01 trước |
| WASM builds/instruction budget | conditional | NOT RUN | App build/tests không chứng minh binary release |
| Embedded browser release journeys | shopify-required | NOT RUN | Chưa mở Shopify Admin/browser trong phiên này |
| Real Shopify-origin webhook HTTPS | shopify-required | NOT RUN | Probe local không thay thế delivery thật |
| Production deployment/listing | shopify-required | BLOCKED | Repo chưa có production destinations hợp lệ; Dashboard/hosting chưa được kiểm chứng |

Báo cáo cũ `plans/reports/cook-261011-0025-phase-03-verification-and-listing-report.md` ghi storefront checkout từng chạy thành công ngày 2026-10-11. Đây là **historical evidence**, không chuyển thành PASS cho release hiện tại. README vẫn ghi 106 tests và SQLite tại vài chỗ; cần cập nhật theo PostgreSQL/code thực tế.

## 4. Checklist deploy production

Các ô chưa tick đều chưa đủ bằng chứng release; người đóng mục phải thêm artifact, release SHA/version, thời gian và môi trường.

### Gate A — Correctness & security (owner: engineering)

- [ ] Đóng F01–F07 với regression/smoke tương ứng, không chỉ đổi wording.
- [ ] Chạy full suite, typecheck, lint và clean app + **cả hai Function WASM builds** trên release SHA.
- [ ] Benchmark worst-case cart/rules/tiers, instruction/input/output budgets [S3]; không dùng claim “<5ms” thay benchmark.
- [ ] Kiểm tra dependency vulnerabilities và secrets với output redacted; phiên review này chưa audit toàn bộ dependency tree.
- [ ] Tenant isolation cho CRUD/catalog/onboarding/bindings; forged target parent; request thiếu session/token.
- [ ] Log/error UI canary test bảo đảm không lộ access token, refresh token, secret hoặc customer payload; có `safeLogger` không đồng nghĩa mọi `console.error` đã an toàn.
- [ ] Uninstall/reinstall, duplicate/delayed webhooks, shop redact và in-flight saves: không xóa install mới hay tái tạo dữ liệu đã xóa. Đây là scenario cần chạy, chưa kết luận có lỗi.

### Gate B — Operations (owner: infrastructure)

- [ ] Stable HTTPS hostname, certificate, app URL/auth redirects/webhooks/embedded settings khớp production config.
- [ ] Secrets manager/env đúng production app; rotate/revoke quy trình rõ, không dùng credentials test.
- [ ] Managed PostgreSQL/TLS, connection limit/pooling phù hợp số instance; migrate release có backup trước.
- [ ] Backup retention và **restore drill**; RPO/RTO, ai chịu trách nhiệm, rollback app/schema tương thích.
- [ ] Liveness/readiness, uptime/5xx alerts, DB/publish failure alerts, structured logs có redaction/retention.
- [ ] Rollback release + Shopify extension/config version và readback snapshot; runbook xử lý checkout bị chặn/mất discount.
- [ ] Cold start/restart/DB unavailable: error hợp lý, không báo sync thành công giả.

### Gate C — Merchant & buyer journeys (owner: QA; chạy trên store thật)

- [ ] Fresh install từ Shopify-owned surface → OAuth → embedded Home; không yêu cầu merchant tự nhập shop domain trong install flow [S1 §2.3].
- [ ] Reload/deep link/incognito/third-party cookies blocked/session refresh/reinstall hoạt động.
- [ ] Create draft → product/variant picker → activate → GraphQL owner + metafield readback → Home sync đúng.
- [ ] MOQ=4, pack=2: qty1/qty5 bị chặn; qty4 nhận 10%, qty6 nhận 15%; xác nhận checkout native, không chỉ Ajax cart.
- [ ] Buy now/accelerated checkout, cart edits, unrelated lines, cùng variant tách nhiều cart lines, hai variant cùng product; document rõ quantity tính **per line**, không aggregate cả product/cart.
- [ ] Disable/delete rule → checkout hết enforcement/discount tương ứng; edit active rule → trạng thái sync/confirmation cập nhật đúng.
- [ ] Discount combinations và manual disable/delete Shopify owner; UI recovery không tạo owner trùng, không âm thầm hứa stacking ngoài phạm vi.
- [ ] Theme mặc định add-to-cart qty1 với MOQ>1: buyer có cách chọn quantity hợp lệ; không bị kẹt vì không có quantity selector.
- [ ] Product bị xóa/unpublished, permission bị revoke, GraphQL throttling/network failure: UI có hành động phục hồi.
- [ ] Keyboard/mobile/admin navigation/error/loading/unsaved form UX; link FAQ/privacy/support thực sự mở được.
- [ ] Real Shopify webhook qua HTTPS: signature hợp lệ, cleanup tenant đúng, duplicate idempotent, sai HMAC 401.

## 5. Checklist submit listing

Owner: product/release. Loại `shopify-required` trừ khi ghi conditional/product-standard. Nguồn [S1], đối chiếu ngày review.

- [ ] Chọn public App Store distribution, regular app (không phải sales channel); app identity production đúng.
- [ ] Tên **Withly Cart Rules** nhất quán ở Dashboard/TOML/listing/UI; xác minh brand uniqueness (§4.1).
- [ ] Introduction/subtitle/details mô tả đúng MOQ, case-pack, volume discounts; chỉ khai ngôn ngữ UI thực sự hỗ trợ (§4.3.2).
- [ ] Nói rõ rules áp dụng cho mọi buyer có target line, **không có B2B/customer segmentation**; không quảng cáo thay thế toàn bộ Shopify B2B.
- [ ] Nêu per-line quantity semantics, supported channels/plans và limitations đã kiểm thử. Public App Store Functions có thể dùng trên mọi plan trừ ngoại lệ API; custom-app Functions không mặc định có cùng khả năng [S3].
- [ ] Không hứa “unbypassable”, “zero PII” bao trùm, “atomic DB+Shopify”, bảo đảm hiệu năng chưa chứng minh; không đưa stats/superlatives vi phạm listing (§4.3).
- [ ] Categories/tags/geography/Online Store requirement khai đúng chức năng, không mặc định Online Store bắt buộc chỉ vì demo dùng Online Store.
- [ ] Icon và screenshots đúng quy cách **form submission hiện hành**; screenshot UI thật, khác nhau, không browser chrome/pricing/testimonials/Shopify trademark trái phép (§4.2, §4.4). Chưa kiểm tra asset dimensions trong phiên này.
- [ ] Public privacy URL + working support email/help destination; test anonymous HTTPS và gửi/nhận support thực tế.
- [ ] Chốt Free hay Paid; pricing đầy đủ/nhất quán (§1.2, §4.2).
- [ ] **Conditional nếu Paid:** Shopify App Pricing hoặc Billing API, approve/decline/upgrade/downgrade/reinstall; không external billing nếu không có ngoại lệ được Shopify chấp thuận. Không tự kết luận thiếu billing code là lỗi nếu app Free.
- [ ] **Demo screencast bắt buộc (§4.5.3):** tiếng Anh hoặc English subtitles; install/onboarding, create+activate, invalid/valid checkout, discounts, disable/delete; URL reviewer truy cập được.
- [ ] Reviewer instructions cụ thể: test products, MOQ/pack/tiers, expected outcomes, setup prerequisites, recovery; account/storefront password cần thiết hợp lệ, không đưa production secrets vào repo (§4.5.4–5).
- [ ] Emergency developer contact và support contact đang được theo dõi (§4.5.6).
- [ ] Chạy automated submission checks và fix toàn bộ lỗi trong Dev Dashboard; lưu bằng chứng của bản release đã deploy.
- [ ] Final go/no-go: không còn blocker, URLs/video/credentials hoạt động; submit không đồng nghĩa được bảo đảm approval.

## 6. Thứ tự thực hiện đề xuất

1. Chặn secret packaging, snapshot overflow và overlap race.
2. Bảo đảm publication ordering/reconciliation; kiểm chứng ambiguous failures.
3. Production config/API versions, clean container pipeline, public legal/help.
4. Deploy production, migrations/restore/runtime probes, embedded + checkout E2E.
5. Hoàn thiện listing assets/screencast/reviewer instructions và Dashboard checks.

## 7. Nguồn chính thức và giới hạn

- [S1 — Shopify App Store requirements](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements): auth, reliability, scopes, TLS, listing, billing, screencast §4.5.3.
- [S2 — API versioning](https://shopify.dev/docs/api/usage/versioning): stable/RC lifecycle và fall-forward.
- [S3 — Shopify Functions](https://shopify.dev/docs/api/functions/latest): availability, 10,000-byte metafield/input resource limits; trang trả API 2026-10 khi review.
- Context7 đã được dùng đối chiếu Functions; kết luận giới hạn dựa trên trang chính thức đọc trực tiếp.
- URL privacy-law-compliance của Shopify bị tool hook chặn (`build` path); không bypass. Compliance details và các deadline pháp lý cần xác minh lại với nguồn chính thức khi chuẩn bị submission.
- Không audit hosting/Partner Dashboard, không scan secrets contents, không dependency audit, không browser E2E, không deploy Shopify trong phiên này.

## 8. Câu hỏi còn mở cho release owner

1. App phát hành Free hay Paid? Nếu Paid, pricing/billing gate nào được chọn?
2. Production hostname/provider/database và ai quản lý backup/on-call?
3. Pháp nhân, support email, privacy policy owner/retention thực tế là gì?
4. Quy mô rules/tiers/cart dự kiến cần hỗ trợ và channels/plans nào sẽ công bố?
5. Listing Dashboard, assets/video và reviewer prerequisites hiện có ở đâu? Chưa kiểm chứng từ repo.
