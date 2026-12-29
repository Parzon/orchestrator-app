# 0001. The voice detector is worked out in our own JavaScript

Date: 2026-12-29

**Situation.** Hands-free must notice the end of speech in a room with a fan, music or a television. Loudness alone does not do: with music only 10 dB softer than the voice it found the right end in 13 of 73 sentences.

**Choice.** Silero VAD 6.3 (MIT, 1.2 MB), its weights as published, and its arithmetic in 150 lines (`web/ear/net.js`). It gives the numbers of the original to 0.00001 and takes 0.35 ms for 32 ms of sound (this server's processor, Node 18).

**Measured** on 73 sentences of LibriSpeech (CC BY 4.0) with made noise, one second of silence as the end. "Right" is one end, after the last word, within 3.5 s:

| Behind the voice | right of 73 | cut in a pause | not ended | median wait |
|---|---|---|---|---|
| nothing | 71 | 2 | 0 | 1.09 s |
| fan, 5 dB softer | 72 | 1 | 0 | 1.09 s |
| music, 5 dB softer | 72 | 1 | 0 | 1.22 s |
| six voices, 20 dB softer | 68 | 5 | 0 | 1.08 s |
| six voices, 10 dB softer | 53 | 4 | 16 | 1.10 s |
| one voice (television), 20 dB softer | 69 | 4 | 0 | 1.08 s |
| one voice, 10 dB softer | 50 | 3 | 20 | 1.16 s |

A minute of fan, rain or music alone started nothing. A minute of voices alone started 4 to 6 recordings: **a detector of speech cannot know that a television is not the owner.**

**Rejected.** onnxruntime-web: 10 MB of WebAssembly for a network of 309 thousand weights. A second model for "has he finished?" (Smart Turn): larger, on the server it costs a round trip, and it is reported to be wrong at 28% of the pauses inside spoken numbers.

**Cost.** A new version of Silero with another shape means changing `net.js`. The test against the original's numbers will say so.
