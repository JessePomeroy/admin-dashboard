import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	GalleryProcessingBusyError,
	type GalleryStoragePort,
} from "../src/lib/pages/gallery-delivery/galleryStoragePort";
import {
	createGalleryUploadController,
	type GalleryUploadSnapshot,
} from "../src/lib/pages/gallery-delivery/galleryUploadController";

function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function file(name: string, size = 4, type = "image/jpeg"): File {
	return new File(["x".repeat(size)], name, { type });
}

function createStorage(overrides: Partial<GalleryStoragePort> = {}): GalleryStoragePort {
	return {
		startUploadSession: vi.fn(async () => ({
			token: "session-token",
			expiresAt: Date.now() + 600_000,
		})),
		presign: vi.fn(async (input) => ({
			r2Key: `site/gallery/original/${input.filename}`,
			uploadUrl: `/upload/${input.filename}`,
		})),
		uploadFile: vi.fn(async () => {}),
		process: vi.fn(async () => {}),
		delete: vi.fn(async () => {}),
		...overrides,
	};
}

function createController(
	options: {
		checkpoint?: Parameters<typeof createGalleryUploadController>[0]["checkpoint"];
		storage?: GalleryStoragePort;
		maxConcurrent?: number;
		randomId?: () => string;
		addImage?: ReturnType<typeof vi.fn>;
		removeImage?: ReturnType<typeof vi.fn>;
		getImageDimensions?: ReturnType<typeof vi.fn>;
		onupload?: ReturnType<typeof vi.fn>;
		onchange?: (snapshot: GalleryUploadSnapshot) => void;
		uploadPolicy?: () => "media" | "all-files";
	} = {},
) {
	const storage = options.storage ?? createStorage();
	const addImage =
		options.addImage ?? vi.fn(async ({ filename }: { filename: string }) => `image-${filename}`);
	const removeImage = options.removeImage ?? vi.fn(async () => {});
	const getImageDimensions =
		options.getImageDimensions ?? vi.fn(async () => ({ width: 100, height: 80 }));
	const onupload = options.onupload ?? vi.fn();
	const controller = createGalleryUploadController({
		storage,
		checkpoint: options.checkpoint,
		siteUrl: "site",
		galleryId: "gallery",
		uploadPolicy: options.uploadPolicy,
		addImage,
		removeImage,
		getImageDimensions,
		onupload,
		onchange: options.onchange,
		maxConcurrent: options.maxConcurrent,
		randomId: options.randomId,
		logger: { warn: vi.fn() },
	});
	return { controller, storage, addImage, removeImage, getImageDimensions, onupload };
}

describe("createGalleryUploadController", () => {
	it("uploads arbitrary owner files as binary originals without attempting image decoding", async () => {
		const { controller, storage, addImage, getImageDimensions } = createController({
			uploadPolicy: () => "all-files",
		});
		controller.addFiles([
			file("archive.zip", 4, "application/zip"),
			file("page.html", 4, "text/html"),
			file("README", 4, ""),
		]);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(3));
		expect(controller.getSnapshot().completedCount).toBe(3);
		expect(getImageDimensions).not.toHaveBeenCalled();
		for (const filename of ["archive.zip", "page.html", "README"]) {
			expect(storage.presign).toHaveBeenCalledWith(
				expect.objectContaining({ filename, contentType: "application/octet-stream" }),
			);
			expect(addImage).toHaveBeenCalledWith(
				expect.objectContaining({ filename, width: 0, height: 0 }),
			);
		}
	});

	it("does not let a browser MIME hint grant arbitrary file permissions", () => {
		const { controller, storage } = createController();
		controller.addFiles([
			file("archive.zip", 4, "application/octet-stream"),
			file("document.pdf", 4, "image/jpeg"),
		]);
		expect(controller.getSnapshot()).toMatchObject({ rejectedFileCount: 2, acceptedFileCount: 0 });
		expect(storage.startUploadSession).not.toHaveBeenCalled();
	});

	it("admits valid files and marks invalid files as non-retryable without blocking valid uploads", async () => {
		const ids = ["valid-id", "video-id", "metadata-id", "invalid-id"];
		const { controller, addImage } = createController({
			randomId: () => ids.shift() ?? "extra-id",
		});

		controller.addFiles([
			file("photo.jpg"),
			file("clip.mov", 4, "video/quicktime"),
			file("._clip.mov", 4, "video/quicktime"),
			file("notes.txt", 4, "text/plain"),
		]);

		await vi.waitFor(() => {
			expect(addImage).toHaveBeenCalledTimes(2);
		});

		const snapshot = controller.getSnapshot();
		expect(snapshot.totalCount).toBe(4);
		expect(snapshot.completedCount).toBe(2);
		expect(snapshot.sourceFileCount).toBe(4);
		expect(snapshot.sourceSizeBytes).toBe(16);
		expect(snapshot.acceptedFileCount).toBe(2);
		expect(snapshot.acceptedSizeBytes).toBe(8);
		expect(snapshot.rejectedFileCount).toBe(2);
		expect(snapshot.rejectedSizeBytes).toBe(8);
		expect(snapshot.hasErrors).toBe(true);
		expect(snapshot.retryableErrorCount).toBe(0);
		expect(snapshot.files.map((upload) => [upload.id, upload.status, upload.retryable])).toEqual([
			["valid-id", "done", undefined],
			["video-id", "done", undefined],
			["metadata-id", "error", false],
			["invalid-id", "error", false],
		]);
	});

	it("rejects empty files locally instead of requesting a legacy presign", async () => {
		const { controller, storage } = createController();

		controller.addFiles([file("empty.jpg", 0)]);

		const snapshot = controller.getSnapshot();
		expect(snapshot.files).toHaveLength(1);
		expect(snapshot.files[0]).toMatchObject({
			status: "error",
			error: "File is empty",
			retryable: false,
		});
		expect(storage.startUploadSession).not.toHaveBeenCalled();
		expect(storage.presign).not.toHaveBeenCalled();
	});

	it("threads exact File.size and the returned Worker capability through upload", async () => {
		const storage = createStorage({
			presign: vi.fn(async () => ({
				r2Key: "site/gallery/original/photo.jpg",
				uploadUrl: "/upload/put?key=photo",
				uploadToken: "worker-upload-token",
			})),
		});
		const { controller } = createController({ storage });

		controller.addFiles([file("photo.jpg", 7)]);

		await vi.waitFor(() => {
			expect(storage.uploadFile).toHaveBeenCalledTimes(1);
		});
		expect(storage.presign).toHaveBeenCalledWith(
			expect.objectContaining({
				sizeBytes: 7,
			}),
		);
		expect(storage.uploadFile).toHaveBeenCalledWith(
			expect.objectContaining({
				uploadToken: "worker-upload-token",
			}),
		);
	});

	it("runs no more than the configured number of uploads at once", async () => {
		const firstPresign = deferred<{ r2Key: string; uploadUrl: string }>();
		const secondPresign = deferred<{ r2Key: string; uploadUrl: string }>();
		const presigns = [firstPresign, secondPresign];
		const storage = createStorage({
			presign: vi.fn(async (input) => {
				const pending = presigns.shift();
				if (pending) return pending.promise;
				return {
					r2Key: `site/gallery/original/${input.filename}`,
					uploadUrl: `/upload/${input.filename}`,
				};
			}),
		});
		const { controller } = createController({ storage, maxConcurrent: 2 });

		controller.addFiles([file("one.jpg"), file("two.jpg"), file("three.jpg"), file("four.jpg")]);

		await vi.waitFor(() => {
			expect(storage.presign).toHaveBeenCalledTimes(2);
		});
		expect(
			controller.getSnapshot().files.filter((upload) => upload.status === "uploading"),
		).toHaveLength(2);

		firstPresign.resolve({ r2Key: "site/gallery/original/one.jpg", uploadUrl: "/upload/one.jpg" });

		await vi.waitFor(() => {
			expect(vi.mocked(storage.presign).mock.calls.length).toBeGreaterThan(2);
		});
	});

	it("retries all retryable failures without retrying validation failures", async () => {
		const storage = createStorage({
			presign: vi
				.fn()
				.mockRejectedValueOnce(new Error("temporary presign failure"))
				.mockResolvedValueOnce({
					r2Key: "site/gallery/original/photo.jpg",
					uploadUrl: "/upload/photo.jpg",
				}),
		});
		const { controller, addImage } = createController({ storage });

		controller.addFiles([file("photo.jpg"), file("notes.txt", 4, "text/plain")]);

		await vi.waitFor(() => {
			expect(controller.getSnapshot().retryableErrorCount).toBe(1);
		});

		controller.retryAllUploads();

		await vi.waitFor(() => {
			expect(addImage).toHaveBeenCalledTimes(1);
		});

		const snapshot = controller.getSnapshot();
		expect(storage.presign).toHaveBeenCalledTimes(2);
		expect(snapshot.completedCount).toBe(1);
		expect(snapshot.files.find((upload) => upload.file.name === "notes.txt")?.retryable).toBe(
			false,
		);
	});

	it("clears completed rows while preserving the original batch totals", async () => {
		const { controller, addImage } = createController();

		controller.addFiles([file("one.jpg", 3), file("two.jpg", 5)]);

		await vi.waitFor(() => {
			expect(addImage).toHaveBeenCalledTimes(2);
		});
		controller.clearCompleted();

		const snapshot = controller.getSnapshot();
		expect(snapshot.files).toHaveLength(0);
		expect(snapshot.completedCount).toBe(2);
		expect(snapshot.totalCount).toBe(2);
		expect(snapshot.totalSizeBytes).toBe(8);
		expect(snapshot.sourceFileCount).toBe(2);
		expect(snapshot.acceptedFileCount).toBe(2);
		expect(snapshot.rejectedFileCount).toBe(0);
	});

	it("deletes selected uploaded files from Convex and storage", async () => {
		const { controller, storage, removeImage, addImage } = createController();

		controller.addFiles([file("photo.jpg")]);

		await vi.waitFor(() => {
			expect(addImage).toHaveBeenCalledTimes(1);
		});
		const id = controller.getSnapshot().files[0].id;
		controller.toggleSelected(id);
		await controller.deleteSelectedFiles();

		expect(removeImage).toHaveBeenCalledWith("image-photo.jpg");
		expect(storage.delete).toHaveBeenCalledWith({
			r2Key: "site/gallery/original/photo.jpg",
			uploadSessionToken: "session-token",
		});
		expect(controller.getSnapshot().files).toHaveLength(0);
		expect(controller.getSnapshot().totalCount).toBe(0);
		expect(controller.getSnapshot().sourceFileCount).toBe(0);
		expect(controller.getSnapshot().acceptedFileCount).toBe(0);
		expect(controller.getSnapshot().acceptedSizeBytes).toBe(0);
		expect(controller.getSnapshot().rejectedFileCount).toBe(0);
	});

	it("keeps a deleting completed file visible until failed cleanup can be retried", async () => {
		const cleanup = deferred<void>();
		const storage = createStorage({ delete: vi.fn(() => cleanup.promise) });
		const { controller } = createController({ storage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().completedCount).toBe(1));
		controller.toggleSelectAll();
		const deletion = controller.deleteSelectedFiles();
		await vi.waitFor(() => expect(storage.delete).toHaveBeenCalledTimes(1));
		controller.clearCompleted();
		expect(controller.getSnapshot().files).toHaveLength(1);
		cleanup.reject(new Error("storage unavailable"));
		await deletion;
		expect(controller.getSnapshot()).toMatchObject({
			totalCount: 1,
			selectedCount: 1,
			hasErrors: true,
			completedCount: 0,
		});
	});

	it("retries an unacknowledged metadata deletion without losing batch counters", async () => {
		const removeImage = vi
			.fn()
			.mockRejectedValueOnce(new Error("response lost"))
			.mockResolvedValue(undefined);
		const { controller, storage } = createController({ removeImage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().completedCount).toBe(1));
		controller.toggleSelectAll();
		await controller.deleteSelectedFiles();
		expect(controller.getSnapshot()).toMatchObject({
			totalCount: 1,
			selectedCount: 1,
			hasErrors: true,
		});
		await controller.deleteSelectedFiles();
		expect(storage.delete).toHaveBeenCalledTimes(2);
		expect(removeImage).toHaveBeenNthCalledWith(2, "image-photo.jpg");
		expect(controller.getSnapshot()).toMatchObject({
			totalCount: 0,
			sourceFileCount: 0,
			acceptedFileCount: 0,
			completedCount: 0,
			selectedCount: 0,
		});
	});

	it("cancels unfinished files while retaining completed gallery files", async () => {
		const storage = createStorage();
		const { controller, removeImage } = createController({ storage });
		controller.addFiles([file("done.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().completedCount).toBe(1));
		controller.pauseUploads();
		controller.addFiles([file("pending.jpg")]);
		await controller.cancelPendingUploads();
		expect(controller.getSnapshot()).toMatchObject({
			totalCount: 1,
			completedCount: 1,
			paused: false,
		});
		expect(controller.getSnapshot().files.map((entry) => entry.file.name)).toEqual(["done.jpg"]);
		expect(storage.delete).not.toHaveBeenCalled();
		expect(removeImage).not.toHaveBeenCalled();
	});

	it("retains a failed storage deletion and retries it before removing metadata", async () => {
		const storage = createStorage({
			delete: vi
				.fn()
				.mockRejectedValueOnce(new Error("storage unavailable"))
				.mockResolvedValue(undefined),
		});
		const { controller, removeImage, addImage } = createController({ storage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(1));
		const id = controller.getSnapshot().files[0].id;
		controller.toggleSelected(id);
		await controller.deleteSelectedFiles();
		expect(removeImage).not.toHaveBeenCalled();
		expect(controller.getSnapshot().files[0]).toMatchObject({
			id,
			imageId: "image-photo.jpg",
			status: "error",
			retryable: false,
		});
		expect(controller.getSnapshot().selectedFileIds).toEqual([id]);
		await controller.deleteSelectedFiles();
		expect(removeImage).toHaveBeenCalledTimes(1);
		expect(controller.getSnapshot().files).toHaveLength(0);
	});

	it("recovers an ambiguous registration before deleting its original", async () => {
		const calls: string[] = [];
		const addImage = vi
			.fn()
			.mockRejectedValueOnce(new Error("response lost"))
			.mockResolvedValue("replayed-id");
		const storage = createStorage({
			delete: vi.fn(async () => {
				calls.push("storage");
			}),
		});
		const removeImage = vi.fn(async () => {
			calls.push("metadata");
		});
		const { controller } = createController({ storage, addImage, removeImage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().hasErrors).toBe(true));
		controller.toggleSelected(controller.getSnapshot().files[0].id);
		await controller.deleteSelectedFiles();
		expect(addImage).toHaveBeenCalledTimes(2);
		expect(addImage.mock.calls[1]).toEqual(addImage.mock.calls[0]);
		expect(removeImage).toHaveBeenCalledWith("replayed-id");
		expect(calls).toEqual(["storage", "metadata"]);
		expect(controller.getSnapshot().files).toHaveLength(0);
	});

	it("retains only failed members of a partially deleted batch", async () => {
		const storage = createStorage({
			delete: vi
				.fn()
				.mockResolvedValueOnce(undefined)
				.mockRejectedValueOnce(new Error("storage unavailable"))
				.mockResolvedValue(undefined),
		});
		const { controller, addImage, removeImage } = createController({ storage });
		controller.addFiles([file("one.jpg"), file("two.jpg")]);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(2));
		controller.toggleSelectAll();
		await controller.deleteSelectedFiles();
		expect(controller.getSnapshot()).toMatchObject({
			totalCount: 1,
			sourceFileCount: 1,
			acceptedSizeBytes: 4,
		});
		expect(controller.getSnapshot().files.map((upload) => upload.file.name)).toEqual(["two.jpg"]);
		expect(removeImage).toHaveBeenCalledTimes(1);
		await controller.deleteSelectedFiles();
		expect(removeImage).toHaveBeenCalledTimes(2);
		expect(controller.getSnapshot().totalCount).toBe(0);
	});

	it("subscribers can detach without stopping the queue and disposal prevents new work", async () => {
		const { controller, addImage, storage } = createController();
		const listener = vi.fn();
		const unsubscribe = controller.subscribe(listener);
		expect(listener).toHaveBeenCalledTimes(1);
		unsubscribe();
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(1));
		expect(listener).toHaveBeenCalledTimes(1);
		await controller.dispose();
		controller.addFiles([file("other.jpg")]);
		expect(storage.presign).toHaveBeenCalledTimes(1);
		expect(controller.getSnapshot().completedCount).toBe(1);
	});

	it("resumes processing and registration without uploading another original", async () => {
		const storage = createStorage({
			process: vi
				.fn()
				.mockRejectedValueOnce(new Error("processor unavailable"))
				.mockResolvedValue(undefined),
		});
		const addImage = vi
			.fn()
			.mockRejectedValueOnce(new Error("response lost"))
			.mockResolvedValue("image-1");
		const { controller } = createController({ storage, addImage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().hasErrors).toBe(true));
		const id = controller.getSnapshot().files[0].id;
		controller.retryUpload(id);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(1));
		controller.retryUpload(id);
		await vi.waitFor(() => expect(controller.getSnapshot().completedCount).toBe(1));
		expect(storage.presign).toHaveBeenCalledTimes(1);
		expect(storage.uploadFile).toHaveBeenCalledTimes(1);
		expect(storage.process).toHaveBeenCalledTimes(2);
		expect(addImage).toHaveBeenCalledTimes(2);
		expect(addImage.mock.calls[1]).toEqual(addImage.mock.calls[0]);
	});

	it("keeps an uncertain original key until cleanup succeeds before restarting its upload", async () => {
		const storage = createStorage({
			uploadFile: vi
				.fn()
				.mockRejectedValueOnce(new Error("upload response lost"))
				.mockResolvedValue(undefined),
			delete: vi
				.fn()
				.mockRejectedValueOnce(new Error("cleanup unavailable"))
				.mockResolvedValue(undefined),
		});
		const { controller, addImage } = createController({ storage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().hasErrors).toBe(true));
		const id = controller.getSnapshot().files[0].id;
		controller.retryUpload(id);
		await vi.waitFor(() =>
			expect(controller.getSnapshot().files[0].error).toBe("cleanup unavailable"),
		);
		expect(controller.getSnapshot().files[0].r2Key).toBe("site/gallery/original/photo.jpg");
		expect(storage.presign).toHaveBeenCalledTimes(1);
		controller.retryUpload(id);
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(1));
		expect(storage.delete).toHaveBeenCalledTimes(2);
		expect(storage.presign).toHaveBeenCalledTimes(2);
	});

	it("removes rejected selected files from batch diagnostics", async () => {
		const { controller } = createController();

		controller.addFiles([file("photo.jpg", 4), file("notes.txt", 6, "text/plain")]);

		await vi.waitFor(() => {
			expect(controller.getSnapshot().files.some((upload) => upload.status === "done")).toBe(true);
		});
		const rejected = controller.getSnapshot().files.find((upload) => upload.retryable === false);
		expect(rejected).toBeTruthy();
		controller.toggleSelected(rejected!.id);
		await controller.deleteSelectedFiles();

		const snapshot = controller.getSnapshot();
		expect(snapshot.sourceFileCount).toBe(1);
		expect(snapshot.sourceSizeBytes).toBe(4);
		expect(snapshot.acceptedFileCount).toBe(1);
		expect(snapshot.rejectedFileCount).toBe(0);
		expect(snapshot.rejectedSizeBytes).toBe(0);
	});

	it("aborts and deletes storage when deleting during a direct upload", async () => {
		let uploadSignal: AbortSignal | undefined;
		const uploadGate = deferred<void>();
		const storage = createStorage({
			uploadFile: vi.fn(async ({ signal }) => {
				uploadSignal = signal;
				return uploadGate.promise;
			}),
		});
		const { controller, removeImage } = createController({ storage });

		controller.addFiles([file("photo.jpg")]);

		await vi.waitFor(() => {
			expect(storage.uploadFile).toHaveBeenCalledTimes(1);
		});
		const id = controller.getSnapshot().files[0].id;
		controller.toggleSelected(id);
		const deletion = controller.deleteSelectedFiles();
		expect(uploadSignal?.aborted).toBe(true);
		expect(storage.delete).not.toHaveBeenCalled();
		uploadGate.resolve();
		await deletion;
		expect(removeImage).not.toHaveBeenCalled();
		expect(storage.delete).toHaveBeenCalledWith({
			r2Key: "site/gallery/original/photo.jpg",
			uploadSessionToken: "session-token",
		});
		const snapshot = controller.getSnapshot();
		expect(snapshot.files).toHaveLength(0);
		expect(snapshot.acceptedFileCount).toBe(0);
		expect(snapshot.acceptedSizeBytes).toBe(0);
		expect(snapshot.rejectedFileCount).toBe(0);
	});

	it("aborts and deletes storage when deleting during processing", async () => {
		let processSignal: AbortSignal | undefined;
		const processGate = deferred<void>();
		const storage = createStorage({
			process: vi.fn(async ({ signal }) => {
				processSignal = signal;
				return processGate.promise;
			}),
		});
		const { controller, removeImage } = createController({ storage });

		controller.addFiles([file("photo.jpg")]);

		await vi.waitFor(() => {
			expect(storage.process).toHaveBeenCalledTimes(1);
		});
		const id = controller.getSnapshot().files[0].id;
		controller.toggleSelected(id);
		const deletion = controller.deleteSelectedFiles();
		expect(processSignal?.aborted).toBe(true);
		expect(storage.delete).not.toHaveBeenCalled();
		processGate.resolve();
		await deletion;
		expect(removeImage).not.toHaveBeenCalled();
		expect(storage.delete).toHaveBeenCalledWith({
			r2Key: "site/gallery/original/photo.jpg",
			uploadSessionToken: "session-token",
		});
		expect(controller.getSnapshot().files).toHaveLength(0);
	});

	it("removes a Convex image record when a delete abort lands after addImage resolves", async () => {
		const addImageGate = deferred<string>();
		const addImage = vi.fn(async () => addImageGate.promise);
		const removeImage = vi.fn(async () => {});
		const { controller } = createController({ addImage, removeImage });

		controller.addFiles([file("photo.jpg")]);

		await vi.waitFor(() => {
			expect(addImage).toHaveBeenCalledTimes(1);
		});
		const id = controller.getSnapshot().files[0].id;
		controller.toggleSelected(id);
		const deletePromise = controller.deleteSelectedFiles();
		addImageGate.resolve("late-image-id");
		await deletePromise;

		await vi.waitFor(() => {
			expect(removeImage).toHaveBeenCalledWith("late-image-id");
		});
		expect(controller.getSnapshot().files).toHaveLength(0);
	});

	it("pauses active uploads and resumes the retained queue", async () => {
		let firstAttempt = true;
		const storage = createStorage({
			uploadFile: vi.fn(async ({ signal }) => {
				if (!firstAttempt) return;
				firstAttempt = false;
				await new Promise<void>((_, reject) => {
					signal.addEventListener("abort", () => reject(new Error("Request canceled")), {
						once: true,
					});
				});
			}),
		});
		const { controller, addImage } = createController({ storage, maxConcurrent: 1 });

		controller.addFiles([file("one.jpg"), file("two.jpg")]);
		await vi.waitFor(() => expect(storage.uploadFile).toHaveBeenCalledTimes(1));
		controller.pauseUploads();

		await vi.waitFor(() => {
			const snapshot = controller.getSnapshot();
			expect(snapshot.paused).toBe(true);
			expect(snapshot.files.every((upload) => upload.status === "pending")).toBe(true);
		});
		expect(storage.delete).toHaveBeenCalledWith({
			r2Key: "site/gallery/original/one.jpg",
			uploadSessionToken: "session-token",
		});

		controller.resumeUploads();
		await vi.waitFor(() => expect(addImage).toHaveBeenCalledTimes(2));
		expect(controller.getSnapshot().paused).toBe(false);
		expect(controller.getSnapshot().completedCount).toBe(2);
		expect(storage.uploadFile).toHaveBeenCalledTimes(3);
	});
});

describe("durable upload checkpoints", () => {
	const checkpoint = () => ({
		begin: vi.fn(async () => "checkpoint-1"),
		markDeleting: vi.fn(async (): Promise<string | null> => null),
		finishDelete: vi.fn(async () => {}),
	});
	it("persists identity and dimensions before transferring original bytes", async () => {
		const pending = deferred<string>();
		const journal = checkpoint();
		journal.begin.mockReturnValue(pending.promise);
		const { controller, storage } = createController({ checkpoint: journal });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() =>
			expect(journal.begin).toHaveBeenCalledWith({
				r2Key: "site/gallery/original/photo.jpg",
				filename: "photo.jpg",
				sizeBytes: 4,
				width: 100,
				height: 80,
			}),
		);
		expect(storage.uploadFile).not.toHaveBeenCalled();
		pending.resolve("checkpoint-1");
		await vi.waitFor(() => expect(controller.getSnapshot().completedCount).toBe(1));
	});
	it("pauses on disposal and keeps a checkpoint for reload recovery", async () => {
		const transfer = deferred<void>();
		const journal = checkpoint();
		const storage = createStorage({ uploadFile: vi.fn(() => transfer.promise) });
		const { controller, addImage } = createController({ checkpoint: journal, storage });
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(storage.uploadFile).toHaveBeenCalled());
		const disposal = controller.dispose();
		transfer.resolve();
		await disposal;
		expect(storage.delete).not.toHaveBeenCalled();
		expect(journal.finishDelete).not.toHaveBeenCalled();
		expect(addImage).not.toHaveBeenCalled();
	});
	it("uses durable deletion state to clean an ambiguous registration", async () => {
		const journal = checkpoint();
		journal.markDeleting.mockResolvedValue("registered-image");
		const addImage = vi.fn(async () => {
			throw new Error("ack lost");
		});
		const { controller, storage, removeImage } = createController({
			checkpoint: journal,
			addImage,
		});
		controller.addFiles([file("photo.jpg")]);
		await vi.waitFor(() => expect(controller.getSnapshot().hasErrors).toBe(true));
		controller.toggleSelectAll();
		await controller.deleteSelectedFiles();
		expect(journal.markDeleting).toHaveBeenCalledWith("checkpoint-1");
		expect(removeImage).toHaveBeenCalledWith("registered-image");
		expect(journal.finishDelete).toHaveBeenCalledWith("checkpoint-1");
		expect(journal.markDeleting.mock.invocationCallOrder[0]).toBeLessThan(
			vi.mocked(storage.delete).mock.invocationCallOrder[0],
		);
	});
});

describe("uploads that lose their connection", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	const names = (count: number) =>
		Array.from({ length: count }, (_, index) => file(`photo-${index}.jpg`));
	const statuses = (snapshot: GalleryUploadSnapshot) => snapshot.files.map((upload) => upload.status);

	it("finishes every photo by itself after the connection comes back", async () => {
		let online = true;
		const request = async () => {
			await new Promise((resolve) => setTimeout(resolve, 10));
			if (!online) throw new TypeError("Failed to fetch");
		};
		const storage = createStorage({
			startUploadSession: vi.fn(async () => {
				await request();
				return { token: "session", expiresAt: Date.now() + 15 * 60_000 };
			}),
			presign: vi.fn(async (input) => {
				await request();
				return { r2Key: `site/gallery/original/${input.filename}`, uploadUrl: "/upload" };
			}),
			uploadFile: vi.fn(request),
			process: vi.fn(request),
			delete: vi.fn(request),
		});
		const { controller, addImage } = createController({ storage });
		controller.addFiles(names(200));
		await vi.advanceTimersByTimeAsync(200);
		const doneBefore = controller.getSnapshot().completedCount;
		expect(doneBefore).toBeGreaterThan(0);

		online = false;
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		const during = controller.getSnapshot();
		expect(during).toMatchObject({ hasErrors: false, completedCount: doneBefore });
		expect(during.waitingToRetry).toBe(true);
		// Three photos try again about every fifteen seconds; the rest are untouched.
		expect(vi.mocked(storage.presign).mock.calls.length).toBeLessThan(doneBefore + 150);

		online = true;
		await vi.advanceTimersByTimeAsync(20_000);
		expect(controller.getSnapshot()).toMatchObject({
			completedCount: 200,
			hasErrors: false,
			waitingToRetry: false,
		});
		expect(new Set(addImage.mock.calls.map(([input]) => input.filename)).size).toBe(200);
		expect(addImage).toHaveBeenCalledTimes(200);
	});

	it("does not run through the queue while saves are refused", async () => {
		const addImage = vi.fn(async (_input: { filename: string }) => {
			throw new Error("Unauthorized");
		});
		const { controller } = createController({ addImage });
		controller.addFiles(names(200));
		await vi.advanceTimersByTimeAsync(3_000);
		expect(controller.getSnapshot().retryableErrorCount).toBeLessThanOrEqual(9);
		expect(statuses(controller.getSnapshot()).filter((status) => status === "pending").length)
			.toBeGreaterThanOrEqual(191);
		// These photos need "retry all", so the page must not say it is trying again.
		expect(controller.getSnapshot().waitingToRetry).toBe(false);

		addImage.mockResolvedValue("image");
		await vi.advanceTimersByTimeAsync(5_000);
		controller.retryAllUploads();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 200, hasErrors: false });
	});

	it("gives up on one photo that keeps failing and still uploads the others", async () => {
		const storage = createStorage({
			uploadFile: vi.fn(async ({ r2Key }) => {
				if (r2Key.endsWith("photo-0.jpg")) throw new TypeError("Failed to fetch");
			}),
		});
		const { controller } = createController({ storage });
		controller.addFiles(names(20));
		await vi.advanceTimersByTimeAsync(60_000);
		const snapshot = controller.getSnapshot();
		expect(snapshot.completedCount).toBe(19);
		expect(snapshot.files[0]).toMatchObject({ status: "error", error: "Failed to fetch" });
		expect(snapshot.retryableErrorCount).toBe(1);
		expect(snapshot.waitingToRetry).toBe(false);
	});

	it.each(["processing", "saving"])("gives up on photos whose %s keeps failing", async (step) => {
		const fail = (name: string) => {
			if (/photo-[012]\.jpg$/.test(name)) throw new TypeError("Failed to fetch");
		};
		const storage = createStorage({
			process: vi.fn(async ({ r2Key }) => {
				if (step === "processing") fail(r2Key);
			}),
		});
		const { controller } = createController({
			storage,
			addImage: vi.fn(async ({ filename }) => {
				if (step === "saving") fail(filename);
				return filename;
			}),
		});
		controller.addFiles(names(20));
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(controller.getSnapshot()).toMatchObject({
			completedCount: 17,
			retryableErrorCount: 3,
			waitingToRetry: false,
		});
	});

	it("retries the last photo without waiting for another one to succeed", async () => {
		const storage = createStorage({
			uploadFile: vi.fn(async () => {
				throw new TypeError("Failed to fetch");
			}),
		});
		const { controller } = createController({ storage });
		controller.addFiles(names(1));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(storage.uploadFile).toHaveBeenCalledTimes(5);
		expect(controller.getSnapshot().files[0].status).toBe("error");
	});

	it("stops retrying when paused, and goes again at once when resumed", async () => {
		const storage = createStorage({
			presign: vi.fn(async () => {
				throw new TypeError("Failed to fetch");
			}),
		});
		const { controller } = createController({ storage });
		controller.addFiles(names(5));
		await vi.advanceTimersByTimeAsync(5_000);
		controller.pauseUploads();
		const calls = vi.mocked(storage.presign).mock.calls.length;
		await vi.advanceTimersByTimeAsync(60_000);
		expect(storage.presign).toHaveBeenCalledTimes(calls);
		expect(controller.getSnapshot()).toMatchObject({ paused: true, waitingToRetry: false });

		vi.mocked(storage.presign).mockImplementation(async (input) => ({
			r2Key: `site/gallery/original/${input.filename}`,
			uploadUrl: "/upload",
		}));
		controller.resumeUploads();
		await vi.advanceTimersByTimeAsync(0);
		expect(controller.getSnapshot().completedCount).toBe(5);
	});

	it("says that a large file is waiting for the connection until it carries on", async () => {
		const uploads: Parameters<GalleryStoragePort["uploadFile"]>[0][] = [];
		const storage = createStorage({
			uploadFile: vi.fn(async (input) => {
				uploads.push(input);
				await new Promise((resolve) => setTimeout(resolve, 60_000));
			}),
		});
		const { controller } = createController({ storage });
		controller.addFiles(names(1));
		await vi.advanceTimersByTimeAsync(1_000);
		expect(controller.getSnapshot().waitingToRetry).toBe(false);
		uploads[0].onconnectionchange?.(false);
		expect(controller.getSnapshot().waitingToRetry).toBe(true);
		uploads[0].onconnectionchange?.(true);
		expect(controller.getSnapshot().waitingToRetry).toBe(false);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(controller.getSnapshot().completedCount).toBe(1);
	});

	it("keeps a file that is paused while offline, and finishes it after resume", async () => {
		let online = false;
		const deleted: string[] = [];
		const storage = createStorage({
			presign: vi.fn(async () => ({
				r2Key: `site/gallery/original/try-${vi.mocked(storage.presign).mock.calls.length}`,
				uploadUrl: "/upload",
			})),
			uploadFile: vi.fn(async ({ signal }) => {
				if (online) return;
				await new Promise((_, reject) =>
					signal?.addEventListener("abort", () => reject(new Error("Request canceled"))));
			}),
			delete: vi.fn(async ({ r2Key }) => {
				if (!online) throw new TypeError("Failed to fetch");
				deleted.push(r2Key);
			}),
		});
		const { controller, addImage } = createController({ storage });
		controller.addFiles(names(1));
		await vi.advanceTimersByTimeAsync(1_000);
		controller.pauseUploads();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(statuses(controller.getSnapshot())).toEqual(["pending"]);

		online = true;
		controller.resumeUploads();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(controller.getSnapshot().completedCount).toBe(1);
		expect(deleted).toEqual(["site/gallery/original/try-1"]);
		expect(addImage.mock.calls.map(([input]) => input.r2Key)).toEqual(["site/gallery/original/try-2"]);
	});

	it("does not start again after leaving or deleting during the wait", async () => {
		for (const leave of ["dispose", "deleteSelectedFiles"] as const) {
			const storage = createStorage({
				presign: vi.fn(async () => {
					throw new TypeError("Failed to fetch");
				}),
			});
			const { controller } = createController({ storage });
			controller.addFiles(names(3));
			await vi.advanceTimersByTimeAsync(5_000);
			if (leave === "deleteSelectedFiles") controller.toggleSelectAll();
			await controller[leave]();
			const calls = vi.mocked(storage.presign).mock.calls.length;
			await vi.advanceTimersByTimeAsync(60_000);
			expect(storage.presign).toHaveBeenCalledTimes(calls);
			expect(controller.getSnapshot().files).toEqual([]);
		}
	});
});

describe("uploads while photo processing is busy", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	const names = (count: number) =>
		Array.from({ length: count }, (_, index) => file(`photo-${index}.jpg`));

	/** Processing takes a second, and refuses the photos `busy` names. */
	function busyStorage(busy: (r2Key: string) => boolean) {
		return createStorage({
			process: vi.fn(async ({ r2Key }) => {
				await new Promise((resolve) => setTimeout(resolve, 1_000));
				if (busy(r2Key)) throw new GalleryProcessingBusyError("Processing failed: 503");
			}),
		});
	}

	it("finishes every photo by itself, sending each one once", async () => {
		const start = Date.now();
		const storage = busyStorage(() => {
			const elapsed = Date.now() - start;
			return elapsed > 5_000 && elapsed < 65_000;
		});
		const { controller, addImage } = createController({ storage });
		controller.addFiles(names(60));
		await vi.advanceTimersByTimeAsync(30_000);
		expect(controller.getSnapshot()).toMatchObject({ hasErrors: false, waitingForProcessing: true });

		await vi.advanceTimersByTimeAsync(80_000);
		expect(controller.getSnapshot()).toMatchObject({
			completedCount: 60,
			hasErrors: false,
			waitingForProcessing: false,
		});
		expect(storage.uploadFile).toHaveBeenCalledTimes(60);
		expect(storage.startUploadSession).toHaveBeenCalledTimes(1);
		expect(addImage).toHaveBeenCalledTimes(60);
	});

	it("uploads the other photos without waiting for the ones that are refused", async () => {
		const storage = busyStorage((r2Key) => Number(/\d+/.exec(r2Key)?.[0]) < 30);
		const { controller } = createController({ storage });
		controller.addFiles(names(90));
		await vi.advanceTimersByTimeAsync(31_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 60, hasErrors: false });
		expect(storage.uploadFile).toHaveBeenCalledTimes(90);
	});

	it("keeps every photo of a large batch through a long outage, asking only now and then", async () => {
		const start = Date.now();
		const storage = busyStorage(() => Date.now() - start < 10 * 60_000);
		const { controller } = createController({ storage });
		controller.addFiles(names(100));
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 0, hasErrors: false });
		expect(vi.mocked(storage.process).mock.calls.length).toBeLessThan(250);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 100, hasErrors: false });
		expect(storage.uploadFile).toHaveBeenCalledTimes(100);
	});

	it("does not count the time a laptop sleeps", async () => {
		let busy = true;
		const storage = busyStorage(() => busy);
		const { controller } = createController({ storage });
		controller.addFiles(names(1));
		await vi.advanceTimersByTimeAsync(10_000);
		vi.setSystemTime(Date.now() + 60 * 60_000);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(controller.getSnapshot()).toMatchObject({ hasErrors: false, waitingForProcessing: true });
		busy = false;
		await vi.advanceTimersByTimeAsync(20_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 1, hasErrors: false });
	});

	it("gives up on photos that can never be processed and uploads the others", async () => {
		const storage = busyStorage((r2Key) => /photo-[012]\.jpg$/.test(r2Key));
		const { controller } = createController({ storage });
		controller.addFiles(names(20));
		await vi.advanceTimersByTimeAsync(4 * 60_000);
		expect(controller.getSnapshot()).toMatchObject({
			completedCount: 17,
			retryableErrorCount: 3,
			waitingForProcessing: false,
		});
		expect(storage.process).toHaveBeenCalledTimes(17 + 3 * 15);

		const calls = vi.mocked(storage.process).mock.calls.length;
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(storage.process).toHaveBeenCalledTimes(calls);
		vi.mocked(storage.process).mockResolvedValue(undefined);
		controller.retryAllUploads();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(controller.getSnapshot()).toMatchObject({ completedCount: 20, hasErrors: false });
	});

	it("does not ask again after pausing or deleting", async () => {
		for (const stop of ["pauseUploads", "deleteSelectedFiles"] as const) {
			const storage = busyStorage(() => true);
			const { controller } = createController({ storage });
			controller.addFiles(names(3));
			await vi.advanceTimersByTimeAsync(10_000);
			if (stop === "deleteSelectedFiles") controller.toggleSelectAll();
			await controller[stop]();
			const calls = vi.mocked(storage.process).mock.calls.length;
			await vi.advanceTimersByTimeAsync(60_000);
			expect(storage.process).toHaveBeenCalledTimes(calls);
		}
	});
});
