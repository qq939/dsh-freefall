window.__ModuleLoader__.load({
  id: 'dsh-freefall',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const PANEL_ID = 'kvm-live'
    let clientCtx = null

    function KvmIcon(props) {
      const size = (props && props.size) || 18
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 2.5, y: 3.5, width: 19, height: 12.5, rx: 2 }),
        h('path', { d: 'M8 20h8M12 16v4' }),
        h('path', { d: 'M12.3 7.2l3.8 6.1-3.2-.3 1.6 3-1.5.7-1.6-3.1-1.7 1.4z' }),
      )
    }

    function b64FromBytes(u8) {
      let s = ''
      const chunk = 0x8000
      for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk))
      return btoa(s)
    }

    // Recording blob (webm/ogg) -> canonical 16 kHz mono PCM16 WAV.
    async function blobToWav(blob) {
      const ab = await blob.arrayBuffer()
      const AC = window.AudioContext || window.webkitAudioContext
      const ac = new AC({ sampleRate: 16000 })
      let buf
      try { buf = await ac.decodeAudioData(ab) } finally { try { ac.close() } catch (e) {} }
      const ch = buf.getChannelData(0)
      let src = ch
      if (buf.sampleRate !== 16000) {
        const ratio = buf.sampleRate / 16000
        const n = Math.floor(ch.length / ratio)
        src = new Float32Array(n)
        for (let i = 0; i < n; i++) src[i] = ch[Math.floor(i * ratio)]
      }
      const pcm = new Int16Array(src.length)
      for (let i = 0; i < src.length; i++) {
        const s = Math.max(-1, Math.min(1, src[i]))
        pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767)
      }
      const out = new ArrayBuffer(44 + pcm.byteLength)
      const dv = new DataView(out)
      const wr = (off, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i)) }
      wr(0, 'RIFF'); dv.setUint32(4, 36 + pcm.byteLength, true); wr(8, 'WAVE')
      wr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
      dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
      wr(36, 'data'); dv.setUint32(40, pcm.byteLength, true)
      new Int16Array(out, 44, pcm.length).set(pcm)
      return new Uint8Array(out)
    }

    // Float32 chunks at 16 kHz -> canonical 16 kHz mono PCM16 WAV (for live listening).
    function wav16FromFloatChunks(chunks) {
      let n = 0
      for (let i = 0; i < chunks.length; i++) n += chunks[i].length
      const out = new ArrayBuffer(44 + n * 2)
      const dv = new DataView(out)
      const wr = (off, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i)) }
      wr(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); wr(8, 'WAVE')
      wr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
      dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
      wr(36, 'data'); dv.setUint32(40, n * 2, true)
      const pcm = new Int16Array(out, 44, n)
      let k = 0
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i]
        for (let j = 0; j < c.length; j++) {
          const s = Math.max(-1, Math.min(1, c[j]))
          pcm[k++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767)
        }
      }
      return new Uint8Array(out)
    }

    const KIND_COLOR = {
      user: 'var(--dsw-alias-brand-primary)',
      agent: 'var(--dsw-alias-label-primary)',
      action: 'var(--dsw-alias-label-secondary)',
      system: 'var(--dsw-alias-label-secondary)',
      error: 'var(--dsw-alias-state-error-primary)',
      say: 'var(--dsw-alias-state-warn-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
    }

    function KvmPage() {
      const [st, setSt] = useState(null)
      const [frameSeq, setFrameSeq] = useState(0)
      const [goal, setGoal] = useState('')
      const [recording, setRecording] = useState(false)
      const [liveMic, setLiveMic] = useState('off')
      const [notice, setNotice] = useState('')
      const [showCfg, setShowCfg] = useState(false)
      const [cfgHost, setCfgHost] = useState('')
      const [cfgPass, setCfgPass] = useState('')
      const [cfgMsg, setCfgMsg] = useState('')
      const [isFull, setIsFull] = useState(false)
      const [fixedFull, setFixedFull] = useState(false)

      const rootRef = useRef(null)
      const stRef = useRef(null); stRef.current = st
      const imgRef = useRef(null)
      const stageRef = useRef(null)
      const recRef = useRef({ recording: false, mr: null, stream: null, chunks: [] })
      const pttHeldRef = useRef(false)
      const liveRecRef = useRef({ active: false, stream: null, ctx: null, node: null, source: null, gain: null, chunks: [], speech: false, silence: 0 })
      const logRef = useRef(null)

      const refreshState = useCallback(async () => {
        try {
          const r = await fetch('/api/kvm-live/state', { cache: 'no-store' })
          const j = await r.json()
          setSt(j)
        } catch (e) { /* server still booting */ }
      }, [])

      useEffect(() => {
        refreshState()
        const id = setInterval(refreshState, 700)
        return () => clearInterval(id)
      }, [refreshState])
      const lastProjRefreshRef = useRef('')
      useEffect(() => {
        const sid = st && st.kvmSessionId
        if (!sid || !clientCtx || !clientCtx.sessions || typeof clientCtx.sessions.refreshProjections !== 'function') return
        const tail = st.log && st.log.length ? st.log[st.log.length - 1].t : 0
        const sig = sid + ':' + tail
        if (lastProjRefreshRef.current === sig) return
        lastProjRefreshRef.current = sig
        try { Promise.resolve(clientCtx.sessions.refreshProjections(sid)).catch(() => {}) } catch (e) {}
      }, [st])

      // cycle the frame URL so the <img> reloads about every 650ms
      useEffect(() => {
        const id = setInterval(() => setFrameSeq((s) => s + 1), 650)
        return () => clearInterval(id)
      }, [])

      const postCmd = useCallback(async (body) => {
        try {
          const r = await fetch('/api/kvm-live/cmd', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const j = await r.json()
          if (j && j.ok === false) setNotice(String(j.error || '出错了'))
          refreshState()
          return j
        } catch (e) { setNotice(String(e.message || e)) }
      }, [refreshState])

      const sendInput = useCallback((payload) => {
        fetch('/api/kvm-live/cmd', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ op: 'input' }, payload)),
        }).then((r) => r.json()).then((j) => {
          if (j && j.live) setSt((old) => (old ? Object.assign({}, old, { live: j.live }) : old))
          if (j && j.log) setSt((old) => (old ? Object.assign({}, old, { log: j.log }) : old))
        }).catch(() => {})
      }, [])

      const startRec = useCallback(async () => {
        if (recRef.current.recording) return
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          const mr = new MediaRecorder(stream)
          recRef.current = { recording: true, mr, stream, chunks: [] }
          mr.ondataavailable = (e) => { if (e.data && e.data.size) recRef.current.chunks.push(e.data) }
          mr.onstop = async () => {
            const chunks = recRef.current.chunks
            recRef.current.recording = false
            setRecording(false)
            try { stream.getTracks().forEach((t) => t.stop()) } catch (e) {}
            try {
              const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' })
              const wav = await blobToWav(blob)
              if (wav.length < 46) { setNotice('录音太短'); return }
              await postCmd({ op: 'voice', audio: b64FromBytes(wav) })
            } catch (e) { setNotice('录音处理失败：' + (e.message || e)) }
          }
          mr.start()
          setRecording(true)
          setNotice('')
          // If Option+Space was released while the microphone was still opening,
          // finish the recording right away.
          if (!pttHeldRef.current) { try { mr.stop() } catch (e) {} }
        } catch (e) {
          setNotice('无法打开麦克风：' + (e.message || e))
        }
      }, [postCmd])

      const stopRec = useCallback(() => {
        const r = recRef.current
        if (r && r.recording && r.mr && r.mr.state !== 'inactive') { try { r.mr.stop() } catch (e) {} }
      }, [])

      const apiRef = useRef({})
      apiRef.current.startRec = startRec
      apiRef.current.stopRec = stopRec
      apiRef.current.sendInput = sendInput
      apiRef.current.postVoice = (wav) => postCmd({ op: 'voice', audio: b64FromBytes(wav) })

      // ---- Live mode microphone: always-on voice activity detection in the browser ----
      const stopLiveMic = useCallback(() => {
        const L = liveRecRef.current
        if (!L.active) return
        L.active = false
        try { if (L.node) L.node.onaudioprocess = null } catch (e) {}
        try { if (L.source) L.source.disconnect() } catch (e) {}
        try { if (L.node) L.node.disconnect() } catch (e) {}
        try { if (L.gain) L.gain.disconnect() } catch (e) {}
        try { if (L.stream) L.stream.getTracks().forEach((t) => t.stop()) } catch (e) {}
        try { if (L.ctx) L.ctx.close() } catch (e) {}
        liveRecRef.current = { active: false, stream: null, ctx: null, node: null, source: null, gain: null, chunks: [], speech: false, silence: 0 }
        setLiveMic('off')
      }, [])

      const startLiveMic = useCallback(async () => {
        if (liveRecRef.current.active) return
        setLiveMic('opening')
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          if (!(stRef.current && stRef.current.live && stRef.current.live.active)) {
            try { stream.getTracks().forEach((t) => t.stop()) } catch (e) {}
            setLiveMic('off')
            return
          }
          const AC = window.AudioContext || window.webkitAudioContext
          const ac = new AC({ sampleRate: 16000 })
          try { await ac.resume() } catch (e) {}
          const src = ac.createMediaStreamSource(stream)
          const node = ac.createScriptProcessor(4096, 1, 1)
          const gain = ac.createGain()
          gain.gain.value = 0
          const finishUtterance = () => {
            const L = liveRecRef.current
            const chunks = L.chunks
            L.chunks = []
            L.speech = false
            L.silence = 0
            let n = 0
            for (let i = 0; i < chunks.length; i++) n += chunks[i].length
            if (n < 4800) return  // shorter than 0.3s: ignore a click
            try { apiRef.current.postVoice(wav16FromFloatChunks(chunks)) }
            catch (e) { setNotice('录音处理失败：' + (e.message || e)) }
          }
          node.onaudioprocess = (ev) => {
            const L = liveRecRef.current
            if (!L.active) return
            const data = ev.inputBuffer.getChannelData(0)
            let sum = 0
            for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
            const rms = Math.sqrt(sum / data.length)
            if (!L.speech) {
              if (rms > 0.02) { L.speech = true; L.chunks = []; L.silence = 0 }
            }
            if (L.speech) {
              L.chunks.push(new Float32Array(data))
              if (rms > 0.008) L.silence = 0
              else L.silence += data.length
              let total = 0
              for (let i = 0; i < L.chunks.length; i++) total += L.chunks[i].length
              if (L.silence > 16000 || total > 16000 * 30) finishUtterance()
            }
          }
          src.connect(node); node.connect(gain); gain.connect(ac.destination)
          liveRecRef.current = { active: true, stream, ctx: ac, node, source: src, gain, chunks: [], speech: false, silence: 0 }
          setLiveMic('listening')
        } catch (e) {
          setLiveMic('error')
          setNotice('无法打开麦克风：' + (e.message || e))
        }
      }, [])

      // Option+Space push-to-talk, and keyboard forwarding once the stage is focused.
      useEffect(() => {
        const isField = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
        const isPtt = (e) => e.altKey && (e.code === 'Space' || e.key === ' ')
        const onDown = (e) => {
          if (isPtt(e)) {
            if (isField(document.activeElement)) return
            // In Live the microphone is always on; push-to-talk is the stopped-mode shortcut.
            if (stRef.current && stRef.current.live && stRef.current.live.active) return
            e.preventDefault(); e.stopPropagation()
            pttHeldRef.current = true
            if (!e.repeat) apiRef.current.startRec()
            return
          }
          if (document.activeElement !== stageRef.current) return
          if (e.metaKey && e.key === 'Tab') return
          e.preventDefault(); e.stopPropagation()
          if (!e.repeat) apiRef.current.sendInput({ kind: 'key', key: e.code, state: 1 })
        }
        const onUp = (e) => {
          if (isPtt(e)) {
            e.preventDefault(); e.stopPropagation()
            if (stRef.current && stRef.current.live && stRef.current.live.active) return
            pttHeldRef.current = false
            apiRef.current.stopRec()
            return
          }
          if (document.activeElement !== stageRef.current) return
          e.preventDefault(); e.stopPropagation()
          apiRef.current.sendInput({ kind: 'key', key: e.code, state: 0 })
        }
        const onBlur = () => { pttHeldRef.current = false; apiRef.current.stopRec() }
        window.addEventListener('keydown', onDown, true)
        window.addEventListener('keyup', onUp, true)
        window.addEventListener('blur', onBlur)
        return () => {
          window.removeEventListener('keydown', onDown, true)
          window.removeEventListener('keyup', onUp, true)
          window.removeEventListener('blur', onBlur)
        }
      }, [])

      // Wheel needs a non-passive native listener to prevent the page from scrolling.
      useEffect(() => {
        const el = imgRef.current
        if (!el) return
        const onWheel = (e) => {
          e.preventDefault()
          const r = el.getBoundingClientRect()
          const f = stRef.current && stRef.current.frame
          if (!f || !f.w) return
          const x = Math.round(((e.clientX - r.left) * f.w) / r.width)
          const y = Math.round(((e.clientY - r.top) * f.h) / r.height)
          apiRef.current.sendInput({ kind: 'wheel', x, y, dx: e.deltaX, dy: e.deltaY })
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [st && st.frame && st.frame.w])

      const coordsFromEvent = (e) => {
        const img = imgRef.current
        if (!img) return null
        const r = img.getBoundingClientRect()
        const f = stRef.current && stRef.current.frame
        const w = (f && f.w) || img.naturalWidth
        const hh = (f && f.h) || img.naturalHeight
        if (!w || !hh) return null
        return {
          x: Math.round(((e.clientX - r.left) * w) / r.width),
          y: Math.round(((e.clientY - r.top) * hh) / r.height),
        }
      }

      const onPointerDown = (e) => {
        try { stageRef.current && stageRef.current.focus() } catch (err) {}
        if (e.button === 2) return  // contextmenu handles the right click
        const c = coordsFromEvent(e)
        if (!c) return
        e.preventDefault()
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch (err) {}
        sendInput({ kind: 'down', x: c.x, y: c.y, button: e.button === 1 ? 'middle' : 'left' })
      }
      const onPointerUp = (e) => {
        if (e.button === 2) return
        e.preventDefault()
        sendInput({ kind: 'up', button: e.button === 1 ? 'middle' : 'left' })
      }
      const onPointerMove = (e) => {
        // While dragging, the captured pointer still reports here.
        if (e.buttons === 0) return
        const c = coordsFromEvent(e)
        if (c) sendInput({ kind: 'move', x: c.x, y: c.y })
      }
      const onContextMenu = (e) => {
        e.preventDefault()
        const c = coordsFromEvent(e)
        if (c) sendInput({ kind: 'click', x: c.x, y: c.y, button: 'right' })
      }
      const onDragStart = (e) => e.preventDefault()

      const submitGoal = (e) => {
        e.preventDefault()
        const text = goal.trim()
        if (!text) return
        setGoal('')
        postCmd({ op: 'goal', text })
      }

      const live = (st && st.live) || { active: false, busy: false }
      const f = (st && st.frame) || { w: 0, h: 0 }
      const logs = (st && st.log) || []
      const err = st && st.error

      // Live = always-on microphone (voice activity detection). Stop = push-to-talk only.
      const liveOn = !!live.active
      useEffect(() => {
        if (liveOn) startLiveMic()
        else stopLiveMic()
      }, [liveOn, startLiveMic, stopLiveMic])
      useEffect(() => () => stopLiveMic(), [stopLiveMic])

      useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
      }, [logs.length])

      let statusText = '正在连接 KVM…'
      if (recording) statusText = '● 正在听… 松开 Option+Space 结束'
      else if (live.busy) statusText = live.active ? 'Live · 思考 / 执行中…（仍在听）' : '正在执行…'
      else if (live.active) statusText = liveMic === 'opening' ? 'Live · 正在打开麦克风…' : liveMic === 'error' ? 'Live · 麦克风打不开' : 'Live · 正在听… 直接说话即可'
      else if (st && st.connected) statusText = '待机 · 按住 Option+Space 说话'
      else if (err) statusText = '连接失败'

      const btn = (primary) => ({
        padding: '5px 14px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)',
        background: primary ? 'var(--dsw-alias-brand-primary)' : 'transparent',
        color: primary ? '#fff' : 'var(--dsw-alias-label-primary)',
        cursor: 'pointer', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
      })

      const frameSrc = '/api/kvm-live/frame?t=' + frameSeq

      const openCfg = () => {
        if (!showCfg) { setCfgHost((st && st.config && st.config.kvmHost) || ''); setCfgPass(''); setCfgMsg('') }
        setShowCfg(!showCfg)
      }
      const saveCfg = async () => {
        const host = cfgHost.trim()
        if (!host) { setCfgMsg('请填写 GLKVM 地址'); return }
        setCfgMsg('保存中…')
        try {
          const r = await fetch('/api/kvm-live/cmd', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ op: 'config', host, user: (st && st.config && st.config.kvmUser) || 'admin', password: cfgPass }),
          })
          const j = await r.json()
          if (j && j.ok === false) { setCfgMsg(String(j.error || '保存失败')); return }
          setCfgPass(''); setCfgMsg(''); setShowCfg(false); setNotice('')
          refreshState()
        } catch (e) { setCfgMsg(String(e.message || e)) }
      }
      const cfgInput = { fontSize: 13, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'inherit', outline: 'none' }

      useEffect(() => {
        const onChange = () => setIsFull(!!document.fullscreenElement)
        document.addEventListener('fullscreenchange', onChange)
        return () => document.removeEventListener('fullscreenchange', onChange)
      }, [])

      const fullNow = isFull || fixedFull
      const toggleFull = async () => {
        if (fullNow) {
          if (fixedFull) setFixedFull(false)
          if (document.fullscreenElement) { try { await document.exitFullscreen() } catch (e) {} }
          setIsFull(false)
          return
        }
        const el = rootRef.current
        if (el && el.requestFullscreen) {
          try { await el.requestFullscreen(); return } catch (e) {}
        }
        setFixedFull(true)
      }

      const rootStyle = { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)' }
      if (fixedFull) Object.assign(rootStyle, { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9999, width: '100vw', height: '100vh' })

      return h('div', { ref: rootRef, style: rootStyle },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--dsw-alias-border-l1)', flexShrink: 0, flexWrap: 'wrap' } },
          h('button', { onClick: () => postCmd({ op: live.active ? 'stop' : 'start' }), style: btn(true) }, live.active ? '停止' : '开始'),
          h('button', { onClick: () => postCmd({ op: 'takeover' }), style: btn(false), title: '暂停 Live，让自己直接操作远程电脑' }, '接管'),
          h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, statusText),
          h('span', { style: { flex: 1 } }),
          h('span', {
            title: st && st.connected ? 'KVM 在线' : 'KVM 未连接',
            'aria-label': st && st.connected ? 'KVM 在线' : 'KVM 未连接',
            style: { display: 'inline-block', width: 10, height: 10, borderRadius: '50%', flexShrink: 0,
              background: st && st.connected ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)',
              boxShadow: '0 0 0 1px rgba(0,0,0,.12)' },
          }),
          h('button', { onClick: openCfg, style: Object.assign({}, btn(false), { padding: '5px 10px' }), title: 'GLKVM 地址和登录密码' }, '设置'),
          h('button', { onClick: toggleFull, style: Object.assign({}, btn(false), { padding: '5px 10px' }), title: fullNow ? '退出全屏' : '全屏显示 KVM 桌面' }, fullNow ? '取消全屏' : '全屏'),
        ),
        showCfg ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--dsw-alias-border-l1)', flexShrink: 0, flexWrap: 'wrap', background: 'var(--dsw-alias-bg-layer-1)' } },
          h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, 'GLKVM 地址'),
          h('input', { value: cfgHost, onChange: (e) => setCfgHost(e.target.value), placeholder: '192.168.1.50', style: Object.assign({ width: 170 }, cfgInput) }),
          h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, '密码'),
          h('input', { type: 'password', value: cfgPass, onChange: (e) => setCfgPass(e.target.value), placeholder: st && st.config && st.config.passwordSet ? '已保存，留空不改' : 'GLKVM 网页登录密码', style: Object.assign({ width: 190 }, cfgInput) }),
          h('button', { onClick: saveCfg, style: btn(true) }, '保存'),
          h('button', { onClick: () => setShowCfg(false), style: btn(false) }, '关闭'),
          h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, cfgMsg || '存在本机 ~/.dsh/kvm-live.local.json，不上传'),
        ) : null,
        h('div', {
          ref: stageRef, tabIndex: 0,
          style: { flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#000', position: 'relative', outline: 'none' },
        },
          (f.w > 0)
            ? h('img', {
                ref: imgRef, src: frameSrc, alt: 'KVM desktop', draggable: false,
                style: { display: 'block', maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', cursor: 'crosshair', userSelect: 'none', WebkitUserDrag: 'none' },
                onPointerDown, onPointerUp, onPointerMove, onContextMenu, onDragStart,
              })
            : h('div', { style: { color: '#8a8a8a', fontSize: 13, padding: 24, textAlign: 'center', lineHeight: 1.6 } },
                err ? '连接失败：' + err : '正在连接 KVM 画面…（首次需要启动 Chrome 并等视频流）')
        ),
        h('form', { onSubmit: submitGoal, style: { display: 'flex', gap: 8, padding: '8px 12px', borderTop: '1px solid var(--dsw-alias-border-l1)', flexShrink: 0 } },
          h('input', {
            value: goal, onChange: (e) => setGoal(e.target.value),
            placeholder: '或者在这里输入任务，回车发送（等价于说一句话）',
            style: { flex: 1, minWidth: 0, fontSize: 13, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'inherit', outline: 'none' },
          }),
          h('button', { type: 'submit', style: btn(false) }, '发送'),
        ),
        h('div', { ref: logRef, style: { flexShrink: 0, height: 96, overflowY: 'auto', padding: '4px 12px 8px', borderTop: '1px solid var(--dsw-alias-border-l1)', fontSize: 12, lineHeight: 1.5, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } },
          logs.length === 0
            ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, '日志会出现在这里。')
            : logs.map((entry, i) => h('div', { key: i, style: { color: KIND_COLOR[entry.kind] || 'var(--dsw-alias-label-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
                (entry.text || '').slice(0, 700)))
        ),
        notice ? h('div', { style: { padding: '4px 12px', fontSize: 12, color: 'var(--dsw-alias-state-error-primary)', flexShrink: 0 } }, notice) : null,
      )
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        clientCtx = ctx
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 25,
          label: () => 'KVM Live',
        }, KvmIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, KvmPage))
      },
    }
  },
})
