<script lang="ts">
import { createBusinessRecords, downloadRecordsCsv } from "./businessRecords.svelte";
import RecordPagination from "./RecordPagination.svelte";
/**
 * Admin Orders Dashboard
 *
 * A comprehensive order management system with filtering, sorting, and export capabilities.
 * Demonstrates Svelte 5 runes ($state, $derived) for reactive UI.
 */

import { page } from "$app/stores";
import { useQuery } from "convex-svelte";
import { useAdminClient } from "../adminClient";
import { getAdminConfig } from "../config";
import { addToast } from "../toast";
import { logger } from "../logger";
import type { Order, OrderStatus } from "../types";
import { toId } from "../utils";
import LoadingState from "../components/LoadingState.svelte";
import OrderDetailModal from "./orders/OrderDetailModal.svelte";
import OrderTable from "./orders/OrderTable.svelte";
import {
	buildOrdersCsv,
	formatStripeMinorUnits,
	groupGrossPayments,
	type AdminOrder,
	normalizeStripeCurrency,
} from "./orders/orderPresentation";

let { data } = $props();

const config = getAdminConfig();
const { api } = config;
const convexClient = useAdminClient();
let statusFilter = $state("all");
let searchQuery = $state("");
let yearFilter = $state("all");
let periodFilter = $state("all");
const records = createBusinessRecords<Order>({ kind: "orders", filters: () => {
 const period = getDateRange(periodFilter);
 const year = yearFilter === "all" ? null : Number(yearFilter);
 const from = Math.max(period?.start.getTime() ?? 0, year === null ? 0 : new Date(year,0,1).getTime());
 const to = Math.min(period?.end.getTime() ?? Infinity, year === null ? Infinity : new Date(year+1,0,1).getTime());
 return { ...(statusFilter === "all" ? {} : { status: statusFilter }), ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}), ...(from ? { from } : {}), ...(Number.isFinite(to) ? { to } : {}) };
} });
const ordersQuery = records;

function toAdminOrder(order: Order): AdminOrder { return {
		_id: order._id,
		orderNumber: order.orderNumber,
		createdAt: new Date(order._creationTime).toISOString(),
		customerEmail: order.customerEmail,
		customerName: order.customerName || "",
		total: order.total,
		tax: order.tax,
		stripeFees: order.stripeFees,
		stripeFeeCurrency: order.stripeFeeCurrency,
		stripeFeeChargeId: order.stripeFeeChargeId,
		stripeFeeBalanceTransactionId: order.stripeFeeBalanceTransactionId,
		stripeFeeCapturedAt: order.stripeFeeCapturedAt,
		stripeFeeProvenanceVersion: order.stripeFeeProvenanceVersion,
		stripeFeeProvenance: order.stripeFeeProvenance,
		stripeFeeCaptureStatus: order.stripeFeeCaptureStatus,
		stripeFeeCaptureAttempts: order.stripeFeeCaptureAttempts,
		stripeFeeCaptureLastAttemptAt: order.stripeFeeCaptureLastAttemptAt,
		stripeFeeCaptureNextAttemptAt: order.stripeFeeCaptureNextAttemptAt,
		stripeFeeCaptureError: order.stripeFeeCaptureError,
		status: order.status,
		currency: normalizeStripeCurrency(order.stripePaymentCurrency),
		items: order.items,
		shippingAddress: order.shippingAddress || null,
		notes: order.notes || "",
	}; }
let orders = $derived(((ordersQuery.data ?? []) as Order[]).map(toAdminOrder));

// Filter state - these control what's shown in the table



 // all, today, week, month

// Modal state - for the order details popup
let selectedOrder = $state<AdminOrder | null>(null);
let notesValue = $state("");
let notesSaving = $state(false);

// Auto-open order from ?open= query param
let openHandled = false;
$effect(() => {
	if (records.enabled || openHandled || orders.length === 0) return;
	const openId = $page.url.searchParams.get("open");
	if (openId) {
		const match = orders.find((o: AdminOrder) => o._id === openId);
		if (match) {
			selectedOrder = match;
			openHandled = true;
		}
	}
});

// Get unique statuses for filter dropdown
const statuses = [
	"all",
	"new",
	"printing",
	"ready",
	"shipped",
	"delivered",
	"refunded",
];

let availableYears = $derived(
	records.enabled ? Array.from({length:new Date().getFullYear()-1999},(_,index)=>new Date().getFullYear()-index) : (
		[
			...new Set(
				orders.map((o: AdminOrder) => new Date(o.createdAt).getFullYear()),
			),
		] as number[]
	).sort((a, b) => b - a),
);

function getDateRange(period: string): { start: Date; end: Date } | null {
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

	switch (period) {
		case "today":
			return {
				start: today,
				end: new Date(today.getTime() + 24 * 60 * 60 * 1000),
			};
		case "week": {
			const weekStart = new Date(today);
			weekStart.setDate(today.getDate() - today.getDay());
			return {
				start: weekStart,
				end: new Date(today.getTime() + 24 * 60 * 60 * 1000),
			};
		}
		case "month": {
			const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
			return {
				start: monthStart,
				end: new Date(today.getTime() + 24 * 60 * 60 * 1000),
			};
		}
		default:
			return null;
	}
}

// Filter orders
let filteredOrders = $derived(
	records.enabled ? orders : orders.filter((order: AdminOrder) => {
		const orderDate = new Date(order.createdAt);

		// Period filter (today/week/month)
		if (periodFilter !== "all") {
			const range = getDateRange(periodFilter);
			if (range && (orderDate < range.start || orderDate >= range.end)) {
				return false;
			}
		}

		// Year filter
		if (
			yearFilter !== "all" &&
			orderDate.getFullYear() !== parseInt(yearFilter)
		) {
			return false;
		}
		// Status filter
		if (statusFilter !== "all" && order.status !== statusFilter) {
			return false;
		}
		// Search filter
		if (searchQuery) {
			const query = searchQuery.toLowerCase();
			const matchEmail = order.customerEmail?.toLowerCase().includes(query);
			const matchNumber = order.orderNumber?.toLowerCase().includes(query);
			const matchName = order.customerName?.toLowerCase().includes(query);
			if (!matchEmail && !matchNumber && !matchName) {
				return false;
			}
		}
		return true;
	}),
);

let filteredGrossPayments = $derived(groupGrossPayments(filteredOrders));
let allGrossPayments = $derived(groupGrossPayments(orders));

async function updateStatus(orderId: string, newStatus: string) {
	try {
		await convexClient.mutation(api.orders.updateStatus, {
			orderId: toId(orderId),
			status: newStatus,
		});
		if (selectedOrder?._id === orderId) {
			selectedOrder = { ...selectedOrder, status: newStatus as OrderStatus };
		}
	} catch (err) {
		logger.error("Failed to update status:", err);
		addToast("Failed to update order status.");
	}
}

function openOrderDetails(order: AdminOrder) {
	selectedOrder = order;
	notesValue = order.notes || "";
}

function closeModal() {
	selectedOrder = null;
}

async function saveNotes(orderId: string, notes: string) {
	notesSaving = true;
	try {
		await convexClient.mutation(api.orders.updateStatus, {
			orderId: toId(orderId),
			notes,
		});
		if (selectedOrder?._id === orderId) {
			selectedOrder = { ...selectedOrder, notes };
		}
	} catch (err) {
		logger.error("Failed to save notes:", err);
		addToast("Failed to save notes.");
	} finally {
		notesSaving = false;
	}
}

function exportCSV() {
	const csvContent = buildOrdersCsv(filteredOrders);

	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = `orders-${yearFilter === "all" ? "all" : yearFilter}.csv`;
	link.click();
	URL.revokeObjectURL(url);
}

const deepLinkedRecordId = $derived($page.url.searchParams.get("open"));
let openedRecordId = "";
$effect(() => {
 const id = deepLinkedRecordId;
 if (!id) { openedRecordId = ""; return; }
 if (!records.enabled || !id || openedRecordId === id) return;
 openedRecordId = id;
 let active = true;
 void records.open(id).then((row) => { if (active && row && deepLinkedRecordId === id && !selectedOrder) { openOrderDetails(toAdminOrder(row)); } });
 return () => {active = false;};
});
async function exportRecords() {
 if (!records.enabled) { exportCSV(); return; }
 const rows = await records.all();
 if (!rows) return;
 try { downloadRecordsCsv(rows, "orders.csv"); } catch (error) { addToast(error instanceof Error ? error.message : "Export failed."); }
}
</script>

{#if !records.enabled && ordersQuery.isLoading}
	<LoadingState />
{:else}
<div class="orders-page admin-page">
	<header class="page-header">
		<h1>orders</h1>
	</header>

	<!-- Revenue as inline text -->
	<div class="stats-line" aria-label="gross payment totals">
		{#each filteredGrossPayments.groups as gross, index}
			{#if index > 0}<span class="stat-sep">&middot;</span>{/if}
			<span class="stat-item">
				<span class="stat-label">{records.enabled ? "matching page gross" : "filtered gross"}</span>
				<span class="stat-value">{formatStripeMinorUnits(gross.totalMinorUnits, gross.currency)}</span>
				<span class="stat-sub">{gross.orderCount} orders</span>
			</span>
		{/each}
		{#if !records.enabled && filteredGrossPayments.groups.length > 0 && allGrossPayments.groups.length > 0}
			<span class="stat-sep">&middot;</span>
		{/if}
		{#if !records.enabled}
		{#each allGrossPayments.groups as gross, index}
			{#if index > 0}<span class="stat-sep">&middot;</span>{/if}
			<span class="stat-item">
				<span class="stat-label">{records.enabled ? "page gross" : "loaded gross"}</span>
				<span class="stat-value">{formatStripeMinorUnits(gross.totalMinorUnits, gross.currency)}</span>
				<span class="stat-sub">{gross.orderCount} orders</span>
			</span>
		{/each}
		{/if}
		{#if filteredGrossPayments.groups.length === 0 && allGrossPayments.groups.length === 0}
			<span class="stat-item"><span class="stat-label">gross payments unavailable</span></span>
		{/if}
	</div>
	{#if allGrossPayments.unknownCurrencyOrderCount > 0 || allGrossPayments.invalidAmountOrderCount > 0}
		<p class="stats-note">
			{#if allGrossPayments.unknownCurrencyOrderCount > 0}
				{allGrossPayments.unknownCurrencyOrderCount} orders have unknown payment currency.
			{/if}
			{#if allGrossPayments.invalidAmountOrderCount > 0}
				{allGrossPayments.invalidAmountOrderCount} orders have invalid gross amounts.
			{/if}
			Affected orders are excluded from monetary totals.
		</p>
	{/if}

	<!-- Filters -->
	<div class="filter-bar">
		<input
			type="text"
			bind:value={searchQuery}
			placeholder="search by email, order #, or name..."
			aria-label="Search orders"
			class="filter-search"
		/>
		<select bind:value={periodFilter} class="filter-select" aria-label="Filter by time period">
			<option value="all">all time</option>
			<option value="today">today</option>
			<option value="week">this week</option>
			<option value="month">this month</option>
		</select>
		<select bind:value={yearFilter} class="filter-select" aria-label="Filter by year">
			<option value="all">all years</option>
			{#each availableYears as year}
				<option value={year}>{year}</option>
			{/each}
		</select>
		<select bind:value={statusFilter} class="filter-select" aria-label="Filter by status">
			{#each statuses as status}
				<option value={status}>
					{status === 'all' ? 'all statuses' : status}
				</option>
			{/each}
		</select>
		{#if !records.enabled}<button class="btn-export" onclick={() => void exportRecords()}>
			export csv
		</button>{/if}
	</div>

	<!-- Orders table -->
	<RecordPagination {records} onexport={() => void exportRecords()} />
	<OrderTable
		orders={filteredOrders}
		onorderclick={openOrderDetails}
		onupdatestatus={updateStatus}
	/>
</div>

{#if selectedOrder}
	<OrderDetailModal
		order={selectedOrder}
		onclose={closeModal}
		onupdatestatus={updateStatus}
		onsavenotes={saveNotes}
	/>
{/if}
{/if}

<style>
	.orders-page {
		padding: 48px 40px;
		max-width: 1200px;
	}

	.page-header {
		margin-bottom: 32px;
	}

	.page-header h1 {
		font-family: "Chillax", sans-serif;
		font-size: 1.8rem;
		font-weight: 500;
		color: var(--admin-heading);
		margin: 0;
		letter-spacing: -0.01em;
	}

	/* Stats line */
	.stats-line {
		display: flex;
		align-items: baseline;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 32px;
		padding-bottom: 24px;
		border-bottom: 1px solid var(--admin-border);
	}

	.stats-note {
		margin: -20px 0 32px;
		font-size: 0.78rem;
		color: var(--admin-text-subtle);
	}

	.stat-item {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
	}

	.stat-label {
		font-size: 0.82rem;
		color: var(--admin-text-muted);
	}

	.stat-value {
		font-size: 1.1rem;
		font-weight: 500;
		color: var(--admin-heading);
	}

	.stat-sub {
		font-size: 0.78rem;
		color: var(--admin-text-subtle);
	}

	.stat-sep {
		color: var(--admin-text-subtle);
	}

	/* Filters */
	.filter-bar {
		display: flex;
		gap: 10px;
		margin-bottom: 24px;
		flex-wrap: wrap;
	}

	.filter-search {
		flex: 1;
		min-width: 200px;
		padding: 7px 12px;
		background: transparent;
		border: 1px solid var(--admin-border-strong);
		border-radius: 6px;
		color: var(--admin-text);
		font-size: 0.83rem;
		font-family: "Synonym", system-ui, sans-serif;
		outline: none;
		transition: border-color 0.15s;
	}

	.filter-search:focus {
		border-color: var(--admin-accent);
	}

	.filter-search::placeholder {
		color: var(--admin-text-subtle);
	}

	.filter-select {
		padding: 7px 12px;
		background: var(--admin-dropdown-bg);
		border: 1px solid var(--admin-border-strong);
		border-radius: 6px;
		color: var(--admin-text);
		font-size: 0.83rem;
		font-family: "Synonym", system-ui, sans-serif;
		outline: none;
	}

	.btn-export {
		padding: 7px 14px;
		background: transparent;
		border: 1px solid var(--admin-border-strong);
		border-radius: 6px;
		color: var(--admin-text);
		font-size: 0.82rem;
		font-family: "Synonym", system-ui, sans-serif;
		cursor: pointer;
		transition: color 0.15s, border-color 0.15s;
		white-space: nowrap;
	}

	.btn-export:hover {
		color: var(--admin-heading);
		border-color: var(--admin-text-muted);
	}

	@media (max-width: 768px) {
		.orders-page {
			padding: 20px 16px;
		}

		.filter-bar {
			flex-direction: column;
		}

		.filter-search {
			min-width: unset;
		}

		.stats-line {
			gap: 8px;
		}

		.stat-sep {
			display: none;
		}

		.stat-item {
			flex-basis: 100%;
			gap: 6px;
			margin-bottom: 4px;
		}
	}
</style>
