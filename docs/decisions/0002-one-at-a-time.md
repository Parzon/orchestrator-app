# 0002. Hold or tap to talk; the microphone is closed while the answer is played

Date: 2026-12-29

**Situation.** The first plan was a talk like on the telephone: always open, and the owner interrupts by speaking. Open faults in iOS 27 speak against it: sound crackles while the microphone is open (WebKit 326286), and it goes dull with AirPods (311451).

**Choice.** (The lead's decisions 7, 8 and 12, from the research in ORCHESTRATOR_FINDINGS 6, 7, 10 and 11; ideas from OpenClaw, Hermes Agent and TapQ.) The default is hold to talk, or tap to start and tap to send: a finger is the fastest detector of the end of speech and never cuts anybody off. Hands-free waits for one second of silence. A touch interrupts the answer. After the agent's own question the microphone opens once. Three recordings without words end hands-free.

Interrupting by voice remains as a setting for devices with good echo cancelling. It has its own guard (`ear/echo.js`) that learns how loudly the answer comes back, and holds the answer first and drops it only when real words were heard.

**Rejected.** Speech recognition of the browser (goes deaf on iOS 27 after a sound was played, 321436).

**Cost.** Hands-free on a phone needs a moment (about half a second to a second, by a report) to open the microphone after each answer.
