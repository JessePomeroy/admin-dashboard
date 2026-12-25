import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

const svelteKitEnvironment = fileURLToPath(
	new URL("./tests/stubs/svelteKitEnvironment.ts", import.meta.url),
);
const svelteKitNavigation = fileURLToPath(
	new URL("./tests/stubs/svelteKitNavigation.ts", import.meta.url),
);

const components = {
	plugins: [svelte()],
	resolve: {
		alias: {
			"$app/environment": svelteKitEnvironment,
			"$app/navigation": svelteKitNavigation,
			"$app/stores": fileURLToPath(new URL("./tests/stubs/svelteKitStores.ts", import.meta.url)),
		},
		conditions: ["browser"],
	},
};

const componentTests = [
	"tests/Gallery*.test.ts",
	"tests/Messages*.test.ts",
	"tests/**/*.component.test.ts",
];

// These replace `window` or load Svelte modules again, which a shared worker does not allow.
const needOwnProcess = [
	"tests/ProductEditor.component.test.ts",
	"tests/catalogProductUploadSession.component.test.ts",
	"tests/themeStore.component.test.ts",
];

export default defineConfig({
	test: {
		globals: true,
		projects: [
			{
				test: {
					name: "node",
					include: ["tests/**/*.test.ts"],
					exclude: componentTests,
					environment: "node",
				},
			},
			{
				...components,
				test: {
					name: "components",
					include: componentTests,
					exclude: needOwnProcess,
					environment: "jsdom",
					// Starting jsdom afresh for every file took longer than the tests in it.
					pool: "vmThreads",
				},
			},
			{
				...components,
				test: { name: "components-own-process", include: needOwnProcess, environment: "jsdom" },
			},
		],
	},
});
