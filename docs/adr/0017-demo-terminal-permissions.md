# Verify terminal permissions at both ends of a demo read

The Windows reader reports the terminal Algo Trading switch and external
Python trading permission separately. Both observations must explicitly
confirm each restriction. A missing or non-boolean flag fails its check.
Recheck the original quote age after the last identity read to reject slow
responses. These observations cannot detect transient changes between reads.

The diagnostic remains read-only and cannot grant execution privileges.
Synthetic tests supply the terminal observations. Broker acceptance is pending.
