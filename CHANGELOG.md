# @jessepomeroy/admin

## 7.0.3

### Patch Changes

- c31776f: Delivery uploads now wait when photo processing is busy, instead of marking those photos as failed. The other photos go on in the meantime. Hosts need no changes.
- e60b71b: Open and reorder large client galleries without a freeze: the files are drawn in steps while scrolling.
- 49300fe: A lost connection no longer restarts a large delivery upload from zero. The finished parts are kept and only the interrupted part is sent again, for up to about 15 minutes without a connection. The page keeps showing that the upload was interrupted, and a file paused while offline finishes after resume. Hosts need no changes.
- 8e7418c: Attach print pictures and customer downloads to a product within seconds of their safety check finishing, instead of up to 65 seconds later.

## 7.0.2

### Patch Changes

- 78494bf: Adding photos to a portfolio collection no longer downloads every attached photo's record again or blanks their thumbnails. After an upload, the media library is not read again until its picker opens. Hosts need no changes.
- 1be7dda: Uploading into a client gallery of 50 or more files no longer downloads the whole file list again after every file. The list refreshes at most every 30 seconds during an upload, at once after an edit, and when the upload ends. Hosts need no changes.
- ff2f239: Stop editors from downloading every attached photo's record again on each keystroke while typing a photo's caption or alt text. The attached-media query now restarts only when files are added, removed or reordered. Hosts need no changes.

## 7.0.1

### Patch Changes

- d8181b2: Stop the open inquiry from freezing the browser tab after its status changes or when it is opened from a link. Unsaved follow-up notes also survive when the inquiry list updates in the background. Hosts need no changes.
- 9f00e75: Delivery uploads now continue by themselves after a lost connection, instead of failing every photo still waiting.
- 15accc1: Stop the blog editor from downloading every linked photo's record again on each key typed in a post. The linked-photo query now restarts only when photos are added, removed or reordered. Hosts need no changes.

## 7.0.0

### Major Changes

- 09f6e2f: Remove retired compatibility paths so the package depends only on the contracts current hosts use.

  - **Mutations always use the HTTP proxy.** `useAdminClient()` now always POSTs mutations to `mutationEndpoint` (default `/api/admin/mutation`). The WebSocket mutation transport is gone. `mutationTransport` is kept only as a deprecated `"http"` literal with no runtime effect, so `"websocket"` is now a type error.
  - **Inquiries require `api.inquiries.listPaginated`.** `InquiriesPage` no longer reads or patches a host-supplied `data.inquiries` list. Its `data` prop is now `{ adminSession? }`.
  - **Delivery galleries require `api.galleryDelivery.listBySitePaginated`.** The unpaginated `listBySite` fallback and its client-side status filter are removed. `AdminAPI["galleryDelivery"]` no longer has `listBySite`, and `createStandardAdminAPI` no longer binds `galleries.listBySite`.
  - **Products use only the catalog graph API.** The single-print `api.catalogProducts` editor (graph version 1) and the `catalogProducts` field on `AdminAPI` are removed. The Products workspace turns on only when `catalogProductGraphs` has `listForEditor`, `getEditorState`, `createDraft`, `saveDraft` and `discardDraft`. The public helper `catalogProductDraftFromRevision` and the types `CatalogProductVariantProjection` and `CatalogRevisionSource` are removed. `CatalogProductEditorRevision` now describes only the graph projection: `schemaVersion: 2`, with no top-level v1 title, price or variant fields. `CatalogProductEditorState.graphVersion` is `2 | undefined`. `copyCatalogProductDraft` accepts only a draft form.
  - **`emailLog` is no longer part of the API surface.** The package never called `emailLog.create`. `AdminAPI.emailLog` and the `emailLog` requirement and binding in `createStandardAdminAPI` / `StandardAdminApiSource` are removed, so the backend can retire `emailLog.list` and `emailLog.create`.

  ### Migration

  The steps are the same for every host (Angels Rest hub, queenworm):

  1. **Mutation transport:** no change is needed for hosts that already set `mutationTransport: "http"`. You may delete the line. Make sure `createAdminMutationHandler` is mounted at `mutationEndpoint`, or at `/api/admin/mutation` if unset. A host that set `"websocket"` or omitted the field must mount that route before upgrading. Browser fixtures that set `mutationTransport: "websocket"` so a fake client would receive mutations must drop that line and answer `POST /api/admin/mutation` instead, for example from their `fetch` stub. Angels Rest's handbook and editor-document-pane fixtures need this change.
  2. **Inquiries:** bind `inquiries.listPaginated`. `createStandardAdminAPI` already does this. Stop returning the `inquiries: []` placeholder from `src/routes/admin/inquiries/+page.server.ts`, and drop any `PageServerLoad<{ inquiries: InquiryUI[] }>` annotation. Extra load data still type-checks, so this is cleanup rather than a compile blocker.
  3. **Delivery galleries:** bind `galleryDelivery.listBySitePaginated`. `createStandardAdminAPI` already does this. Remove any hand-written `galleryDelivery.listBySite` binding, and update tests that assert it.
  4. **Products:** delete any `catalogProducts: { listForEditor, getEditorState, createDraft, saveDraft, discardDraft, remove }` capability block, such as the one in Angels Rest's `src/lib/config/adminPlatformCapabilities.ts`. With `satisfies AdminAPI`-style checks it is now an excess-property type error. `createStandardAdminAPI` already provides `catalogProductGraphs`, which the editor already preferred. Fixtures that build `CatalogProductEditorRevision` values must drop the top-level v1 fields, such as `title` and `variantCount`, and keep `draft`.
  5. **`emailLog`:** remove any hand-written `emailLog` binding from objects typed as `AdminAPI`. Nothing in the package reads it.

## 6.16.4

### Patch Changes

- 636d412: Make internal document-email recovery and gallery session key helpers module-private. The README configuration example drops the retired `sanityStudioUrl` field and now builds its API with `createStandardAdminAPI`, leaving unverified optional features disabled. Package entry points are unchanged.

## 6.16.3

### Patch Changes

- 6e99f59: Share attempt-aware receipt reconciliation across invoice, quote and contract pages while preserving terminal-attempt, document, generation and disposal guards.
- 62c574a: Align Gmail retention wording with the current policy and share scoped modal action styles and singleton draft preview behavior without changing public resolver exports.

## 6.16.2

### Patch Changes

- 03cb64c: Remove the dashboard's large needs-attention queue section so reports are visible immediately. Existing notifications, navigation indicators, and collection pages remain available.

## 6.16.1

### Patch Changes

- df93372: Allow failed dashboard attention previews to recover when a later query result succeeds, including after sign-in. Preserve genuine error messages, bounded snapshots, explicit refresh and subscription cleanup.

## 6.16.0

### Minor Changes

- ecdd4f9: Show capability-aware, bounded dashboard previews for due follow-ups, unpaid invoices
  and fulfillment errors before reporting. Keep loading, failure and incomplete reads
  separate from confirmed empty results, and retain the existing financial semantics.
- 54c31c4: Send explicit, allowlisted client field clears and keep cleared values empty when reopening the editor. Deploy the compatible CRM `updateClient.clearFields` backend contract before adopting this package in a host.
- 2422468: Add an explicitly configured CRM client scan capability with bounded search progress,
  continuation, cancellation and retry. Preserve legacy bindings and page-local reads,
  reset filter cursors, and keep late linked-client reads from replacing manual selection.
- 5f42a2b: Keep a saved-document email receipt and exact-open action after creating and sending invoices, quotes, or contracts. Preserve newer selections and drafts, synchronize an opened pending request, and ignore stale recovery discovery after a newer send or resolution.

### Patch Changes

- a08ff0a: Update the development SvelteKit dependency to 2.70.4 for the compatible security
  backports. The public SvelteKit 2 peer range is unchanged; hosts must update their
  own framework dependency.
- 6335b34: Use the selected email template when sending a draft contract. Keep acknowledged
  edits visible in the same contract review without clearing omitted fields, and
  show a retryable save error while preserving unsaved edits after rejection.
  Lock editing and Cancel during a pending save so its result cannot discard newer work.
  Keep Edit disabled during an in-flight email request or record write.
- ceb44af: Reject non-object JSON mutation bodies with HTTP 400 after authentication, preserving valid HTTP mutation transport and backend authorization.
- 0f9d1ab: Keep inquiry sender, subject, status, follow-up and View visible on phones without
  horizontal panning. Wrap long inquiry text and modal titles while keeping Close
  reachable. Restore the displayed Gmail conversation after a dirty switch is
  cancelled, preserving the original recipient and unsaved draft.
- 439cda7: Keep Enter and Space on an order's inline status control from opening order details, retain row activation, and give each status control an order-specific accessible name.
- 01407fb: Include overdue and partially paid invoices in the dashboard outstanding count, matching the pending-balance status population in compact summaries and the supported list fallback. Older summaries without partial counts show an explicit lower bound and incomplete-count note; invalid amounts and the existing 200-document warning remain visible.
- df0e809: Retain client edit drafts through pending and failed saves, and leave edit mode only after the server acknowledges success.

## 6.15.1

### Patch Changes

- b9a3585: Show a specific attachment-limit warning before reserving a file that would exceed a reply's 6 MiB total. Preserve the exact-limit upload and retry behavior for already-reserved files.

## 6.15.0

### Minor Changes

- 8887439: Add optional record-bound Gmail conversations with saved drafts, private photo/PDF attachments, and separate Google sign-in/mailbox consent. Add reviewed existing-thread linking, the correspondence queue and follow-up controls, reversible plain-text folding, private previews, export/deletion controls, and explicit recovery evidence. Hosts opt in through additive API references and authorized endpoints; pilot retention and launch gates remain host-owned.

## 6.14.1

### Patch Changes

- a5c8ab0: Update the package's authentication test fixture and verification dependencies to compatible patched versions. The host-owned authentication configuration and public package contract are unchanged.

## 6.14.0

### Minor Changes

- f0dfb9d: Preserve blog drafts across query revisions and same-tab recovery, warn before editor navigation loss, and add optional business-record pagination/export, notification recovery, delivery upload recovery, and recurring invoice draft controls. Deploy matching backend/Worker capabilities before opting in.

## 6.13.0

### Minor Changes

- 6f1c701: Add the standard client API factory and server feature-route mapping. Honor tier
  permissions in navigation, dashboards and direct routes. Share private checkout
  binding and signed buyer confirmation helpers for hub and spoke hosts.

## 6.12.0

### Minor Changes

- 38de25d: Add a server-only gallery proof notification helper with immutable message facts, bounded idempotent replay and explicit unconfirmed outcomes after provider failures.

## 6.11.0

### Minor Changes

- ded7db1: Expose granular server auth and draft-preview entrypoints so public preview loaders can use the existing helpers without tracing unrelated email handlers and their SDK into public server functions. The existing server barrel remains compatible.

## 6.10.0

### Minor Changes

- c5aad74: Add zines to the shared product editor, optional authenticated real-site preview adapters, inquiry-to-client linking and follow-up controls, linked inquiries in CRM, and retained delivery-gallery selection review with reopening and owner notification links.

## 6.9.2

### Patch Changes

- 0aa3494: Align shared editor headers and media tools across products, portfolio, blog and page editors. Keep collection counts and cleanup actions with their lists, bound populated media uploaders, and move permanent product deletion below the editing form. Restore keyboard focus when upload cleanup closes.

## 6.9.1

### Patch Changes

- 707def9: Keep closed mobile navigation out of the keyboard sequence, restore drawer focus and Escape handling, release scroll locks on wider screens, and retain usable navigation in short viewports.

## 6.9.0

### Minor Changes

- a898ca1: Keep delivery upload queues available across settings tabs and modal closure, with page-level progress, cancellation and navigation guards. Retry completed upload stages and retain failed cleanup targets. Add optional filtered gallery pagination with explicit loading, error and retry states. Deploy the matching additive CRM API backend before adopting the new file-mutation replay contract.

## 6.8.1

### Patch Changes

- 2819d2f: Align product and supporting Blog identity fields, and place product image metadata and bounded upload controls on the document's shared content column. Keep the stacked mobile layout.
- 2819d2f: Keep delivery-gallery files manageable when storage deletion fails. Confirm storage cleanup before removing metadata, prevent duplicate deletion requests, and show a retryable error on failure.

## 6.8.0

### Minor Changes

- 9b7d8f3: Add a Google account-linking control between change password and sign out, matching the other sidebar items. It appears only after the signed-in account is confirmed to have no Google connection. Hosts can supply the optional Better Auth listAccounts and linkSocial methods; linking preserves the existing account and server-side email and membership checks.

## 6.7.2

### Patch Changes

- 9456c42: Allow private catalog uploads from a host-configured canonical custom domain while preserving the tenant's stable identity, exact same-origin request checks, and purpose-specific upstream credentials. The same tenant/origin mapping must be registered in Convex and the CMS media Worker before activation.

## 6.7.1

### Patch Changes

- 11987c0: Preserve CRM client and contract template form payload types through their page callbacks.
- 8caa24e: Preserve the private editor upload configuration type during exact-key validation without changing upload authorization or accepted configuration.

## 6.7.0

### Minor Changes

- 43e6aab: Add an optional inquiry pagination reference for reactive, server-filtered inbox pages. Hosts can enable it after deploying the matching backend; existing hosts retain their supplied inquiry data. Pending status edits no longer overwrite newer server results on failure.

### Patch Changes

- 2458221: Add the baseline anti-slop lint warning profile to local, CI, and release checks so assertion and type-widening findings remain visible during migration.

## 6.6.2

### Patch Changes

- 6635435: Update the development toolchain to Undici 7.29.1 and Vitest 4.1.11 to include their security fixes.

## 6.6.1

### Patch Changes

- cb77c23: Stop failed gallery autosaves from repeatedly retrying and prevent overlapping draft saves. Keep published gallery URLs fixed and recover other local edits when an older editor saved an invalid URL change.

## 6.6.0

### Minor Changes

- 6b9ceb6: Add granular core and screen entrypoints; adopt optional atomic board and compact dashboard APIs and day-sensitive maintained order totals while retaining older host compatibility.

  Consolidate editor headers, workbenches, slug controls, media placement rows, blog
  document lifecycle, and document-email recovery into shared components and state
  modules while preserving existing editing and retry behavior.

## 6.5.5

### Patch Changes

- 67c2789: Unify editor publication controls and distinguish published state from saved drafts.
  Products, portfolio galleries and blog content share Publish, Publish changes and
  Unpublish actions in their headers. Previously hidden portfolio galleries are
  presented as unpublished; page editors retain their configured capabilities.

  Deploy the portfolio backend change that makes publish restore visibility before
  adopting this release. The package uses existing mutation references; no host
  configuration or schema migration is required.

## 6.5.4

### Patch Changes

- 7b51e6d: Widen the portfolio gallery column so all five status filters fit on one row in the desktop editor.

## 6.5.3

### Patch Changes

- 37386f5: Use existing status tokens for login and password feedback, send/action buttons, and danger treatments so host palettes apply consistently.

## 6.5.2

### Patch Changes

- f85ab7f: Wrap portfolio gallery filters within the collection sidebar so every status stays visible without a horizontal scrollbar.

## 6.5.1

### Patch Changes

- 403a541: Accept verified streamed content-export archives when the Worker omits Content-Length. Continue checking a supplied length, enforcing the 16 MiB limit, and requiring a matching SHA-256 hash before returning the download.

## 6.5.0

### Minor Changes

- d0f8477: Add optional tenant-authorized cleanup for catalog print masters, paid files and expired uploads, plus product and inquiry removal controls. Keep storage manifests server-only, support retry after partial cleanup, and expose web-media cleanup through the existing host adapter. Hosts must deploy the matching CRM API/Worker contract and explicitly mount/configure the new handler before enabling these controls.

  Add reference-protected content history cleanup, orphan web-media cleanup support, and creator-controlled offboarding with 90-day retention and an explicit early-erasure choice for eligible CRM records. Preserve accepted quotes, signed contracts and payment/linked invoice history. Provider shutdown and complete tenant/account erasure remain separate operator work.

  Add the reusable server-only public-site gate for immediate client-site shutdown. Hosts check current tenant availability, fail closed, and avoid caching public responses; admin/auth and explicitly selected historical customer-service routes stay available.

  Add an optional on-demand website-content export on the dashboard, a same-origin authenticated server handler, and a portable content-export core shared with the operator command. Verify tenant inventory, retained media, archive hashes and unchanged source content before offering a download. Bound dashboard exports to 16 MiB, 100 files and 250 inventory records; larger sites use the resumable operator exporter. Hosts enable it only after deploying and verifying the matching Convex/CMS Worker contracts.

### Patch Changes

- 22d21b7: Keep a same-page retry link available when public-site availability fails closed. Preserve path/query, omit fragments and escape the absolute same-origin URL so retry cannot redirect to a protocol-relative destination or inject markup. No retained tenant content is rendered.

## 6.4.0

### Minor Changes

- 554182a: Show received payments, remaining balances, and overpayment review notices on
  invoices. Support editing and filtering partially paid invoices, use the
  authoritative invoice returned by compatible backends after edits, and count
  only unpaid balances in the dashboard's outstanding amount.

  Remaining-balance collection requires the coordinated invoice payment revision
  backend and hub release. Publish this package before adopting its exact version
  in a host; older mutation implementations that return no document remain usable.

## 6.3.0

### Minor Changes

- 1339a3c: Allow private catalog editor upload adapters on tenant-owned HTTPS origins. Hosts retain stored membership verification and distinct journal/storage credentials; Convex and the CMS Worker must explicitly register each tenant origin before activation.

## 6.2.0

### Minor Changes

- 6a42ebf: Support owner-only delivery-gallery file uploads through a host-resolved, signed upload policy. Hosts without the optional capability and verifier retain photo/video uploads. Render arbitrary files as file cards and skip image decoding for non-image originals.

## 6.1.2

### Patch Changes

- c8adfae: Keep an overdue invoice reminder bound to its original invoice when the modal closes during the pending update. Strengthen regression checks for reduced motion, invoice email recovery after close, and edited document email payloads.

## 6.1.1

### Patch Changes

- 65f0e67: Refresh the admin workspace and document editors with host-derived tactile controls, clearer page and media layouts, and compact mobile filters. Fix listbox pointer selection and quote/contract tab overflow. Add animated mobile dialog sheets with handle-only drag dismissal while preserving focus, scrolling, and existing close controls.

## 6.1.0

### Minor Changes

- 1af0fa8: Add optional compact blog authoring with automatic metadata and Site Settings owner bylines while preserving existing post metadata and SEO. Automatic excerpts retain their ownership across failed publication and reload so retries use the latest body; explicit full-mode summary edits remain custom. Add explicit URL generation without replacing custom slugs on title blur. Deploy the matching CRM API owner-author and automatic-excerpt contracts before enabling compact mode in a host.

### Patch Changes

- c362fe4: Connect the blog body image picker to bounded media-library pagination, including next/previous navigation and explicit loading-error recovery. Preserve unsaved post content, editor history and already-linked images while browsing library pages.

## 6.0.1

### Patch Changes

- 5ba30e3: Keep portfolio drafts, recovery data and asynchronous editor actions scoped to the selected gallery. Preserve unsaved work across navigation and ignore completed operations from a destroyed editor instance.

## 6.0.0

### Major Changes

- 1353cdc: CRM requires `api.crm.listClientsWithTags`, wired to the new paginated Convex query. Client lists use snapshot cursor pages of at most 50 rows with tags included, next/previous/refresh controls, and refresh after local mutations; detail tags/activity use reactive subscriptions instead of imperative reload caches. Existing `listClients` remains available for other consumers.

### Patch Changes

- 4b69d4d: Restore the previous body scroll policy when an admin or editor drawer closes or its layout unmounts, and preserve existing overflow styles while both drawers are closed.
- eabc891: Share modal keyboard, focus restoration and scroll cleanup between the Admin shell and media picker while preserving their styling and global toast access.
- 9f96fb8: Retry failed page-seen notification acknowledgements with bounded backoff while the page remains active. Cancel retry timers on navigation or layout teardown, and do not let a stale request schedule retries for a later visit.
- 6e984cb: Separate pure authored document-email rendering from durable send orchestration while preserving exact HTML, text, variable snapshots, and portal action placement.
- f0ffda1: Use one validated integer-cent invoice calculation across default and authored emails, invoice forms and displays, and pending dashboard totals. Positive fractional quantities are supported without a precision cap; each line is rounded before subtotal, then percentage tax is rounded once. Numeric form drafts convert unit dollar prices to cents first, show invalid values without crashing, and permit clearing tax to zero.
- c8041aa: Add previous and next navigation to the shared editor media picker, retaining one active library page plus existing attachment and local-upload reads. Bound library reads and require an explicit same-cursor retry if a reactive page becomes incomplete, rather than skipping unread assets. Show loading, retryable errors, and empty ready-image pages without hiding navigation to older assets. Preserve selected/deleting states and keyboard focus when navigation disables a control.
- 95de97d: Prevent authenticated delivery-gallery image responses from inheriting public Worker cache policies by enforcing `private, no-store` in the host proxy while preserving streamed bodies and image metadata.
- ed795d7: Remove the unused internal private-asset replacement capability projection while preserving configured uploads, publication guards and public host configuration.
- 64c21e0: Consolidate product artwork and download upload lifetimes in an internal session, preserving one-PUT verification, draft identity checks, and cancellation while discarding stale responses after navigation or teardown.
- 4282840: Keep quote conversion results, errors, and pending state attached to their initiating detail selection so closing, switching, or reopening a quote cannot receive an older conversion's UI updates.
- d979067: Remove three internal validation helpers with no production callers and their implementation-only tests. Public trimString and validateFilename exports and their behavior remain unchanged.
- 01bc881: Share editor web-media reads, uploaded-asset state and merge rules across About, Modeling, Portfolio and Product. Preserve picker scope, current query contracts and product navigation cleanup.
- a4ad205: Use precise package-local invoice and contract form payloads, share each document's create mutation mapping between draft and send actions, and remove duplicate contract form assembly. Preserve optional fields, fractional invoice calculations, cent conversions, and separate email overrides.

## 5.1.1

### Patch Changes

- 6b2c10e: Release AdminLayout and AuthGuard session subscriptions when their components are destroyed, preserving existing session and authorization behavior.

## 5.1.0

### Minor Changes

- 49e73e6: Reuse the shared accessible modal shell for email templates and platform-client details while preserving responsive sizing. Remove the unreachable platform-client creation dialog and direct users to operator onboarding.

  AdminModal adds an optional accessible label and CSS sizing overrides; existing defaults remain unchanged.

- f38bd95: Add the lightweight `@jessepomeroy/admin/theme` entry point for the existing `isDark` store. The root export remains available and shares the same store instance.

  The store now owns the document's dark class as well as preference persistence, so public and admin consumers stay synchronized without a mounted admin layout. Unrecognized preferences fall back to the system setting, and denied storage reads or writes no longer prevent theme initialization or switching. Server imports remain free of browser side effects.

### Patch Changes

- 017d50f: Apply client category/status filters in the CRM query and label bounded lists and partial statistics.
- d04bcd2: Remove the unsupported admin-email edit field from platform client details while retaining the read-only list.
- bda205c: Share email-template fields and preview between create and edit dialogs while preserving their separate lifecycle and save behavior.
- c015e53: Share identical input/focus styles across 13 components and field group/label styles across 10, retaining Svelte scoping, existing backgrounds and local layout overrides.
- 2c55c92: Share singleton-editor draft recovery and save coordination. Serialize saves with publication/discard, retain edits made during requests, and preserve device drafts across offline and storage failures.

## 5.0.3

### Patch Changes

- 6760d94: Keep Product Editor save, discard and restart results scoped to the operation
  that initiated them. Ignore late successes and errors after navigation, including
  returning to the same product, so they cannot overwrite current edits or another
  save's state. Preserve existing draft query-echo and conflict behavior.

## 5.0.2

### Patch Changes

- 6e449cf: Concentrate shared Product Editor draft-load initialization in one page-local
  function. Preserve distinct legacy, graph and no-editable-draft projections,
  query-update guards, local edits, publication and upload behavior.

## 5.0.1

### Patch Changes

- 051aeb7: Reuse the identical resolved and terminal email-recovery handling in invoice and
  contract pages. Preserve exact-attempt cleanup, newer-attempt and selected-document
  guards, and status updates; quote-specific recovery feedback is unchanged.

## 5.0.0

### Major Changes

- fb548df: Remove retired Sanity project fields, Studio links and `AdminConfig.sanityStudioUrl`.
  Platform-client create/edit forms now expose only current platform fields; the
  public `PlatformClient` type no longer includes `sanityProjectId`. Remove those
  two properties from host configuration and client objects when upgrading.
  Existing imported revision provenance remains supported.

## 4.0.0

### Major Changes

- 4507b0b: Keep server-only configuration, handlers, and provider clients exclusively on
  the `@jessepomeroy/admin/server` export. Browser consumers continue to use the
  package root.

### Patch Changes

- b30bc84: Keep product draft and publish actions in one stable header position, and align
  variant removal controls with their availability controls.
