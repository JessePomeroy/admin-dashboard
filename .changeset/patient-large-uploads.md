---
"@jessepomeroy/admin": patch
---

A lost connection no longer restarts a large delivery upload from zero. The finished parts are kept and only the interrupted part is sent again, for up to about 15 minutes without a connection. The page keeps showing that the upload was interrupted, and a file paused while offline finishes after resume. Hosts need no changes.
