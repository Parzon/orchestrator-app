# 0004. What was said is kept until it has arrived, and counts once

Date: 2026-12-29

**Situation.** The phone reaches the server over Tailscale from anywhere. A link can break after the words have arrived and before the answer is back. "Turn on the heating" twice is harmless, "send it" is not.

**Choice.** (The lead's decision 22.) Each recording gets a key of 32 hexadecimal digits and goes to IndexedDB before it is sent. It is repeated with the same key, only to an orchestrator whose `/health` says `remembers_keys`. After two minutes it is not sent without a tap: the wish may be over.

**Rejected.** Asking the owner each time that something may have arrived: too often in a lift.

**Cost.** Without a connection recordings lie on the phone until they are sent or refused.
