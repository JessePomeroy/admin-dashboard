import { mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import Harness from "./EditorMediaPaginationHarness.svelte";
import type { PortfolioMediaAsset, PortfolioMediaPage } from "../src/lib/portfolioEditor";
import type { createEditorMedia } from "../src/lib/editorMedia.svelte";
import { queryClient } from "./controlledQueryClient";

function asset(id: string, status: PortfolioMediaAsset["status"] = "ready"): PortfolioMediaAsset {
	return {
		_id: id, assetId: id, originalFilename: `${id}.jpg`, status, createdAt: 1,
		source: { contentType: "image/jpeg", sizeBytes: 10, width: 10, height: 10 },
		derivatives: { thumb: { key: id, width: 10, height: 10 }, card: { key: id, width: 10, height: 10 } },
	};
}

function page(assets: PortfolioMediaAsset[], continueCursor = ""): PortfolioMediaPage {
	return { page: assets, continueCursor, isDone: !continueCursor };
}

let component: ReturnType<typeof mount> | undefined;

afterEach(async () => {
	if (component) await unmount(component);
	component = undefined;
	document.body.replaceChildren();
});

async function render(includeAttachments = false, pausesLibrary = false) {
	const queries = queryClient();
	const choose = vi.fn();
	component = mount(Harness, { target: document.body, props: { client: queries.client, includeAttachments, pausesLibrary, onChoose: choose } });
	await tick();
	const media: ReturnType<typeof createEditorMedia> = component.media;
	return { queries, choose, media };
}

function button(label: string) {
	const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
		.find(entry => entry.textContent?.trim() === label);
	if (!found) throw new Error(`Missing button: ${label}`);
	return found;
}

describe("editor media page navigation", () => {
	it("requests one page at a time, ignores a late old-page result, and chooses an older asset", async () => {
		const { queries, choose, media } = await render();
		const first = queries.latest();
		expect(first.args).toEqual({ siteUrl: "example.test", paginationOpts: { numItems: 100, maximumRowsRead: 100, cursor: null, id: 0 } });
		expect(document.body.textContent).toContain("Loading media");
		expect(button("next").disabled).toBe(true);
		queries.emit(first, page([asset("newest")], "older-cursor"));
		queries.emit(queries.latest("media:placed"), [asset("attached")]);
		await tick();
		expect(button("previous").disabled).toBe(true);
		media.pagination!.next(); media.pagination!.next();
		expect(media.pagination!.pageNumber).toBe(2);
		await tick();
		const second = queries.latest();
		expect(second.args.paginationOpts).toEqual({ numItems: 100, maximumRowsRead: 100, cursor: "older-cursor", id: 0 });
		expect(first.active).toBe(false);
		expect(queries.subscriptions.filter(entry => entry.name === "media:list" && entry.active)).toHaveLength(1);
		expect(media.ready).toEqual([]);
		first.result(page([asset("late-newest")], "wrong-cursor")); await tick();
		expect(media.ready).toEqual([]);
		expect(document.body.textContent).not.toContain("late-newest.jpg");
		queries.emit(second, page([asset("older")])); await tick();
		expect(button("next").disabled).toBe(true);
		expect(button("previous").disabled).toBe(false);
		button("add").click(); await tick();
		expect(choose).toHaveBeenCalledExactlyOnceWith(asset("older"));
		expect(button("added").disabled).toBe(true);
		expect(queries.latest("media:placed").args.ids).toEqual(["attached", "older"]);
		button("previous").click(); await tick();
		expect(queries.latest().args.paginationOpts?.cursor).toBeNull();
		expect(media.pagination!.pageNumber).toBe(1);
		expect(media.ready.map(entry => entry._id)).toEqual(["newest"]);
		expect(queries.subscriptions.filter(entry => entry.name === "media:list" && entry.active)).toHaveLength(1);
	});

	it("keeps next-page navigation available when a whole page is deleting", async () => {
		const { queries } = await render();
		queries.emit(queries.latest(), page([asset("deleting", "deleting")], "next-ready")); await tick();
		expect(document.body.textContent).toContain("No ready media on this page");
		expect(document.querySelectorAll("li")).toHaveLength(0);
		expect(button("next").disabled).toBe(false);
		button("next").click(); await tick();
		queries.emit(queries.latest(), page([asset("ready")])); await tick();
		expect(document.body.textContent).toContain("ready.jpg");
		expect(button("add").disabled).toBe(false);
	});

	it("retries a failed page without losing its cursor and can return to the previous page", async () => {
		const { queries, media } = await render();
		queries.emit(queries.latest(), page([asset("first")], "second")); await tick();
		button("next").click(); await tick();
		const failed = queries.latest();
		queries.emit(failed, new Error("unavailable")); await tick();
		expect(document.querySelector('[role="alert"]')?.textContent).toContain("Unable to load this media page");
		expect(document.body.textContent).not.toContain("No ready media");
		expect(button("previous").disabled).toBe(false);
		button("retry").click(); await tick();
		const retry = queries.latest();
		expect(retry.args.paginationOpts).toEqual({ numItems: 100, maximumRowsRead: 100, cursor: "second", id: 1 });
		expect(media.pagination!.pageNumber).toBe(2);
		queries.emit(retry, page([asset("recovered")])); await tick();
		failed.error(new Error("late error")); await tick();
		expect(document.querySelector('[role="alert"]')).toBeNull();
		expect(document.body.textContent).toContain("recovered.jpg");
		button("previous").click(); await tick();
		expect(queries.latest().args.paginationOpts).toEqual({ numItems: 100, maximumRowsRead: 100, cursor: null, id: 1 });
	});

	it("does not adopt incomplete split pages or automatically retry; explicit retry starts at the same cursor", async () => {
		const { queries, media } = await render();
		queries.emit(queries.latest(), page([asset("first")], "second")); await tick();
		button("next").click(); await tick();
		const split = { ...page([asset("incomplete")], "skips-unread-assets"), pageStatus: "SplitRequired" };
		queries.emit(queries.latest(), split); await tick();
		expect(media.ready).toEqual([]);
		expect(button("next").disabled).toBe(true);
		expect(button("previous").disabled).toBe(false);
		expect(document.querySelector('[role="alert"]')).not.toBeNull();
		const requestCount = queries.subscriptions.length;
		await tick(); await tick();
		expect(queries.subscriptions).toHaveLength(requestCount);
		button("retry").click(); await tick();
		expect(queries.latest().args.paginationOpts).toEqual({ numItems: 100, maximumRowsRead: 100, cursor: "second", id: 1 });
		queries.emit(queries.latest(), split); await tick();
		expect(queries.subscriptions).toHaveLength(requestCount + 1);
		expect(button("next").disabled).toBe(true);
		button("retry").click(); await tick();
		expect(queries.latest().args.paginationOpts?.id).toBe(2);
		queries.emit(queries.latest(), page([asset("safe-page")], "safe-next")); await tick();
		expect(media.ready.map(entry => entry._id)).toEqual(["safe-page"]);
		button("next").click(); await tick();
		expect(queries.latest().args.paginationOpts?.cursor).toBe("safe-next");
	});

	it("preserves attachment precedence and local uploads across pages and status updates", async () => {
		const { queries, media } = await render(true);
		queries.emit(queries.latest(), page([asset("duplicate"), asset("first")], "second"));
		queries.emit(queries.latest("media:placed"), [asset("attached"), asset("duplicate", "deleting")]);
		media.addUpload(asset("duplicate"));
		media.addUpload(asset("upload")); await tick();
		expect(media.ready.map(entry => entry._id)).toEqual(["upload", "first", "attached"]);
		expect(media.byId.get("duplicate")?.status).toBe("deleting");
		button("next").click(); await tick();
		queries.emit(queries.latest(), page([asset("older")])); await tick();
		expect(media.ready.map(entry => entry._id)).toEqual(["upload", "older", "attached"]);
		expect(media.byId.has("first")).toBe(false);
		expect(media.byId.get("duplicate")?.status).toBe("deleting");
		queries.emit(queries.latest(), page([asset("older", "deleting")])); await tick();
		expect(media.ready.map(entry => entry._id)).toEqual(["upload", "attached"]);
		media.resetUploads(); await tick();
		expect(media.byId.has("upload")).toBe(false);
		expect(media.byId.has("attached")).toBe(true);
		component!.setReferences(["replacement", "replacement"]); await tick();
		expect(queries.latest("media:placed").args.ids).toEqual(["replacement"]);
	});

	it("keeps one attachment subscription while form edits leave the attached files alone", async () => {
		const { queries, media } = await render();
		const placed = () => queries.subscriptions.filter(entry => entry.name === "media:placed");
		component!.setReferences(["first", "second"]); await tick();
		queries.emit(queries.latest("media:placed"), [asset("first"), asset("second")]); await tick();
		const settled = placed().length;
		// Typing a caption replaces the photo list, so the editor hands over a new, equal array.
		for (let key = 0; key < 20; key++) {
			component!.setReferences(["first", "second"]); await tick();
			expect([...media.byId.keys()]).toEqual(expect.arrayContaining(["first", "second"]));
		}
		expect(placed()).toHaveLength(settled);
		expect(placed().filter(entry => entry.active)).toHaveLength(1);

		// Adding, reordering and removing files still ask for the new list.
		for (const ids of [["first", "second", "third"], ["third", "first", "second"], []]) {
			component!.setReferences(ids); await tick();
			expect(queries.latest("media:placed").args).toEqual({ siteUrl: "example.test", ids });
			expect(placed().filter(entry => entry.active)).toHaveLength(1);
		}
		expect(placed()).toHaveLength(settled + 3);
	});

	it("attaches files whose records are in hand without reloading the others", async () => {
		const { queries, media } = await render();
		const placed = () => queries.subscriptions.filter(entry => entry.name === "media:placed");
		component!.setReferences(["first", "second"]); await tick();
		queries.emit(queries.latest("media:placed"), [asset("first"), asset("second")]); await tick();
		const settled = placed().length;
		const attached = ["first", "second"];
		for (const id of ["new-1", "new-2", "new-3"]) {
			media.addUpload(asset(id));
			attached.push(id);
			component!.setReferences([...attached]); await tick();
			expect([...media.byId.keys()]).toEqual(expect.arrayContaining(attached));
		}
		expect(placed()).toHaveLength(settled);

		// A file that is already attached stays on the live query, so its status still updates.
		media.addUpload(asset("first")); await tick();
		expect(placed()).toHaveLength(settled);
		queries.emit(queries.latest("media:placed"), [asset("first", "deleting"), asset("second")]); await tick();
		expect(media.byId.get("first")?.status).toBe("deleting");

		// Starting over asks for everything that is attached.
		media.resetUploads(); await tick();
		expect(queries.latest("media:placed").args.ids).toEqual(attached);
	});

	it("keeps thumbnails while a changed list loads, and still reports a failure", async () => {
		const { queries, media } = await render();
		component!.setReferences(["first", "second", "third"]); await tick();
		queries.emit(queries.latest("media:placed"), [asset("first"), asset("second"), asset("third")]); await tick();
		component!.setReferences(["first", "third"]); await tick();
		expect(queries.latest("media:placed").args.ids).toEqual(["first", "third"]);
		expect([...media.byId.keys()]).toEqual(expect.arrayContaining(["first", "third"]));
		queries.emit(queries.latest("media:placed"), [asset("first"), asset("third")]); await tick();
		expect([...media.byId.keys()]).toEqual(["first", "third"]);
		component!.setReferences(["first", "third", "unknown"]); await tick();
		queries.emit(queries.latest("media:placed"), new Error("Media asset not found")); await tick();
		expect(media.error?.message).toBe("Media asset not found");
	});

	it("pauses the library after an upload until the picker opens, and keeps its page", async () => {
		const { queries, media, choose } = await render(false, true);
		const live = () => queries.subscriptions.filter(entry => entry.name === "media:list" && entry.active);
		queries.emit(queries.latest("media:list"), page([asset("newest")], "older-cursor")); await tick();
		button("next").click(); await tick();
		queries.emit(queries.latest("media:list"), page([asset("older")])); await tick();
		button("add").click(); await tick();
		expect(choose).toHaveBeenCalledExactlyOnceWith(asset("older"));

		// Choosing from the library does not change it, so it stays loaded for the next choice.
		media.addUpload(asset("older"));
		component!.setOpen(false); await tick();
		expect(live()).toHaveLength(1);
		component!.setOpen(true); await tick();
		expect(document.body.textContent).toContain("older.jpg");
		component!.setOpen(false); await tick();

		media.addUpload(asset("uploaded")); await tick();
		expect(live()).toHaveLength(0);
		expect(media.byId.has("uploaded")).toBe(true);
		component!.setOpen(true); await tick();
		expect(live()).toHaveLength(1);
		expect(live()[0].args.paginationOpts?.cursor).toBe("older-cursor");
		expect(media.pagination!.pageNumber).toBe(2);
		queries.emit(live()[0], page([asset("older")])); await tick();
		component!.setOpen(false); await tick();
		expect(live()).toHaveLength(1);
	});

	it("keeps reading the library when no other query supplies thumbnails or no picker state is given", async () => {
		const { queries, media } = await render();
		component!.setOpen(false); await tick();
		media.addUpload(asset("uploaded")); await tick();
		expect(queries.subscriptions.filter(entry => entry.name === "media:list" && entry.active)).toHaveLength(1);
	});

	it("keeps keyboard focus inside the picker when paging disables the focused control", async () => {
		const opener = document.createElement("button");
		document.body.append(opener); opener.focus();
		const { queries } = await render();
		queries.emit(queries.latest(), page([asset("first")], "second")); await tick();
		const close = button("close");
		const next = button("next");
		expect(document.activeElement).toBe(close);
		close.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
		expect(document.activeElement).toBe(next);
		next.click(); await tick();
		expect(next.disabled).toBe(true);
		next.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
		expect(document.activeElement).toBe(close);
		close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await tick();
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		expect(document.activeElement).toBe(opener);
		await unmount(component!); component = undefined;
		expect(queries.subscriptions.every(entry => !entry.active)).toBe(true);
	});
});
