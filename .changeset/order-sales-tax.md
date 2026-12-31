---
"@jessepomeroy/admin": minor
---

Show sales tax on orders. When an order carries a positive `tax` no greater
than its total, the order detail lists the item subtotal and sales tax above
the total, and the orders CSV export adds a "Sales Tax (Minor Units)" column
after the fee columns. The order detail now sets item and summary amounts in a
right-aligned column with a rule above the summary. Orders without tax show
only the total and export a blank tax cell; gross payment totals are unchanged.
`Order` gains an optional `tax` field.
