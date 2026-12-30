---
"@jessepomeroy/admin": patch
---

A lost connection no longer restarts a large delivery upload from zero. The finished parts are kept and only the interrupted part is sent again, for up to about 15 minutes without a connection. Hosts need no changes.
