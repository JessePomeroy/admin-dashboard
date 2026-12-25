// @vitest-environment jsdom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGalleryUploadController } from "../src/lib/pages/gallery-delivery/galleryUploadController";
import type { GalleryStoragePort } from "../src/lib/pages/gallery-delivery/galleryStoragePort";
import { queryClient } from "./controlledQueryClient";
import Harness from "./GalleryImageListHarness.svelte";

let component: ReturnType<typeof mount> | undefined;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
	if (component) await unmount(component);
	component = undefined;
	document.body.replaceChildren();
	vi.useRealTimers();
});

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ _id: `image-${index}` }));
const photos = (count: number) => Array.from({ length: count }, (_, index) => new File(["x"], `new-${index}.jpg`, { type: "image/jpeg" }));

function render() {
	const queries = queryClient();
	const waiting: (() => void)[] = [];
	let registered = 0;
	const storage = {
		startUploadSession: async () => ({ token: "session", expiresAt: Date.now() + 86_400_000 }),
		presign: async ({ filename }: { filename: string }) => ({ r2Key: filename, uploadUrl: "/put", uploadToken: "token" }),
		uploadFile: () => new Promise<void>((resolve) => { waiting.push(resolve); }),
		process: async () => {},
		delete: async () => {},
	};
	const controller = createGalleryUploadController({
		// Only the upload steps this batch reaches are implemented.
		storage: storage as unknown as GalleryStoragePort,
		siteUrl: "site.example", galleryId: "gallery-1", maxConcurrent: 1,
		addImage: async () => `added-${registered++}`,
		removeImage: async () => {},
		getImageDimensions: async () => ({ width: 1, height: 1 }),
	});
	component = mount(Harness, { target: document.body, props: { client: queries.client, controller } });
	flushSync();
	const settle = async () => { await vi.advanceTimersByTimeAsync(0); flushSync(); };
	return {
		queries, controller, settle,
		reads: () => queries.subscriptions.length,
		live: () => queries.subscriptions.filter((entry) => entry.active).length,
		shown: () => Number(document.querySelector("p")!.textContent),
		async send(count: number) { queries.emit(queries.latest("galleries:getImages"), rows(count)); await settle(); },
		async finishOne() { waiting.shift()!(); await settle(); },
		async pass(ms: number) { queries.forgetClosed(); await vi.advanceTimersByTimeAsync(ms); flushSync(); },
	};
}

it("reads a large gallery at intervals while files upload, and once more at the end", async () => {
	const view = render();
	await view.send(60);
	expect([view.reads(), view.live()]).toEqual([1, 1]);
	view.controller.addFiles(photos(4)); await view.settle();
	expect(view.live()).toBe(0);
	expect(view.shown()).toBe(60);

	await view.finishOne(); await view.finishOne();
	expect(view.reads()).toBe(1);
	await view.pass(30_000);
	expect([view.reads(), view.live()]).toEqual([2, 1]);
	// The list stays on screen while the new one loads.
	expect(view.shown()).toBe(60);
	await view.send(62);
	expect([view.shown(), view.live()]).toEqual([62, 0]);

	// Nothing landed since, so there is nothing new to read.
	await view.pass(90_000);
	expect(view.reads()).toBe(2);

	await view.finishOne(); await view.finishOne();
	expect([view.reads(), view.live()]).toEqual([3, 1]);
	await view.send(64);
	expect([view.shown(), view.live()]).toEqual([64, 1]);
});

it("stays live for a few seconds after the owner changes the gallery during an upload", async () => {
	const view = render();
	await view.send(60);
	view.controller.addFiles(photos(3)); await view.settle();
	expect(view.live()).toBe(0);
	// The closed query's old result is still cached here, and must not count as the new list.
	component!.list.edited(); await view.settle();
	expect([view.reads(), view.live()]).toEqual([2, 1]);
	await view.send(59);
	expect([view.shown(), view.live()]).toEqual([59, 1]);
	await view.pass(10_000);
	expect([view.shown(), view.live()]).toEqual([59, 0]);

	await view.finishOne();
	view.controller.toggleSelected(view.controller.getSnapshot().files[0].id);
	const deletion = view.controller.deleteSelectedFiles(); await view.settle(); await deletion; await view.settle();
	expect([view.reads(), view.live()]).toEqual([3, 1]);
});

it("reads live while uploads are paused", async () => {
	const view = render();
	await view.send(60);
	view.controller.addFiles(photos(2)); await view.settle();
	expect(view.live()).toBe(0);
	view.controller.pauseUploads(); await view.settle();
	expect(view.live()).toBe(1);
	expect(view.shown()).toBe(60);
	await view.finishOne();
});

it("keeps small galleries live during an upload, and never shows another gallery's files", async () => {
	const view = render();
	await view.send(3);
	view.controller.addFiles(photos(2)); await view.settle();
	expect([view.reads(), view.live()]).toEqual([1, 1]);
	await view.send(60);
	expect(view.live()).toBe(0);
	component!.setGallery("gallery-2"); await view.settle();
	expect(view.shown()).toBe(0);
	expect(view.queries.latest("galleries:getImages").args).toEqual({ galleryId: "gallery-2" });
});
