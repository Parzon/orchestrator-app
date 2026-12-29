# 0002. Hands-free is a talk in which the owner may speak over the answer

Date: 2026-12-29, changed on the same evening

**Situation.** Faults in iOS 27 speak against an open microphone while sound is played: it crackles (WebKit 326286, reported as repaired in 27.2) and goes dull with AirPods (311451). The first version closed the microphone during each answer. After using it the owner decided: "It should be a hands-free mode, definitely: it should talk back, interruption, all of that."

**Choice.** One tap begins a talk. It ends with a tap, two minutes without speech, three recordings without words, or when the app is left. Nothing but a touch opens the microphone. While an answer is spoken it stays open:
1. The page holds the voice as soon as somebody speaks who is not the answer itself (`ear/echo.js`). That costs nothing: it can go on at the same word.
2. The recording goes to the orchestrator with the place where the answer was held (`over`, `over_n`, `over_ms`). It decides in one step whether that was meant for it. "Mhm", "okay", a cough: `no-answer` or `nothing-heard`, and the voice goes on at the word that was cut.
3. Otherwise the answer ends there, and both sides know how much of it was heard.
Switching "Interrupt by speaking" off closes the microphone during answers, as before. Then a tap interrupts. Switching "Hands-free" off gives hold to talk.

**Measured** on 816 mixed scenes by room-voice (AMI meetings, CC BY 4.0, with the Captain's voice as echo). Tuned on one half of the voices; these are the others, with the real recogniser and the orchestrator's own rule:

| | echo removed or a tenth of it left | a third left | as loud as he is (no canceller) |
|---|---|---|---|
| He says something: the answer stops | 72 of 72 | 21 of 24 | never: tap |
| ... with a film or a kitchen behind him | 24 of 24 | not in the set | 6 of 12 |
| "Mhm", cough, laugh: it goes on (quiet room) | 103 of 111 | 35 of 37 | 74 of 74 |
| ... with a film or a kitchen behind him | 43 of 60 | not in the set | 30 of 30 |

Held after 0.2 s in the middle. In Chrome, from his first sound to silence: 165, 178 and 240 ms.

**How the guard learns the echo.** Peak against peak over a whole second, from speech-like moments only, quickly in the first two seconds and then slowly: otherwise a silent beginning teaches that there is no echo, dishes teach a loud one, and his own voice locks him out. All three happened. The microphone's sound is judged by what was in the air when it was heard, because a busy phone hands it over late.

**Rejected.** Speech recognition of the browser (goes deaf on iOS 27 after a sound was played, 321436). Deciding here what a "mhm" is: two places would then have to agree on it.

**Cost.** A television behind him can end an answer after his "mhm", because its words are taken for his. The echo scenes are computed, not recorded in a room.
