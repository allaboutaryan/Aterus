# The 15-minute iPhone check

A short run on a real iPhone, in order, to confirm what the automated suites cannot: a physical
phone, a real Safari, a real Home Screen app and real alerts. Everything below happens between
your iPhone and your own Mac. Nothing asks for an account, and no public address is opened
unless you turn on phone access yourself.

What you need: the Mac running Aterus, awake and unlocked; an iPhone on iOS 16.4 or newer (web
alerts need that); both on the same Wi-Fi, or phone access turned on if you want to try it from
outside. Keep a note open — the last section says what to write down.

## 1 · Pair the phone (2 minutes)

- [ ] On the Mac, open **Devices** and press **Create QR code**. A QR code appears.
- [ ] Scan it with the iPhone camera and open the link.
- [ ] Give the device a name and tap **Connect device ↗**. The phone shows a 6-digit code.
- [ ] Type that code on the Mac and approve. The phone lands on **Sessions**.

Expected: one step on the phone, one approval on the Mac. The pairing link never stays in the
address bar. **Write down** how long it took and anything you had to guess.

## 2 · Add it to the Home Screen (1 minute)

- [ ] On Sessions the phone shows a **Finish setting up** card. Tap **How** on the first step.
- [ ] Follow it: **Share → Add to Home Screen → Add**.
- [ ] Open the new Aterus icon. You are still signed in, and the card no longer asks for this.

Expected: the app opens without Safari's bars, and the first step is ticked.

## 3 · Start a session (3 minutes)

- [ ] Tap **＋ New session**. The line at the top says where it will run.
- [ ] Pick an installed agent, choose a folder, and tap **Start**.
- [ ] The terminal opens. Type a short message and press send.

Expected: the agent answers. The text is readable without zooming, and the key bar sits above
the keyboard. **Write down** anything you had to scroll to find.

## 4 · Answer a question with one tap (2 minutes)

- [ ] Ask the agent for something it must get approval for, for example `run npm test`.
- [ ] When it asks, the session page shows **This agent is waiting for an answer** with its own
      choices above the message box.
- [ ] Tap **Yes**. It says *Sent. Waiting for the agent…* and the bar goes when the agent moves on.

Expected: one tap, no decoding of keys. For an agent whose keys Aterus has not verified there
is no bar — the key bar answers it as before, and that is not a fault.

## 5 · Alerts (2 minutes)

- [ ] With a session running, the setup card offers **Turn on alerts**. Tap it and allow the
      iPhone prompt.
- [ ] Leave the session (**Back**), lock the phone, and make the session need an answer again.
- [ ] The alert arrives on the lock screen. Tap it.

Expected: the app opens on the session that needs you. The alert says a session needs you and
nothing about the work, unless you turned on lock-screen details in Settings.

If you blocked the prompt by mistake, the card tells you the exact way back: **Settings →
Notifications → Aterus → Allow Notifications**. Try that path and check it is right on your iOS
version.

## 6 · Leaving and coming back (2 minutes)

- [ ] Half-type a message, then tap **Back**. The agent keeps running.
- [ ] Open the session again: the half-typed message is still there.
- [ ] Close the app completely and reopen it from the Home Screen icon.

Expected: the session list comes back without pairing again, and a session you started is still
running.

## 7 · A bad connection (2 minutes)

- [ ] Turn on Airplane mode. The page says it is offline, in place, without losing the session.
- [ ] Turn it off. It reconnects on its own.
- [ ] Put the Mac to sleep, then wake it. The phone recovers without pairing again.

Expected: no blank screen, no error you have to dismiss, nothing lost.

## What to write down

For anything that did not match, note the step number, what you saw, and what you expected. Add:

- iPhone model, iOS version, and whether you ran it from the Home Screen icon or Safari.
- Whether phone access (the tunnel) was on, and the Mac's Aterus version from Settings.
- Anything that took longer than it should, or that you could not find.

Send that note with the version, and nothing else: no screenshots of your work, and never a
pairing link or code.
