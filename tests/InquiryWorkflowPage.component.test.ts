import { afterEach, expect, it, vi } from "vitest";
import { mount, tick, unmount } from "svelte";
import Harness from "./InquiryWorkflowPageHarness.svelte";
import { queryClient } from "./controlledQueryClient";

vi.mock("../src/lib/config", async () => {
	const { makeFunctionReference } = await import("convex/server");
	const { inquiryFixtureConfig } = await import("./fixtures/inquiries/config");
	const inquiries = {
		...inquiryFixtureConfig.api.inquiries,
		getWorkflow: makeFunctionReference<"query">("inquiries:getWorkflow"),
		clientOptions: makeFunctionReference<"query">("inquiries:clientOptions"),
		linkClient: makeFunctionReference<"mutation">("inquiries:linkClient"),
		updateFollowUp: makeFunctionReference<"mutation">("inquiries:updateFollowUp"),
	};
	return { getAdminConfig: () => ({ ...inquiryFixtureConfig, api: { inquiries } }) };
});
vi.mock("../src/lib/adminClient", async () => {
	const { useAdminClient } = await import("./stubs/contextAdminClient");
	return { useAdminClient };
});

const listName = "inquiries:listPaginated";
const inquiry = (id: string, status: "new" | "read" = "new") => ({
	_id: id, _creationTime: 1, siteUrl: "example.test", name: id,
	email: `${id}@example.test`, message: `Message from ${id}`, status,
});
const page = (rows: ReturnType<typeof inquiry>[]) => ({ page: rows, continueCursor: "", isDone: true });

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
	if (component) await unmount(component);
	component = undefined;
	document.body.replaceChildren();
});

function button(label: string) {
	const found = [...document.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
	if (!found) throw new Error(`Missing button: ${label}`);
	return found;
}

/**
 * Answers come from Convex's local cache, so they settle without a turn of the
 * event loop. An endless reload would hang the test run just as it hangs the
 * tab, so reads past the cap never settle.
 */
async function openInquiry() {
	const reads: Record<string, number> = {};
	const queries = queryClient(() => null, (name, args) => {
		reads[name] = (reads[name] ?? 0) + 1;
		if (reads[name] > 20) return new Promise(() => {});
		return name === "inquiries:getWorkflow"
			? { inquiry: inquiry(String(args.id)), client: null }
			: { page: [], continueCursor: "", isDone: true };
	});
	component = mount(Harness, { target: document.body, props: { client: queries.client } });
	await tick();
	queries.emit(queries.latest(listName), page([inquiry("alpha"), inquiry("beta")]));
	await tick();
	const row = [...document.querySelectorAll("tbody tr")].find((entry) => entry.textContent?.includes("alpha"));
	row?.querySelector("button")?.click();
	await vi.waitFor(() => expect(document.querySelector("textarea")).not.toBeNull());
	return { queries, reads };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

it("does not reload the workflow in a loop while the list refreshes after a status change", async () => {
	const { reads } = await openInquiry();
	button("mark read").click();
	// The refreshed list has not arrived yet, so the open inquiry is not in it.
	await settle();
	expect(reads).toEqual({ "inquiries:getWorkflow": 1, "inquiries:clientOptions": 1 });
	expect(document.querySelector("textarea")).not.toBeNull();
});

it("keeps unsaved notes when the list updates behind the open inquiry", async () => {
	const { queries, reads } = await openInquiry();
	const notes = document.querySelector("textarea")!;
	notes.value = "Send the estimate";
	notes.dispatchEvent(new Event("input", { bubbles: true }));
	queries.emit(queries.latest(listName), page([inquiry("gamma"), inquiry("alpha"), inquiry("beta")]));
	await settle();
	expect(document.querySelector("textarea")?.value).toBe("Send the estimate");
	expect(reads["inquiries:getWorkflow"]).toBe(1);
});

it("offers a new lead in the client list without reopening the inquiry", async () => {
	const { reads } = await openInquiry();
	button("create lead from inquiry").click();
	await settle();
	expect(reads).toEqual({ "inquiries:getWorkflow": 2, "inquiries:clientOptions": 2 });
});
