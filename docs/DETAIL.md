# KVM Live

A DSH panel that shows the desktop of the computer attached to the GLKVM and lets a DeepSeek agent drive it for you.

## Use

1. Click **KVM Live** in the left sidebar. The peer desktop appears. If it is not configured yet, click **设置** in the top-right and fill the GLKVM address and password (saved to `~/.dsh/kvm-live.local.json` via the host, chmod 600); the panel reconnects.
2. Click **开始** (top-left) to enter Live: the microphone stays on and the browser does voice-activity detection, so just speak. Click **停止** to leave Live; then hold **Option+Space** to push-to-talk one request, or type in the box below the screen.
3. The agent looks at the screenshot, emits Freefall-style commands (`click`, `double`, `drag`, `scroll`, `type`, `press`, `wait`, `say`, `done`) and they are sent to the GLKVM as USB HID input.
4. **Take over at any time.** Click the remote screen or press 接管: the agent stops and your mouse / keyboard goes straight to the remote computer. Move/click on the image and type while the view is focused. Press 开始 again to resume Live.

The header's traffic-light dot is green when the KVM is online (red otherwise); **设置** and **全屏 / 取消全屏** sit to its right. Every log line is also appended to `<workspace>/kvm-live-sessions/YYYY-MM-DD.md` so the session content can be found from the workspace files. A DSH session named **KVM Live 会话记录** is also created in the default Workspace group (expand 默认工作区 in the sidebar and click it to see the same log as a conversation).

## What it uses

- GLKVM (GL.iNet, kvmd 4.82) HTTPS API: `POST /api/auth/login`, `POST /api/hid/events/...`, `GET /api/hid`.
- A helper Google Chrome window attached over its local DevTools protocol (port 9333), logged into the GLKVM page, with its WebRTC <video> frame drawn to a canvas for screenshots. Chrome is launched lazily and can be closed at any time.
- DeepSeek Chat Completions (`deepseek-flash`, thinking disabled) with the screenshot as an inline image, following the Freefall command grammar and guidance. It authenticates with the current DSH session's DeepSeek account credential (the `deepseek-account-platform/default` token in `$DSH_HOME/.credentials.yaml`, sent as `x-dsh-auth-token`); a `deepseekApiKey` config value is the API-key fallback.
- DSH `speechToText` (DeepSeek ASR) for speech in both modes: Live uses a browser voice-activity detector on a 16 kHz AudioContext and sends each utterance; stopped mode records while Option+Space is held. Audio is encoded as canonical 16 kHz mono PCM16 WAV.

## Limits

- Live is local voice-activity-detected, always-on listening plus the DeepSeek planner; it is not Gemini Live full-duplex audio. There is no spoken reply; `say` and progress are shown in the panel log.
- A turn that only says something (`say`) ends the loop instead of asking the model again; a repeated identical command set also stops it.
- Coordinates are the 1280-wide screenshot the model sees and are converted to the GLKVM's absolute digitizer range.
- The peer needs no macOS permissions: it sees the GLKVM as a USB keyboard/mouse and an HDMI source. The only macOS permission is the DSH app's own Microphone permission for voice input.
- Do not close the helper Chrome window while Live is in use.
- The GLKVM's own screen-sharing / current remote-control session may show a black screen; KVM Live sees exactly what the HDMI input shows.
