import { useQuery } from "convex-svelte";
import type { FunctionReference } from "convex/server";
import { onDestroy, untrack } from "svelte";
import type { GalleryImage } from "../../types";
import type { GalleryUploadSnapshot } from "./galleryUploadController";

const HOLD_FROM_IMAGES = 50;
const UPLOAD_REFRESH_MS = 30_000;
const EDITING_MS = 10_000;

/**
 * Reads one gallery's files. The backend sends the whole list after every change,
 * so while a batch uploads into a larger gallery the list is read at intervals instead.
 */
export function createGalleryImageList(options: {
	query: FunctionReference<"query">;
	galleryId: () => string;
	uploads: () => GalleryUploadSnapshot;
}) {
	let last = $state.raw<{ galleryId: string; images: GalleryImage[] } | null>(null);
	let readWanted = $state(false);
	let editing = $state(false);
	const known = $derived(last?.galleryId === options.galleryId() ? last.images : []);
	const uploading = $derived.by(() => {
		const { files, paused } = options.uploads();
		return !paused && files.some((file) => file.status !== "done" && file.status !== "error");
	});
	const holding = $derived(uploading && !readWanted && !editing && known.length >= HOLD_FROM_IMAGES);
	const query = useQuery(options.query, () => holding ? "skip" : { galleryId: options.galleryId() });
	const received = $derived(query.data as GalleryImage[] | undefined);

	$effect(() => {
		if (!received) return;
		last = { galleryId: untrack(options.galleryId), images: received };
		readWanted = false;
	});

	// Reopening a query can briefly return its old result, so one read is not enough after an edit.
	let editingTimer: ReturnType<typeof setTimeout> | undefined;
	function edited() {
		readWanted = true;
		editing = true;
		clearTimeout(editingTimer);
		editingTimer = setTimeout(() => { editing = false; }, EDITING_MS);
	}
	onDestroy(() => clearTimeout(editingTimer));

	$effect(() => {
		if (!uploading) return;
		let seen = untrack(options.uploads).completedCount;
		const timer = setInterval(() => {
			const { completedCount } = options.uploads();
			if (completedCount === seen) return;
			seen = completedCount;
			readWanted = true;
		}, UPLOAD_REFRESH_MS);
		return () => clearInterval(timer);
	});

	// Files deleted from the upload queue leave the gallery too.
	const accepted = $derived(options.uploads().acceptedFileCount);
	let lastAccepted = 0;
	$effect(() => {
		if (accepted < lastAccepted) edited();
		lastAccepted = accepted;
	});

	return {
		get images() { return received ?? known; },
		/** Call after the owner changes the files. The list then stays live for a few seconds. */
		edited,
	};
}
