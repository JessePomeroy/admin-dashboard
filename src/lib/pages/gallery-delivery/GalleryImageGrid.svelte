<script lang="ts">
import { untrack } from "svelte";
import { useAdminClient } from "../../adminClient";
import { getAdminConfig } from "../../config";
import { toId } from "../../utils";
import { logger } from "../../logger";
import { addToast } from "../../toast";
import { dndzone } from "svelte-dnd-action";
import type { GalleryImage } from "../../types";
import {
	galleryFileExtension,
	isBrowserPreviewableGalleryFile,
} from "../../galleryUploadPolicy";

let { images, galleryId, coverImageKey, knownImageCount, onchange }: {
	images: GalleryImage[];
	galleryId: string;
	coverImageKey?: string;
	knownImageCount?: number;
	onchange: () => void;
} = $props();

const config = getAdminConfig();
const { api } = config;
const galleryApi = api.galleryDelivery!;
const client = useAdminClient();

// Drawing thousands of files at once freezes the page. The rest follows while scrolling.
const FILES_PER_STEP = 120;
let drawn = $state(FILES_PER_STEP);

// Local copy of the files drawn so far, for drag-and-drop reordering
let items = $state<(GalleryImage & { id: string })[]>([]);
let deletingId = $state<string | null>(null);

const withDragId = (img: GalleryImage) => ({ ...img, id: img._id as string });

// Sync from props whenever images change
$effect(() => {
	items = images.slice(0, untrack(() => drawn)).map(withDragId);
});

// Added at the end, so that a file being dragged keeps its place.
function drawMore() {
	items = [...items, ...images.slice(drawn, drawn + FILES_PER_STEP).map(withDragId)];
	drawn += FILES_PER_STEP;
}

function whenNear(end: HTMLElement) {
	const observer = new IntersectionObserver((entries) => {
		if (entries.some((entry) => entry.isIntersecting)) drawMore();
	});
	observer.observe(end);
	return { destroy: () => observer.disconnect() };
}

function thumbUrl(image: GalleryImage): string {
	const thumbKey = image.r2Key.replace("/original/", "/thumb/");
	return `/api/admin/galleries/image?key=${encodeURIComponent(thumbKey)}`;
}

function canPreview(image: GalleryImage): boolean {
	return isBrowserPreviewableGalleryFile(image.filename);
}

function fileLabel(image: GalleryImage): string {
	return galleryFileExtension(image.filename).replace(".", "") || "file";
}

function isCover(image: GalleryImage): boolean {
	return !!coverImageKey && image.r2Key === coverImageKey;
}

function handleDndConsider(e: CustomEvent<{ items: typeof items }>) {
	items = e.detail.items;
}

async function handleDndFinalize(e: CustomEvent<{ items: typeof items }>) {
	// The dropped list is up to 200 ms old, so files drawn since then are missing from it as well.
	const placed = new Set(e.detail.items.map((item) => item._id));
	const isLeftOut = (image: GalleryImage) => !placed.has(image._id);
	items = [...e.detail.items, ...images.slice(0, drawn).filter(isLeftOut).map(withDragId)];

	// Save the order of the whole gallery to Convex, also of the files not drawn yet
	const updates = [...e.detail.items, ...images.filter(isLeftOut)].map((item, index) => ({
		id: toId(item._id),
		order: index,
	}));
	await client.mutation(galleryApi.reorderImages, { updates });
	onchange();
}

async function handleSetCover(image: GalleryImage) {
	await client.mutation(galleryApi.update, {
		id: toId(galleryId),
		siteUrl: config.siteUrl,
		coverImageKey: image.r2Key,
	});
	onchange();
}

async function handleDelete(image: GalleryImage) {
	if (deletingId !== null) return;
	deletingId = image._id;
	try {
		const response = await fetch("/api/admin/galleries/delete", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ r2Key: image.r2Key }),
		});
		if (!response.ok) throw new Error("Gallery storage cleanup failed");
		// Retain the management record until storage confirms cleanup, so a
		// failed request can be retried against the same idempotent target.
		await client.mutation(galleryApi.removeImage, { id: toId(image._id), siteUrl: config.siteUrl });
		onchange();
	} catch (err) {
		logger.warn("Failed to delete gallery file:", err);
		addToast("Could not delete this file. Try again.");
	} finally {
		deletingId = null;
	}
}
</script>

{#if images.length === 0}
	<p class="empty">
		{knownImageCount && knownImageCount > 0
			? `loading ${knownImageCount} uploaded file${knownImageCount !== 1 ? "s" : ""}...`
			: "no files uploaded yet"}
	</p>
{:else}
	<div class="files">
		<div
			class="grid"
			use:dndzone={{ items, flipDurationMs: 200, type: "gallery-images", dropTargetStyle: { outline: "2px dashed var(--admin-accent)" } }}
			onconsider={handleDndConsider}
			onfinalize={handleDndFinalize}
		>
			{#each items as image (image.id)}
				<div class="grid-item" class:is-cover={isCover(image)}>
					{#if isCover(image)}
						<span class="cover-badge">cover</span>
					{/if}
					{#if canPreview(image)}
						<img src={thumbUrl(image)} alt={image.filename} loading="lazy" />
					{:else}
						<div class="file-tile" aria-label={image.filename}>
							<span>{fileLabel(image)}</span>
						</div>
					{/if}
					<div class="overlay">
						<span class="filename">{image.filename}</span>
						<div class="item-actions">
							{#if !isCover(image) && canPreview(image)}
								<button onclick={() => handleSetCover(image)}>set cover</button>
							{/if}
							<button class="delete-btn" disabled={deletingId !== null} onclick={() => handleDelete(image)}>{deletingId === image._id ? "deleting..." : "delete"}</button>
						</div>
					</div>
				</div>
			{/each}
		</div>
		{#if drawn < images.length}
			{#key drawn}<div class="near-end" use:whenNear></div>{/key}
		{/if}
	</div>
	<p class="drag-hint">drag to reorder</p>
{/if}

<style>
	.files {
		position: relative;
	}

	/* Reaches up from the end of the grid, so the next files are drawn before they are needed. */
	.near-end {
		position: absolute;
		bottom: 0;
		width: 1px;
		height: min(1200px, 100%);
		visibility: hidden;
		pointer-events: none;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
		gap: 8px;
		border-radius: 8px;
		padding: 4px;
	}

	.grid-item {
		position: relative;
		aspect-ratio: 1;
		overflow: hidden;
		border-radius: 6px;
		border: 1px solid var(--admin-border);
		cursor: grab;
	}

	.grid-item:active {
		cursor: grabbing;
	}

	.grid-item.is-cover {
		border: 2px solid var(--admin-accent);
	}

	.cover-badge {
		position: absolute;
		top: 6px;
		left: 6px;
		z-index: 2;
		padding: 2px 8px;
		background: var(--admin-accent);
		color: var(--admin-bg);
		font-size: 0.64rem;
		font-weight: 600;
		border-radius: 4px;
		letter-spacing: 0.03em;
	}

	.grid-item img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.file-tile {
		width: 100%;
		height: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		background: color-mix(in srgb, var(--admin-surface-raised) 78%, var(--admin-accent));
		color: var(--admin-heading);
		text-transform: uppercase;
		font-size: 0.9rem;
		letter-spacing: 0.08em;
	}

	.file-tile span {
		padding: 6px 10px;
		border: 1px solid var(--admin-border-strong);
		border-radius: 4px;
	}

	.overlay {
		position: absolute;
		inset: 0;
		background: linear-gradient(transparent 40%, var(--admin-bg, rgba(0, 0, 0, 0.75)));
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		padding: 8px;
		opacity: 0;
		transition: opacity 0.15s;
	}

	.grid-item:hover .overlay,
	.grid-item:focus-within .overlay {
		opacity: 1;
	}

	.filename {
		font-size: 0.66rem;
		color: var(--admin-heading);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		margin-bottom: 4px;
	}

	.item-actions {
		display: flex;
		gap: 4px;
	}

	.item-actions button {
		padding: 3px 8px;
		background: var(--admin-surface-raised);
		border: 1px solid var(--admin-border);
		border-radius: 3px;
		color: var(--admin-text);
		font-size: 0.64rem;
		cursor: pointer;
		transition: background 0.12s;
	}

	.item-actions button:hover {
		background: var(--admin-accent);
		color: var(--admin-bg);
		border-color: var(--admin-accent);
	}

	.delete-btn:hover {
		background: var(--status-rose) !important;
		border-color: var(--status-rose) !important;
	}

	.drag-hint {
		font-size: 0.72rem;
		color: var(--admin-text-subtle);
		margin: 4px 0 0;
	}

	.empty {
		color: var(--admin-text-subtle);
		font-size: 0.82rem;
	}
</style>
