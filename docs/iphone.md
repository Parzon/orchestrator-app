# The app on an iPhone

As of 29 December 2026: iOS 27.3 (14 December 2026) is the newest version. Every limit below has its source. The owner uses it on an iPhone 14 Pro in Chrome (which is WebKit, like every browser on iOS). What is marked "not tried" comes from Apple's documents or from bug reports by others.

## Before you begin
- **Tailscale** is installed on the iPhone and switched on. The app reaches the server only that way.
- The address begins with **https://**. Without it Safari gives no page the microphone. `tailscale serve` provides it (server side, see the README of the orchestrator); the name ends in `.ts.net`.

## Put it on the Home Screen
1. Open the address in **Safari**.
2. Tap the Page Menu button, then **Share** (with the tabs at the bottom or top: the Share button).
3. **Add to Home Screen**, leave **Open as Web App** on, **Add**. ([Apple](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios))
4. Open it from the new icon, hold the globe, and allow the microphone.

**App or Safari?** You can choose, and there is one real difference:

| | Icon on the Home Screen, "Open as Web App" on | The page in Safari (a bookmark, or the same switch off) |
|---|---|---|
| Whole screen, own place among the apps | yes | no |
| Microphone question | **after every new start of the app** ([WebKit 327237](https://bugs.webkit.org/show_bug.cgi?id=327237), open, seen on 27.0.1) | once: Page Menu, Website Settings, Microphone, **Allow** |
| Opened by a Shortcut | no reliable way, see below | yes |
| Notifications | possible (the app does not use them yet) | no |

If the question after each start annoys you more than Safari's bars, use Safari.

## Start it with one press
A Shortcut that opens the page and listens at once. Make it once:
1. App **Shortcuts**, **+**, action **Open URLs**, address `https://YOUR-SERVER.ts.net/?listen`. Name it, for example, "Orchestrator".
2. Give it to one of these:
   - **Action Button** (iPhone 15 Pro and later, so not on a 14 Pro): Settings, Action Button, swipe to **Shortcut**, choose it. ([Apple](https://support.apple.com/guide/shortcuts/apdfea15680b/ios))
   - **Back Tap** (iPhone 8 and later): Settings, Accessibility, Touch, **Back Tap**, Double Tap or Triple Tap, choose it. ([Apple](https://support.apple.com/111772))
   - **Siri:** say "Siri, Orchestrator". The name of the Shortcut is the phrase.
   - **A phrase of your own without "Siri":** Settings, Accessibility, **Vocal Shortcuts**.

What to expect:
- It opens **Safari**, not the icon on the Home Screen. A `webapp://` address that opened the icon in a test version of iOS 26 was reported in April 2026 as no longer working ([Glide community](https://community.glideapps.com/t/ios-26-beta-opening-an-installed-web-app-with-an-open-url-action/82464)).
- A locked iPhone wants Face ID first, because a Shortcut that opens an app needs that ([Apple](https://support.apple.com/en-euro/guide/shortcuts/apd33e6b4bfd/5.0/ios)).
- `?listen` opens the microphone at once if Safari may already use it (**Allow** in Website Settings). Otherwise the page says "Tap to start" and needs one tap. Not tried on a device.

## Ask without opening anything
A Shortcut can ask the orchestrator directly and speak the answer. Speech becomes text on the phone, and the page is not needed. **Written from the documents, not tried on a device.**
1. **Dictate Text**.
2. **Generate Hash** (MD5) of **Current Date** and the dictated text. This is the 32-digit key.
3. **Get Contents of URL**: `https://YOUR-SERVER.ts.net/api/say?key=` + the hash. Method POST. Headers: `X-Orchestrator` = `1`, `Origin` = `https://YOUR-SERVER.ts.net`. Request body JSON: `text` = the dictated text, `session` = `shortcut`, `speak` = false (type Boolean).
4. **Get Dictionary Value** `id`.
5. **Repeat** 15 times: **Wait** 1 second; **Get Contents of URL** `https://YOUR-SERVER.ts.net/api/turns/` + id; **If** `state` is `done`: get `text`, **Speak Text**, **Stop This Shortcut**. If `state` is `confirm`: speak "Please confirm in the app" and stop.
6. After the loop: Speak Text "I am still working on it. Look in the app."

Because it opens no app, this Shortcut may also run on a locked phone, started by Siri or by a phrase of your own (**Vocal Shortcuts**; [TechRadar](https://techradar.com/phones/this-new-ios-18-voice-control-feature-could-be-even-more-useful-than-the-new-siri) says so for iOS 18). That is the nearest thing to a wake word that an iPhone allows.

Known trouble: started by the Action Button, Dictate Text was reported to show a text field instead of listening, while the same Shortcut started by Siri listened ([Apple forum 770847](https://developer.apple.com/forums/thread/770847), from an earlier iOS; not checked on 27). Nothing that needs a tap can be confirmed this way, and that is intended.

## What cannot work
- **A wake word on a locked phone, or while another app is open.** An app from the Home Screen loses the microphone as soon as it is not on the screen or the phone locks ([WebKit 239602](https://bugs.webkit.org/show_bug.cgi?id=239602), [226620](https://bugs.webkit.org/show_bug.cgi?id=226620)). Only Siri and Vocal Shortcuts listen then. So the app closes the microphone itself when you leave it, and sends what you had said so far.
- **Going on speaking after you lock the phone.** Do not count on it.
- **News on a locked phone.** The app looks for results only while it is on the screen. Push messages are possible for an icon on the Home Screen, after a tap that allows them ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)), but the orchestrator would have to send them through Apple's servers. Not built.
- **Choosing the loudspeaker or the headphones.** iOS decides. While the microphone is open, sound through AirPods and the phone is reported as dull and mono for the rest of the session ([WebKit 311451](https://bugs.webkit.org/show_bug.cgi?id=311451), open).

## Faults in iOS that this app goes round
| Fault | What you would have noticed | What the app does |
|---|---|---|
| Sound crackles while the microphone is open with echo cancelling: iOS 27.0 and 27.0.1; one tester says 27.2 repaired it ([326286](https://bugs.webkit.org/show_bug.cgi?id=326286), open) | A scratchy voice; without echo cancelling a whisper from the earpiece | If you hear it: switch **Interrupt by speaking** off in the settings. Then the microphone is closed while the answer plays, and a tap interrupts. Better: update to 27.2 or later |
| Sound of an app that was in the background stays silent ([291892](https://bugs.webkit.org/show_bug.cgi?id=291892), [295518](https://bugs.webkit.org/show_bug.cgi?id=295518), open; one tester says 26.2 repaired the first) | The answer appears, but you hear nothing | One `<audio>` element whose source is set anew for each sentence, no Web Audio for the voice. If it is silent all the same: close the app in the App Switcher and open it again |
| The built-in speech recognition of the browser goes deaf after a sound was played ([321436](https://bugs.webkit.org/show_bug.cgi?id=321436), open) | It would stop understanding after the first answer | Not used. The recording goes to the server |
| The microphone stays unavailable after the system's sound service was reset (repaired in [Safari 27.2](https://developer.apple.com/documentation/safari-release-notes/safari-27_2-release-notes)) | "The microphone is not allowed", although it is | Update to 27.2. Before that: restart Safari |
| The microphone needs 0.5 to 0.9 s to open, by the report of one tester ([326286](https://bugs.webkit.org/show_bug.cgi?id=326286)) | The first word is missing | Speak when the red point says **Microphone open** |

**The silent switch.** The answer is always heard, as in any player. The soft sounds (sent, working, trouble) obey the switch: iOS treats Web Audio like a ringtone ([WebKit 237322](https://bugs.webkit.org/show_bug.cgi?id=237322)). While the microphone is open iOS treats the page like a call, so the sound "listening" may be heard even then. Not tried.

**No vibration.** iOS gives web pages no way to vibrate. A trick with a hidden switch worked up to iOS 26.4 and is reported to be closed since 26.5 ([ios-haptics](https://unpkg.com/ios-haptics@3.1.1/README.md)).

**The first and the last word.** Recording begins as soon as iOS hands over the microphone, and only then the rising sound comes: it means "speak now". 0.3 seconds after lifting the finger are still taken. The voice detector (1.2 MB) is loaded when the app starts, no longer with the first press. The last line of the settings says how long the microphone took to open and how much was recorded.

**Sound begins only after a touch.** The first tap on the page unlocks it. After a restart the page may say "Tap to hear the answer". **The screen stays on** in hands-free; for icons on the Home Screen that needs iOS 18.4 or later ([Apple](https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes)).

## Not tried: please test on your iPhone, in this order
1. Hold the globe and speak. Is the first word there? Does the red point go out when you let go?
2. The answer: loud enough, from the loudspeaker? With the switch on silent? With AirPods?
3. **Speak over an answer.** Does it stop at once? Does it ever stop by itself? Does a "mhm" let it go on? Try it with the phone on the table, at the ear, and with AirPods. This was measured only with computed echoes.
4. Go to another app during an answer and come back. Is the next answer heard?
5. Turn Tailscale off, speak, turn it on. "Turn on Tailscale. Your words are kept", and then the answer?
6. Leave the Wi-Fi during a long answer.
7. Back Tap with `?listen`.
