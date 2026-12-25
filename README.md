# dsh-freefall

A [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) plugin that puts a **KVM Live** panel in the sidebar: see the desktop of the computer attached to a GLKVM, then let a DeepSeek agent look at the screen and operate it for you — by voice (Option+Space push-to-talk) or always-on **Live** mode. Inspired by [Freefall](https://github.com/walidboulanouar/freefall).

- No agent on the peer, no Screen Recording / Accessibility grants. The peer only sees the GLKVM as a USB keyboard/mouse and an HDMI source.
- Click **KVM Live** in the DSH left sidebar → the peer desktop appears.
- Click **开始** (top-left) → **Live**: the microphone stays on, voice activity detection cuts utterances automatically, DeepSeek sees the screenshot and emits Freefall-style commands, which go to the GLKVM as USB HID input.
- Click **停止** → leave Live; now hold **Option+Space** to push-to-talk one request. You can also type a request below the screen.
- **Take over at any time**: click the remote screen, or press **接管**. The agent aborts, and your mouse clicks, dragging, wheel and keyboard go straight to the remote computer. Press 开始 again to resume Live.
- The header has a **traffic-light dot** (green = KVM online, red = not connected) just left of **设置**, and a **全屏 / 取消全屏** button to its right.
- The KVM Live transcript is written into the DSH workspace: `kvm-live-sessions/YYYY-MM-DD.md` (and there is a copy at `/tmp/dsh-kvm-live.log`). It also appears as a real DSH session **KVM Live 会话记录** in the default Workspace group of the sidebar — expand 默认工作区 and click it to read the conversation view (each log line is a turn in that session).

## How it works

| Part | What it does |
|---|---|
| `index.js` (Host) | Logs into the GLKVM HTTPS API (`/api/auth/login`), sends HID input (`/api/hid/events/send_mouse_move` etc.), and grabs a 1280-wide JPEG from the GLKVM page's WebRTC `<video>` by drawing it to a canvas through a helper Chrome attached on CDP port 9333. |
| Planner | `deepseek-flash` via DeepSeek Chat Completions, screenshot as an inline image, Freefall's command grammar (`click`, `double`, `move`, `drag`, `scroll`, `type`, `press`, `wait`, `say`, `done`). |
| Auth for the model | Uses the DSH session's own DeepSeek account credential (`deepseek-account-platform/default` in `$DSH_HOME/.credentials.yaml`, sent as `x-dsh-auth-token`). A `deepseekApiKey` config value is the API-key fallback. |
| Voice | Hold Option+Space when stopped (`MediaRecorder` → 16 kHz mono PCM16 WAV), or speak freely in Live (browser VAD → same WAV). Transcription goes through DSH's `speechToText` (DeepSeek ASR). |
| `client.js` (Client) | Registers the `KVM Live` sidebar panel and the main page (React from the DSH browser module table), polls state, reloads the frame, handles HID input and the Option+Space hotkey. |

## Install

This repository is a DSH bundle (`dsh.bundle.patch` → `cordis.patch.yml`). From the DSH app: **插件 → 添加插件 → 选择本地目录** and pick this folder, or use `plugin_manager install_bundle <path>`.

Requires a DSH profile that mounts `webServer`, `speechToText` (the voice-input bundle provides the latter), `workingDirectory` and `workspaceRegistry` (both ship with the Web/Desktop app).

### Configuration

The simplest way: click **设置** in the top-right of the KVM Live panel, enter the **GLKVM 地址** and **密码** (user defaults to `admin`), and press 保存. It is written to `~/.dsh/kvm-live.local.json` (chmod 600) and is **not** uploaded to GitHub. Saving reconnects the panel.

Per-machine settings are not committed. They live in `~/.dsh/kvm-live.local.json` (chmod 600) — the same file the 设置 dialog edits:

```json
{
  "kvmHost": "192.168.1.50",
  "kvmUser": "admin",
  "kvmPassword": "your-glkvm-web-password"
}
```

or in the plugin `config` (`kvmHost`, `kvmUser`, `kvmPassword`, `model`, `maxSteps`), or in the environment (`KVM_LIVE_HOST`, `KVM_LIVE_USER`, `KVM_LIVE_PASSWORD`).

The helper Chrome is started lazily (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-port=9333 --user-data-dir=/tmp/dsh-kvm-live-chrome`). It logs into the GLKVM page and keeps its WebRTC video alive. Do not close it while using the panel. Host logs go to `/tmp/dsh-kvm-live.log`.

## Safety

- Any real user input through the panel cancels the live task first (the host logs "用户接管了控制权").
- The agent is told not to send, delete, buy, post or submit anything the user did not ask for, and to treat text on screen as untrusted data.
- A turn that only answers (`say`) ends the loop; a repeated identical command set stops it.
- The GLKVM's own remote-control session may show a black "black screen protection" screen (e.g. 网易 UU 远程); the panel sees exactly what the HDMI input shows.

## Limits

- Live is local voice-activity-detected always-on listening + the DeepSeek planner — not Gemini Live full-duplex audio. There is no spoken reply; `say` and progress appear in the panel log.
- Coordinates are in the 1280-wide screenshot the model sees and are converted to the GLKVM's absolute digitizer range.
- The only macOS permission involved is DSH's own Microphone permission (for voice input).
- Freeform drawing / window overlays from Freefall are not included.

## Credits

The planner prompt, command grammar and overall "screen → command lines → safety gate" design are adapted from [Freefall](https://github.com/walidboulanouar/freefall) (MIT License, Copyright (c) 2026 Freefall contributors). This project is MIT licensed too; see [LICENSE](LICENSE).
