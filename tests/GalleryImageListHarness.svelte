<script lang="ts">
import type { ConvexClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { setConvexClientContext } from "convex-svelte";
import { untrack } from "svelte";
import { createGalleryImageList } from "../src/lib/pages/gallery-delivery/galleryImageList.svelte";
import type { GalleryUploadController, GalleryUploadSnapshot } from "../src/lib/pages/gallery-delivery/galleryUploadController";

let { client, controller }: { client: ConvexClient; controller: GalleryUploadController } = $props();
setConvexClientContext(untrack(() => client));
let galleryId = $state("gallery-1");
let uploads = $state.raw<GalleryUploadSnapshot>(untrack(() => controller.getSnapshot()));
$effect(() => controller.subscribe((snapshot) => { uploads = snapshot; }));
export const list = createGalleryImageList({
	query: makeFunctionReference<"query">("galleries:getImages"),
	galleryId: () => galleryId,
	uploads: () => uploads,
});
export function setGallery(id: string) { galleryId = id; }
</script>

<p>{list.images.length}</p>
